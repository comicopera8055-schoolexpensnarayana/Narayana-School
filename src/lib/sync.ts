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

export type SyncState = "connecting" | "live" | "offline" | "error";

export interface SyncStatus {
  state: SyncState;
  /** True when local edits are waiting to reach the server. */
  pending: number;
  /** Timestamp of the last confirmed save from any device. */
  lastSync: number | null;
}

interface StartOptions {
  /**
   * Adopts server state. `apply` merges it into the current register; `remote`
   * is the server copy, used to tell whether the shared register is still empty.
   */
  onRemote: (apply: (data: RegisterData) => RegisterData, remote: RegisterData | null) => void;
  onStatus: (status: SyncStatus) => void;
  /** Seeds the shared register on first use or from a backup restore. */
  getLocal: () => RegisterData;
}

const OUTBOX_KEY = "mess_tracker_outbox_v1";
/* Set once this install has reconciled with the shared register, so a device
 * seeds its existing entries a single time instead of on every reconnect. */
const SEEDED_KEY = "mess_tracker_seeded_v1";
const RETRY_MS = 4000;
/* Numeric readyStates: reading `WebSocket.OPEN` when the constructor does not
 * exist (old embedded webviews) throws a ReferenceError, so inline the values. */
const WS_CONNECTING = 0;
const WS_OPEN = 1;
const opsEndpoint = () => "/api/sync/ops";

/** Turns the page origin into the matching WebSocket URL. */
function socketUrl(): string {
  const url = new URL("/api/sync", window.location.href);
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

  get isReady(): boolean {
    return this.ready;
  }

  start(options: StartOptions): void {
    this.options = options;
    this.stopped = false;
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
      socket = new WebSocket(socketUrl());
    } catch {
      this.scheduleRetry();
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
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
      seeded = localStorage.getItem(SEEDED_KEY) === "1";
    } catch {
      /* private mode: treat as already seeded */
    }

    const local = this.options?.getLocal();
    const remoteEmpty = Object.keys(remote.logs).length === 0 && remote.expenses.length === 0;
    const localHasData = local ? Object.keys(local.logs).length > 0 || local.expenses.length > 0 : false;

    if (!seeded) {
      try {
        localStorage.setItem(SEEDED_KEY, "1");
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
    try {
      const response = await fetch(opsEndpoint(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ops: batch, clientId: clientId() }),
      });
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

  private readOutbox(): SyncEnvelope[] {
    try {
      const raw = localStorage.getItem(OUTBOX_KEY);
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
      if (this.outbox.length === 0) localStorage.removeItem(OUTBOX_KEY);
      else localStorage.setItem(OUTBOX_KEY, JSON.stringify(this.outbox));
    } catch {
      /* quota: keep in memory and keep trying */
    }
  }
}

/** One id per install, so a device can tell its own echo from a real change. */
function clientId(): string {
  const key = "mess_tracker_client_id";
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const created = randomId("dev");
    localStorage.setItem(key, created);
    return created;
  } catch {
    return "unknown";
  }
}

export { emptyRegister };
