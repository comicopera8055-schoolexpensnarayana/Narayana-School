/* Live sync between every phone that has the app open.
 *
 * Local first: an edit updates the screen and localStorage immediately, then
 * goes out over the WebSocket. If that socket is down (kitchen Wi-Fi, tunnel,
 * offline) the op waits in an outbox and is retried, so nothing is lost.
 *
 * Conflict rule: each op touches one day, one expense or the settings block.
 * The worker stores ops in arrival order with server timestamps, so edits to
 * different days merge instead of overwriting each other. For the same day,
 * the last write wins.
 */
import {
  applyOps,
  emptyRegister,
  type ClientMessage,
  type RegisterData,
  type ServerMessage,
  type SyncEnvelope,
  type SyncOp,
} from "./sync-protocol";
import { randomId } from "./mess";
import { store } from "./safe-storage";

export type SyncState = "connecting" | "live" | "offline" | "error";

export interface SyncStatus {
  state: SyncState;
  /** True when local edits are waiting to reach the server. */
  pending: number;
  /** Timestamp of the last confirmed save from any device. */
  lastSync: number | null;
}

/** The campus a socket/outbox belongs to. Empty means the migrated default. */
export type CampusId = string;

interface StartOptions {
  /**
   * Adopts server state. `apply` merges it into the current register; `remote`
   * is the server copy, used to tell whether the shared register is still empty.
   */
  onRemote: (apply: (data: RegisterData) => RegisterData, remote: RegisterData | null) => void;
  onStatus: (status: SyncStatus) => void;
  /** Seeds the shared register on first use or from a backup restore. */
  getLocal: () => RegisterData;
  /** The campus list changed on the server; mirror it locally. */
  onCampuses?: (campuses: import("./types").Campus[]) => void;
}

/**
 * Outbox and "already seeded" are keyed BY CAMPUS.
 *
 * They used to be global. With more than one register that is a silent
 * corruption: an edit queued while offline on Campus A would flush into
 * whichever campus happened to be open, moving days between ledgers. Keying
 * both by campus is what makes the partition real rather than cosmetic.
 */
const OUTBOX_PREFIX = "mess_tracker_outbox_v2";
const SEEDED_PREFIX = "mess_tracker_seeded_v2";
const outboxKey = (campus: CampusId) => `${OUTBOX_PREFIX}:${campus}`;
const seededKey = (campus: CampusId) => `${SEEDED_PREFIX}:${campus}`;
/** The pre-campus queue. Adopted once by the default campus, never written. */
const LEGACY_OUTBOX_KEY = "mess_tracker_outbox_v1";
const RETRY_MS = 4000;
/* Numeric readyStates: reading `WebSocket.OPEN` when the constructor does not
 * exist (old embedded webviews) throws a ReferenceError, so inline the values. */
const WS_CONNECTING = 0;
const WS_OPEN = 1;
const opsEndpoint = (campus: CampusId) => `/api/sync/ops?campus=${encodeURIComponent(campus)}`;

/** Turns the page origin into the matching WebSocket URL, for one campus. */
function socketUrl(campus: CampusId): string {
  const url = new URL("/api/sync", window.location.href);
  url.searchParams.set("campus", campus);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

export class SyncEngine {
  private socket: WebSocket | null = null;
  private outbox: SyncEnvelope[] = [];
  private status: SyncStatus = { state: "connecting", pending: 0, lastSync: null };
  private retry: number | null = null;
  private heartbeat: number | null = null;
  private attempts = 0;
  private stopped = false;
  private options: StartOptions | null = null;
  /** True once the server snapshot has been applied for this session. */
  private ready = false;
  /** Which register this engine is attached to. */
  private campus: CampusId = "main";

  get isReady(): boolean {
    return this.ready;
  }

  /** The campus currently syncing. */
  get activeCampus(): CampusId {
    return this.campus;
  }

  start(options: StartOptions, campus: CampusId): void {
    this.options = options;
    this.stopped = false;
    this.campus = campus;
    this.outbox = this.readOutbox();
    this.publish();
    this.connect();
    window.addEventListener("online", this.handleOnline);
    window.addEventListener("offline", this.handleOffline);
    document.addEventListener("visibilitychange", this.handleVisibility);
  }

  stop(): void {
    this.stopped = true;
    window.removeEventListener("online", this.handleOnline);
    window.removeEventListener("offline", this.handleOffline);
    document.removeEventListener("visibilitychange", this.handleVisibility);
    if (this.retry) window.clearTimeout(this.retry);
    this.retry = null;
    this.stopHeartbeat();
    // Detach first: closing fires onclose, which would otherwise schedule a
    // reconnect for a screen that is already gone.
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;
      try {
        socket.close();
      } catch {
        /* already closed */
      }
    }
    this.options = null;
  }

  /**
   * Points the engine at another campus.
   *
   * The pending queue is per campus, so this saves the old queue, loads the new
   * one and reconnects. Nothing is flushed across the boundary: an op created
   * on Campus A stays queued for Campus A even if the user switches away.
   */
  switchCampus(campus: CampusId): void {
    if (campus === this.campus) return;
    this.writeOutbox();
    this.campus = campus;
    this.ready = false;
    this.outbox = this.readOutbox();
    this.publish();
    // Drop the socket so the server sends this campus's snapshot, not the old one.
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onclose = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onopen = null;
      try {
        socket.close();
      } catch {
        /* already closed */
      }
    }
    this.connect();
    this.flush();
  }

  /** Queues an op. Always succeeds locally; delivery is retried in the background. */
  enqueue(op: SyncOp): void {
    if (!this.options) return;
    const envelope: SyncEnvelope = { id: randomId("op"), op };
    this.outbox.push(envelope);
    this.writeOutbox();
    this.publish();
    this.flush();
  }

  /** Replaces the whole register (restore, sample, clear-all). */
  replace(data: RegisterData): void {
    this.enqueue({ t: "replace", data: structuredClone(data) });
  }

  private handleOnline = () => {
    this.connect();
    this.flush();
  };

  private handleOffline = () => {
    this.setStatus("offline");
  };

  private handleVisibility = () => {
    if (document.visibilityState === "visible" && (!this.socket || this.socket.readyState > WS_OPEN)) {
      this.connect();
    }
  };

  private setStatus(state: SyncState, patch: Partial<SyncStatus> = {}): void {
    this.status = { ...this.status, ...patch, state };
    this.publish();
  }

  private publish(): void {
    this.status = { ...this.status, pending: this.outbox.length };
    this.options?.onStatus({ ...this.status });
  }

  private connect(): void {
    if (this.stopped) return;
    if (!navigator.onLine) {
      this.setStatus("offline");
      return;
    }
    if (this.socket && (this.socket.readyState === WS_OPEN || this.socket.readyState === WS_CONNECTING)) return;
    if (this.retry) {
      window.clearTimeout(this.retry);
      this.retry = null;
    }

    this.setStatus("connecting");
    let socket: WebSocket;
    try {
      socket = new WebSocket(socketUrl(this.campus));
    } catch {
      this.scheduleRetry();
      return;
    }
    this.socket = socket;

    const campusAtOpen = this.campus;
    socket.onopen = () => {
      if (this.campus !== campusAtOpen) return;
      this.attempts = 0;
      this.setStatus(this.outbox.length > 0 ? "connecting" : "live");
      this.startHeartbeat();
      this.flush();
    };
    socket.onmessage = (event) => this.receive(event.data);
    socket.onclose = () => {
      if (this.socket === socket) this.socket = null;
      this.stopHeartbeat();
      if (this.stopped) return;
      this.setStatus(navigator.onLine ? "connecting" : "offline");
      this.scheduleRetry();
    };
    socket.onerror = () => {
      // onclose follows; retrying there keeps one code path.
    };
  }

  private scheduleRetry(): void {
    if (this.stopped || this.retry) return;
    this.attempts += 1;
    const delay = Math.min(RETRY_MS * this.attempts, 20000);
    this.retry = window.setTimeout(() => {
      this.retry = null;
      this.connect();
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeat = window.setInterval(() => {
      const socket = this.socket;
      if (socket?.readyState === WS_OPEN) {
        const message: ClientMessage = { type: "ping" };
        socket.send(JSON.stringify(message));
      }
    }, 25000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) {
      window.clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }

  private receive(raw: unknown): void {
    if (typeof raw !== "string") return;
    let message: ServerMessage;
    try {
      message = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }

    if (message.type === "snapshot") {
      this.ready = true;
      this.onSnapshot(message.data);
      this.setStatus(navigator.onLine ? "live" : "offline", { lastSync: Date.now() });
      this.flush();
      return;
    }

    if (message.type === "campuses") {
      this.options?.onCampuses?.(message.campuses);
      return;
    }

    // Shared books changed (rate card, expenses): reload so every campus view
    // shows the same numbers.
    if ((message as { type?: string }).type === "shared") {
      void this.refreshSnapshot();
      return;
    }

    if (message.type === "ops") {
      const ops = Array.isArray(message.ops) ? message.ops : [];
      this.options?.onRemote((data) => applyOps(data, ops), null);
      // Our own ops come back as an ack, so any echo means another device.
      this.setStatus("live", { lastSync: Date.now() });
      return;
    }

    if (message.type === "ack") {
      const ids = new Set(Array.isArray(message.ids) ? message.ids : []);
      if (ids.size > 0) {
        this.outbox = this.outbox.filter((entry) => !ids.has(entry.id));
        this.writeOutbox();
      }
      this.setStatus("live", { lastSync: Date.now() });
      if (this.outbox.length > 0) this.flush();
    }
  }

  /**
   * First message from the server.
   *
   * A device that has never synced and holds entries the shared register does
   * not have seeds them once, so installing the update on an existing phone
   * does not look like data loss. After that the server is the source of
   * truth and queued local edits are re-applied on top, so a change made while
   * disconnected neither disappears nor gets applied twice.
   */
  private onSnapshot(remote: RegisterData): void {
    const pending = this.outbox.map((entry) => entry.op);
    let seeded = false;
    try {
      seeded = store.getItem(seededKey(this.campus)) === "1";
    } catch {
      /* private mode: treat as already seeded */
    }

    const local = this.options?.getLocal();
    const remoteEmpty = Object.keys(remote.logs).length === 0 && remote.expenses.length === 0;
    const localHasData = local ? Object.keys(local.logs).length > 0 || local.expenses.length > 0 : false;

    if (!seeded) {
      try {
        store.setItem(seededKey(this.campus), "1");
      } catch {
        /* ignore */
      }
      if (remoteEmpty && localHasData && local) {
        // Keep what is on screen and publish it; the next snapshot confirms.
        this.enqueue({ t: "replace", data: structuredClone(local) });
        return;
      }
    }

    // The server copy is the base, NOT the local one: applyOps(local, [])
    // would just hand back what is already on screen.
    this.options?.onRemote(() => applyOps(remote, pending), remote);
  }

  /** Sends queued ops. WebSocket when open, HTTP POST as a fallback. */
  private flush(): void {
    if (this.outbox.length === 0) return;
    if (this.socket?.readyState === WS_OPEN) {
      const message: ClientMessage = { type: "ops", ops: this.outbox, clientId: clientId() };
      try {
        this.socket.send(JSON.stringify(message));
        this.publish();
        return;
      } catch {
        /* fall through to HTTP */
      }
    }
    void this.post();
  }

  private async post(): Promise<void> {
    if (this.outbox.length === 0) return;
    const batch = this.outbox.slice(0, 100);
    const sendingTo = this.campus;
    try {
      const response = await fetch(opsEndpoint(sendingTo), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ops: batch, clientId: clientId(), campus: sendingTo }),
      });
      // The user switched campus mid-flight: the server stored these under the
      // campus they were created for, which is correct, but the local queue
      // now belongs to a different campus and must not be trimmed by this ack.
      if (this.campus !== sendingTo) return;
      if (!response.ok) throw new Error(String(response.status));
      const result = (await response.json()) as { ids?: string[] };
      const ids = new Set(Array.isArray(result.ids) ? result.ids : []);
      if (ids.size > 0) {
        this.outbox = this.outbox.filter((entry) => !ids.has(entry.id));
        this.writeOutbox();
      }
      this.publish();
      if (this.outbox.length > 0) window.setTimeout(() => void this.post(), 250);
      else this.setStatus("live", { lastSync: Date.now() });
    } catch {
      this.setStatus(navigator.onLine ? "error" : "offline");
      this.scheduleRetry();
    }
  }

  /**
   * Re-reads the server copy for this campus. Used when the shared books or the
   * campus list changed, so settings and expenses stay identical everywhere.
   */
  async refreshSnapshot(): Promise<void> {
    if (this.stopped) return;
    const campus = this.campus;
    try {
      const response = await fetch(`/api/sync/snapshot?campus=${encodeURIComponent(campus)}`, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) return;
      const body = (await response.json()) as { data?: RegisterData };
      if (!body.data || this.campus !== campus) return;
      this.options?.onRemote(() => body.data as RegisterData, body.data);
      this.setStatus(navigator.onLine ? "live" : "offline", { lastSync: Date.now() });
    } catch {
      /* offline: the cached register stays on screen */
    }
  }

  private readOutbox(): SyncEnvelope[] {
    try {
      let raw = store.getItem(outboxKey(this.campus));
      // A phone that updated while holding unsent edits still has the old
      // single queue. Hand those edits to the first campus once, so upgrading
      // mid-day cannot silently discard them.
      if (!raw && this.campus === "main") {
        const legacy = store.getItem(LEGACY_OUTBOX_KEY);
        if (legacy) {
          raw = legacy;
          store.setItem(outboxKey(this.campus), legacy);
          store.removeItem(LEGACY_OUTBOX_KEY);
        }
      }
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (entry): entry is SyncEnvelope =>
          Boolean(entry) && typeof entry === "object" && typeof (entry as SyncEnvelope).id === "string" && Boolean((entry as SyncEnvelope).op),
      );
    } catch {
      return [];
    }
  }

  private writeOutbox(): void {
    try {
      if (this.outbox.length === 0) store.removeItem(outboxKey(this.campus));
      else store.setItem(outboxKey(this.campus), JSON.stringify(this.outbox));
    } catch {
      /* quota: keep in memory and keep trying */
    }
  }
}

/** One id per install, so a device can tell its own echo from a real change. */
function clientId(): string {
  const key = "mess_tracker_client_id";
  try {
    const existing = store.getItem(key);
    if (existing) return existing;
    const created = randomId("dev");
    store.setItem(key, created);
    return created;
  } catch {
    return "unknown";
  }
}

export { emptyRegister };
