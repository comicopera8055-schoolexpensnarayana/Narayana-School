/* Sync backend for the Hostel Mess & Meal Tracker.
 *
 * One Durable Object instance ("hall") holds the shared register for every
 * device. Writes are appended as operations and reduced into a snapshot;
 * every connected device gets the new ops pushed over its WebSocket, so an
 * edit on one phone shows up on the others within a round trip.
 *
 * Static files still come from the assets binding. Only /api/sync* is handled
 * here, which is why `run_worker_first` in wrangler.jsonc lists just those.
 */
import {
  DEFAULT_SETTINGS,
  type Campus,
  type DayLog,
  type Expense,
  type MealKey,
  type Settings,
} from "../src/lib/types";
import {
  applyOps,
  emptyRegister,
  type RegisterData,
  type SyncEnvelope,
  type SyncOp,
} from "../src/lib/sync-protocol";
import { cleanReminders, dueReminder, hasMeals } from "../src/lib/reminders";
import {
  generateVapidJwk,
  pushTrace,
  sendPush,
  vitePublicKey,
  type PushSubscriptionRecord,
} from "./push";

export interface Env {
  HALL: DurableObjectNamespace;
  ASSETS: Fetcher;
  /** VAPID private key for Web Push, set as a Worker secret. */
  VAPID_PRIVATE_KEY?: string;
  /** Contact address push services can use, e.g. mailto:you@example.com. */
  VAPID_SUBJECT?: string;
  /** Optional: when set, /push/tick requires this value in x-mess-cron. */
  CRON_SECRET?: string;
}

/** Fallback when VAPID_SUBJECT is unset (push services require a contact). */
const DEFAULT_VAPID_SUBJECT = "mailto:admin@example.com";
/** The cron runs every 15 minutes; a reminder is due within this window. */
const REMINDER_WINDOW_MINUTES = 15;

const MEAL_KEYS: MealKey[] = ["breakfast", "lunch", "hitea", "dinner"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DATE_MS = Date.UTC(2200, 0, 1);
const MAX_AMOUNT = 10_000_000;
const MAX_BATCH = 500;
/**
 * The register that existed before campuses. Every stored op without a campus
 * belongs to it, which is what makes the migration loss-free: nothing is
 * rewritten, the rows are simply read as this campus from now on.
 */
const DEFAULT_CAMPUS = "main";
const CAMPUS_ID_RE = /^[a-z0-9][a-z0-9-]{1,30}$/;

/** Treats anything unexpected as absent rather than trusting the wire. */
function cleanLog(raw: unknown): DayLog | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Partial<DayLog> & { meals?: Record<string, unknown> };
  const meals = {} as Record<MealKey, number>;
  for (const key of MEAL_KEYS) {
    const value = Number(row.meals?.[key]);
    meals[key] = Number.isFinite(value) && value > 0 ? Math.min(Math.round(value), 20_000) : 0;
  }
  return {
    status: row.status === "vacation" ? "vacation" : "active",
    meals,
    note: typeof row.note === "string" ? row.note.slice(0, 280) : "",
  };
}

function cleanSettings(raw: unknown): Settings | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Partial<Settings> & { rates?: Record<string, unknown> };
  const rates = {} as Record<MealKey, number>;
  for (const key of MEAL_KEYS) {
    const value = Number(row.rates?.[key]);
    rates[key] = Number.isFinite(value) && value >= 0 ? Math.min(value, MAX_AMOUNT) : DEFAULT_SETTINGS.rates[key];
  }
  const students = Number(row.defaultStudents);
  const gst = Number(row.gstPercent);
  return {
    clientName:
      typeof row.clientName === "string" && row.clientName.trim()
        ? row.clientName.trim().slice(0, 80)
        : DEFAULT_SETTINGS.clientName,
    campusName:
      typeof row.campusName === "string" && row.campusName.trim()
        ? row.campusName.trim().slice(0, 80)
        : DEFAULT_SETTINGS.campusName,
    defaultStudents:
      Number.isFinite(students) && students >= 1
        ? Math.min(Math.round(students), 20_000)
        : DEFAULT_SETTINGS.defaultStudents,
    rates,
    gstPercent: Number.isFinite(gst) && gst >= 0 ? Math.min(gst, 28) : 0,
  };
}

function cleanDate(raw: unknown): string | null {
  if (typeof raw !== "string" || !DATE_RE.test(raw)) return null;
  const time = Date.parse(`${raw}T00:00:00Z`);
  return Number.isFinite(time) && time < MAX_DATE_MS ? raw : null;
}

function cleanExpense(raw: unknown): Expense | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Partial<Expense>;
  const date = cleanDate(row.date);
  const amount = Number(row.amount);
  if (!date) return null;
  if (typeof row.item !== "string" || !row.item.trim()) return null;
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) return null;
  const id =
    typeof row.id === "string" && row.id ? row.id.slice(0, 64) : `exp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  return {
    id,
    date,
    category: typeof row.category === "string" && row.category ? row.category.slice(0, 60) : "Transport & Misc",
    item: row.item.trim().slice(0, 120),
    amount: Math.round(amount * 100) / 100,
    paymentMode: typeof row.paymentMode === "string" && row.paymentMode ? row.paymentMode.slice(0, 40) : "Cash",
  };
}

function cleanData(raw: unknown): RegisterData | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const settings = cleanSettings(source.settings);
  if (!settings) return null;
  const logs: Record<string, DayLog> = {};
  if (source.logs && typeof source.logs === "object") {
    for (const [key, value] of Object.entries(source.logs as Record<string, unknown>)) {
      const date = cleanDate(key);
      const log = date ? cleanLog(value) : null;
      if (date && log) logs[date] = log;
    }
  }
  const expenses: Expense[] = [];
  if (Array.isArray(source.expenses)) {
    for (const item of source.expenses) {
      const expense = cleanExpense(item);
      if (expense) expenses.push(expense);
    }
  }
  return { settings, reminders: cleanReminders(source.reminders), logs, expenses };
}

/** Validates one op from the wire; null means "drop it, do not store it". */
function cleanOp(raw: unknown): SyncOp | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  switch (row.t) {
    case "day": {
      const date = cleanDate(row.date);
      if (!date) return null;
      return { t: "day", date, log: row.log === null ? null : cleanLog(row.log) };
    }
    case "settings": {
      const settings = cleanSettings(row.settings);
      return settings ? { t: "settings", settings } : null;
    }
    case "reminders":
      return { t: "reminders", reminders: cleanReminders(row.reminders) };
    case "expense-add": {
      const expense = cleanExpense(row.expense);
      return expense ? { t: "expense-add", expense } : null;
    }
    case "expense-del":
      return typeof row.id === "string" && row.id ? { t: "expense-del", id: row.id.slice(0, 64) } : null;
    case "clear":
      return { t: "clear" };
    case "replace": {
      const data = cleanData(row.data);
      return data ? { t: "replace", data } : null;
    }
    default:
      return null;
  }
}

export class Hall {
  private sql: SqlStorage;
  private env: Env;
  /** Sockets tagged with the campus they are viewing. */
  private clients = new Map<WebSocket, string>();
  /**
   * Shared half of the register: settings, reminders and expenses. Rates and
   * costs are deliberately NOT per campus — one kitchen, one rate card, one
   * ledger — so they live here and every campus reads the same values.
   */
  private cache: RegisterData | null = null;
  /** The per-campus half: meal logs only. */
  private logsByCampus = new Map<string, Record<string, DayLog>>();
  private cachedSeq = 0;

  constructor(state: DurableObjectState, env: Env) {
    this.sql = state.storage.sql;
    this.env = env;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ops (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      op TEXT NOT NULL
    )`);
    // Which campus a log op belongs to. Rows written before campuses existed
    // get the default, so a redeploy reads the existing register unchanged.
    try {
      this.sql.exec("ALTER TABLE ops ADD COLUMN campus TEXT NOT NULL DEFAULT 'main'");
    } catch {
      /* column already exists */
    }
    // The campus list itself. Renaming touches only `name`; ids are permanent
    // so a rename can never move or merge anyone's logs.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS campuses (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0
    )`);
    // Replayed batches are recognised by id, so a reconnect never applies twice.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS seen (
      id TEXT PRIMARY KEY,
      seq INTEGER NOT NULL
    )`);
    // Push subscriptions: one row per phone that enabled reminders.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS devices (
      endpoint TEXT PRIMARY KEY,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    )`);
    // Added later: the VAPID public key the browser subscribed with. A
    // subscription is cryptographically bound to that key; if the server key
    // changes, old subscriptions keep getting 201 but never decrypt on the
    // phone. Recording it lets the app detect and repair that.
    try {
      this.sql.exec("ALTER TABLE devices ADD COLUMN vapid TEXT NOT NULL DEFAULT ''");
    } catch {
      /* column already exists */
    }
    // A reminder that has already gone out, so a later tick never repeats it.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS sent_reminders (
      date TEXT NOT NULL,
      slot TEXT NOT NULL,
      PRIMARY KEY (date, slot)
    )`);
    // Small key/value store. Holds the VAPID keypair, generated once so push
    // works without the owner pasting a secret anywhere.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`);
    state.blockConcurrencyWhile(async () => {
      await this.warm();
    });
  }

  /**
   * Rebuilds the register from stored ops.
   *
   * Log ops are partitioned by campus; everything else is shared. A `replace`
   * (restore, sample, clear) swaps the logging campus's days and the shared
   * books, and deliberately leaves other campuses' days alone.
   */
  private async warm(): Promise<RegisterData> {
    if (this.cache) return this.cache;
    let last = 0;
    const sharedOps: SyncOp[] = [];
    const perCampus = new Map<string, SyncOp[]>();
    const push = (map: Map<string, SyncOp[]>, campus: string, op: SyncOp) => {
      const list = map.get(campus) ?? [];
      list.push(op);
      map.set(campus, list);
    };

    for (const raw of this.sql.exec("SELECT seq, campus, op FROM ops ORDER BY seq").toArray()) {
      const seq = Number(raw.seq);
      last = Math.max(last, seq);
      let op: SyncOp | null = null;
      try {
        op = cleanOp(JSON.parse(String(raw.op)));
      } catch {
        /* a corrupt row must not take the whole hall down */
      }
      if (!op) continue;
      const campus = String(raw.campus ?? DEFAULT_CAMPUS);
      if (op.t === "day") {
        push(perCampus, campus, op);
        continue;
      }
      sharedOps.push(op);
      if (op.t === "replace") push(perCampus, campus, op);
    }

    const shared = applyOps(emptyRegister(), sharedOps);
    this.cache = { ...shared, logs: {} };
    this.logsByCampus = new Map();
    for (const [campus, ops] of perCampus) {
      this.logsByCampus.set(campus, applyOps(emptyRegister(), ops).logs);
    }
    this.cachedSeq = last;
    return this.cache;
  }

  private get data(): RegisterData {
    return this.cache ?? emptyRegister();
  }

  /** One campus's view: its own logs plus the shared books. */
  private snapshotFor(campus: string): RegisterData {
    const shared = this.data;
    // The printed campus name follows the campus record, not the shared
    // settings, so a rename shows on that campus's bill everywhere at once.
    const record = this.campusRows().find((item) => item.id === campus);
    return {
      settings: record ? { ...shared.settings, campusName: record.name } : shared.settings,
      reminders: shared.reminders,
      expenses: shared.expenses,
      logs: this.logsByCampus.get(campus) ?? {},
    };
  }

  /** Reads the campus the request is for, falling back to the default. */
  private campusOf(url: URL): string {
    const requested = url.searchParams.get("campus") ?? "";
    return CAMPUS_ID_RE.test(requested) ? requested : DEFAULT_CAMPUS;
  }

  private campusRows(): Campus[] {
    return this.sql
      .exec("SELECT id, name, created_at, archived FROM campuses ORDER BY created_at, id")
      .toArray()
      .map((row) => ({
        id: String(row.id),
        name: String(row.name),
        createdAt: Number(row.created_at),
        archived: Number(row.archived) === 1,
      }));
  }

  /** The campus list, creating the migrated first campus on demand. */
  private async campuses(): Promise<Campus[]> {
    await this.warm();
    const existing = this.campusRows();
    if (existing.length > 0) return existing;
    const name = (this.data.settings.campusName || this.data.settings.clientName || "Main campus").slice(0, 60);
    const campus: Campus = { id: DEFAULT_CAMPUS, name, createdAt: Date.now(), archived: false };
    this.sql.exec(
      "INSERT OR IGNORE INTO campuses (id, name, created_at, archived) VALUES (?, ?, ?, 0)",
      campus.id,
      campus.name,
      campus.createdAt,
    );
    return this.campusRows();
  }

  private async handleCampuses(request: Request): Promise<Response> {
    await this.warm();
    if (request.method === "GET") {
      return Response.json({ campuses: await this.campuses() }, { headers: { "Cache-Control": "no-store" } });
    }
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

    let body: { action?: unknown; id?: unknown; name?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return Response.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const list = await this.campuses();
    const action = String(body.action ?? "");

    if (action === "create") {
      const name = String(body.name ?? "").trim().slice(0, 60);
      if (!name) return Response.json({ error: "A campus needs a name." }, { status: 400 });
      if (list.length >= 12) return Response.json({ error: "Up to 12 campuses." }, { status: 400 });
      // A stable random id, so renaming never touches stored logs.
      let id = "";
      do {
        id = `c-${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
      } while (list.some((item) => item.id === id));
      this.sql.exec(
        "INSERT INTO campuses (id, name, created_at, archived) VALUES (?, ?, ?, 0)",
        id,
        name,
        Date.now(),
      );
    } else if (action === "rename") {
      const id = String(body.id ?? "");
      const name = String(body.name ?? "").trim().slice(0, 60);
      if (!name) return Response.json({ error: "A campus needs a name." }, { status: 400 });
      if (!list.some((item) => item.id === id)) return Response.json({ error: "Unknown campus." }, { status: 404 });
      this.sql.exec("UPDATE campuses SET name = ? WHERE id = ?", name, id);
    } else if (action === "archive" || action === "restore") {
      const id = String(body.id ?? "");
      if (!list.some((item) => item.id === id)) return Response.json({ error: "Unknown campus." }, { status: 404 });
      const open = list.filter((item) => !item.archived);
      if (action === "archive" && open.length <= 1) {
        return Response.json({ error: "Keep at least one campus open." }, { status: 400 });
      }
      // Archived, never deleted: the logs stay and can be restored.
      this.sql.exec("UPDATE campuses SET archived = ? WHERE id = ?", action === "archive" ? 1 : 0, id);
    } else {
      return Response.json({ error: "Unknown action." }, { status: 400 });
    }

    const campuses = this.campusRows();
    // Every device gets the new list without waiting for a reload.
    this.broadcastAll({ type: "campuses", campuses });
    return Response.json({ campuses });
  }

  /**
   * Sends to sockets viewing one campus. A day op must never reach a phone
   * looking at a different campus, or the two ledgers would visibly merge.
   */
  private broadcast(message: unknown, campus: string, except?: WebSocket): void {
    const text = JSON.stringify(message);
    for (const [socket, socketCampus] of this.clients) {
      if (socket === except || socketCampus !== campus) continue;
      try {
        socket.send(text);
      } catch {
        this.clients.delete(socket);
      }
    }
  }

  /** Sends to every socket regardless of campus (campus list changes). */
  private broadcastAll(message: unknown): void {
    const text = JSON.stringify(message);
    for (const socket of this.clients.keys()) {
      try {
        socket.send(text);
      } catch {
        this.clients.delete(socket);
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.endsWith("/ops")) return this.handleOps(request);
    if (url.pathname.endsWith("/campuses")) return this.handleCampuses(request);

    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.accept(server, this.campusOf(url));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname.endsWith("/snapshot")) {
      await this.warm();
      return Response.json({ data: this.snapshotFor(this.campusOf(url)), seq: this.cachedSeq });
    }

    if (url.pathname.endsWith("/push/tick")) return this.handleTick(request);
    if (url.pathname.endsWith("/push/diagnostics")) return this.handleDiagnostics();
    if (url.pathname.endsWith("/push/key")) return this.handleKey();
    if (url.pathname.endsWith("/push/subscribe")) return this.handleSubscribe(request);
    if (url.pathname.endsWith("/push/unsubscribe")) return this.handleUnsubscribe(request);
    if (url.pathname.endsWith("/push/status")) return this.handleStatus();
    if (url.pathname.endsWith("/push/test")) return this.handleTestPush(request);

    return new Response("Not found", { status: 404 });
  }

  private accept(socket: WebSocket, campus: string): void {
    socket.accept();
    this.clients.set(socket, campus);
    const forget = () => this.clients.delete(socket);
    socket.addEventListener("close", forget);
    socket.addEventListener("error", forget);
    socket.addEventListener("message", (event) => {
      void this.handleMessage(socket, event.data);
    });
    void this.warm().then(() => {
      try {
        socket.send(JSON.stringify({ type: "snapshot", data: this.snapshotFor(campus), seq: this.cachedSeq }));
      } catch {
        forget();
      }
    });
  }

  private async handleMessage(socket: WebSocket, raw: unknown): Promise<void> {
    await this.warm();
    if (typeof raw !== "string") return;
    let message: { type?: string; ops?: unknown; clientId?: unknown };
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (message.type === "ping") {
      try {
        socket.send(JSON.stringify({ type: "pong" }));
      } catch {
        /* socket already gone */
      }
      return;
    }
    if (message.type !== "ops" || !Array.isArray(message.ops)) return;
    const clientId = typeof message.clientId === "string" ? message.clientId.slice(0, 40) : "";
    const campus = this.clients.get(socket) ?? DEFAULT_CAMPUS;
    const applied = await this.write(message.ops, campus);
    const ids = applied.map((entry) => entry.id);
    try {
      socket.send(JSON.stringify({ type: "ack", ids, seq: this.cachedSeq }));
    } catch {
      /* ignore */
    }
    if (applied.length > 0) {
      this.broadcast(
        { type: "ops", ops: applied.map((entry) => entry.op), seq: this.cachedSeq, clientId },
        campus,
        socket,
      );
      // Settings or an expense changed: every campus view must agree.
      if (applied.some((entry) => entry.op.t !== "day")) {
        this.broadcastAll({ type: "shared", seq: this.cachedSeq });
      }
    }
  }

  /** Stores new envelopes, skipping ids already stored, and returns what landed. */
  private async write(raw: unknown, campus = DEFAULT_CAMPUS): Promise<Array<{ id: string; op: SyncOp }>> {
    await this.warm();
    if (!Array.isArray(raw)) return [];
    const accepted: Array<{ id: string; op: SyncOp }> = [];
    const ops: SyncOp[] = [];
    for (const item of raw.slice(0, MAX_BATCH)) {
      if (!item || typeof item !== "object") continue;
      const envelope = item as Partial<SyncEnvelope>;
      const id = typeof envelope.id === "string" ? envelope.id.slice(0, 80) : "";
      const op = cleanOp(envelope.op);
      if (!id || !op) continue;
      const seen = this.sql.exec("SELECT id FROM seen WHERE id = ?", id).toArray();
      if (seen.length > 0) continue;
      accepted.push({ id, op });
      ops.push(op);
    }
    if (accepted.length === 0) return [];

    let seq = this.cachedSeq;
    for (const entry of accepted) {
      const cursor = this.sql.exec(
        "INSERT INTO ops (op, campus) VALUES (?, ?) RETURNING seq",
        JSON.stringify(entry.op),
        campus,
      );
      seq = Number(cursor.toArray()[0]?.seq ?? seq + 1);
      this.sql.exec("INSERT INTO seen (id, seq) VALUES (?, ?)", entry.id, seq);
    }
    this.cachedSeq = seq;
    // Shared ops move the shared books; day and replace ops move this campus's
    // logs. Keeping them apart is what stops one campus overwriting another.
    const sharedOps = ops.filter((op) => op.t !== "day");
    const logOps = ops.filter((op) => op.t === "day" || op.t === "replace");
    this.cache = { ...applyOps(this.data, sharedOps), logs: {} };
    if (logOps.length > 0) {
      const current = this.logsByCampus.get(campus) ?? {};
      const base: RegisterData = { ...this.data, logs: current };
      this.logsByCampus.set(campus, applyOps(base, logOps).logs);
    }
    // A new campus can appear with its first edit; keep the list truthful, but
    // never show a raw id as the campus name in the switch.
    if (campus !== DEFAULT_CAMPUS) {
      this.sql.exec(
        "INSERT OR IGNORE INTO campuses (id, name, created_at, archived) VALUES (?, ?, ?, 0)",
        campus,
        "New campus",
        Date.now(),
      );
    }
    return accepted;
  }


  /* ---------------- Web Push ---------------- */

  /**
   * The push signing key. A secret in the environment wins (useful for a
   * planned rotation), otherwise one is generated on first use and stored in
   * this object's SQLite so it survives restarts and redeploys.
   */
  private vapid(): { key: string; subject: string } | null {
    const subject = this.env.VAPID_SUBJECT || DEFAULT_VAPID_SUBJECT;
    if (this.env.VAPID_PRIVATE_KEY) return { key: this.env.VAPID_PRIVATE_KEY, subject };
    const stored = this.sql.exec("SELECT value FROM config WHERE key = 'vapid'").toArray()[0];
    if (stored) return { key: String(stored.value), subject };
    return null;
  }

  /** Creates the keypair the first time it is needed. */
  private async ensureVapid(): Promise<{ key: string; subject: string }> {
    const existing = this.vapid();
    if (existing) return existing;
    const generated = await generateVapidJwk();
    this.sql.exec("INSERT OR REPLACE INTO config (key, value) VALUES ('vapid', ?)", generated);
    return { key: generated, subject: this.env.VAPID_SUBJECT || DEFAULT_VAPID_SUBJECT };
  }

  /** Public half of the VAPID key, needed by PushManager.subscribe(). */
  private async handleKey(): Promise<Response> {
    const config = await this.ensureVapid();
    if (!config) return Response.json({ ready: false, key: null }, { headers: { "Cache-Control": "no-store" } });
    try {
      return Response.json(
        { ready: true, key: await vitePublicKey(config.key) },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch {
      // A malformed secret is a configuration error, not a client error.
      return Response.json({ ready: false, key: null }, { headers: { "Cache-Control": "no-store" } });
    }
  }

  /**
   * Read-only view of what the push services have been saying. Deliberately
   * hides endpoints and keys: it is public, and a subscription endpoint is a
   * capability that must not leak.
   */
  private async handleDiagnostics(): Promise<Response> {
    await this.warm();
    const currentKey = (() => {
      try {
        const stored = this.sql.exec("SELECT value FROM config WHERE key = 'vapid'").toArray()[0];
        return stored ? String(JSON.parse(String(stored.value)).x ?? "") : "";
      } catch {
        return "";
      }
    })();
    const devices = this.sql
      .exec("SELECT endpoint, label, created_at, vapid FROM devices ORDER BY created_at")
      .toArray()
      .map((row) => {
        let host = "invalid";
        try {
          host = new URL(String(row.endpoint)).host;
        } catch {
          /* keep "invalid" */
        }
        const subscribedKey = String(row.vapid ?? "");
        return {
          host,
          label: String(row.label ?? ""),
          added: new Date(Number(row.created_at)).toISOString(),
          // "unknown" means the device registered before this check existed;
          // "stale" is the silent-failure case: 201 accepted, phone silent.
          keyBinding: subscribedKey === "" ? "unknown" : subscribedKey === currentKey ? "current" : "stale",
        };
      });
    const sent = this.sql.exec("SELECT date, slot FROM sent_reminders ORDER BY date DESC, slot").toArray();
    const key = this.sql.exec("SELECT value FROM config WHERE key = 'vapid'").toArray()[0];
    const keyInfo = key
      ? await (async () => {
          try {
            const jwk = JSON.parse(String(key.value)) as JsonWebKey;
            return { derivedPublicKey: (await vitePublicKey(String(key.value))).slice(0, 12) + "…", x: jwk.x };
          } catch {
            return { error: "stored key is unreadable" };
          }
        })()
      : null;
    return Response.json(
      {
        devices,
        reminders: this.data.reminders,
        sentMarks: sent.map((row) => `${row.date} ${row.slot}`),
        key: keyInfo,
        trace: pushTrace.slice(-20),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  private deviceCount(): number {
    return Number(this.sql.exec("SELECT COUNT(*) AS n FROM devices").toArray()[0]?.n ?? 0);
  }

  private async handleStatus(): Promise<Response> {
    await this.warm();
    return Response.json(
      {
        configured: true,
        devices: this.deviceCount(),
        reminders: this.data.reminders,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  /** Registers (or refreshes) this phone's push subscription. */
  private async handleSubscribe(request: Request): Promise<Response> {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    const config = await this.ensureVapid();
    if (!config) return Response.json({ error: "Push is not available." }, { status: 503 });
    let body: {
      endpoint?: unknown;
      keys?: { p256dh?: unknown; auth?: unknown };
      label?: unknown;
      vapid?: unknown;
    };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return Response.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const endpoint = typeof body.endpoint === "string" ? body.endpoint : "";
    const p256dh = typeof body.keys?.p256dh === "string" ? body.keys.p256dh : "";
    const auth = typeof body.keys?.auth === "string" ? body.keys.auth : "";
    if (!/^https:\/\//.test(endpoint) || endpoint.length > 1024 || !p256dh || !auth) {
      return Response.json({ error: "Invalid subscription" }, { status: 400 });
    }
    const label = typeof body.label === "string" ? body.label.slice(0, 80) : "";
    // A subscription made with one VAPID key cannot be decrypted after the
    // server switches keys, and the push service still returns 201 — the phone
    // just stays silent. Recording the key the client used lets the status
    // endpoint spot stale subscriptions instead of pretending all is well.
    const vapid = typeof body.vapid === "string" ? body.vapid.slice(0, 200) : "";
    this.sql.exec(
      `INSERT INTO devices (endpoint, p256dh, auth, label, created_at, vapid) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth,
         label = excluded.label, vapid = excluded.vapid`,
      endpoint,
      p256dh,
      auth,
      label,
      Date.now(),
      vapid,
    );
    return Response.json({ ok: true, devices: this.deviceCount() });
  }

  private async handleUnsubscribe(request: Request): Promise<Response> {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    let body: { endpoint?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return Response.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const endpoint = typeof body.endpoint === "string" ? body.endpoint : "";
    if (endpoint) this.sql.exec("DELETE FROM devices WHERE endpoint = ?", endpoint);
    return Response.json({ ok: true, devices: this.deviceCount() });
  }

  /** Sends a notification right now, so the setup can be verified at once. */
  private async handleTestPush(request: Request): Promise<Response> {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    const config = await this.ensureVapid();
    let body: { endpoint?: unknown } = {};
    try {
      body = (await request.json()) as typeof body;
    } catch {
      /* an empty body means "send to every device" */
    }

    // A public endpoint must not become a way to buzz someone's phone on
    // repeat, so a test is allowed at most once every 20 seconds.
    const last = Number(
      this.sql.exec("SELECT value FROM config WHERE key = 'last_test'").toArray()[0]?.value ?? 0,
    );
    if (Date.now() - last < 20_000) {
      return Response.json({ ok: false, sent: 0, error: "Just sent one — try again in a moment." }, { status: 429 });
    }
    this.sql.exec("INSERT OR REPLACE INTO config (key, value) VALUES ('last_test', ?)", String(Date.now()));

    const systems = this.loadDevices(typeof body.endpoint === "string" ? body.endpoint : undefined);
    if (systems.length === 0) return Response.json({ ok: false, sent: 0, error: "No device subscribed yet." });
    const result = await this.deliver(
      systems,
      {
        title: "Reminders are working 🎉",
        body: "This is how your twice-daily meal-fix reminder will arrive, even with the screen off.",
        url: "/?page=meals",
        tag: "mess-test",
      },
      config,
    );
    return Response.json({ ok: result.sent > 0, ...result });
  }

  private loadDevices(only?: string): PushSubscriptionRecord[] {
    const rows = only
      ? this.sql.exec("SELECT endpoint, p256dh, auth FROM devices WHERE endpoint = ?", only).toArray()
      : this.sql.exec("SELECT endpoint, p256dh, auth FROM devices").toArray();
    return rows.map((row) => ({
      endpoint: String(row.endpoint),
      p256dh: String(row.p256dh),
      auth: String(row.auth),
    }));
  }

  /** Pushes to every phone, pruning subscriptions the push service rejected. */
  private async deliver(
    systems: PushSubscriptionRecord[],
    message: { title: string; body: string; url?: string; tag?: string },
    config: { key: string; subject: string },
  ): Promise<{ sent: number; failed: number; gone: number }> {
    let sent = 0;
    let failed = 0;
    let gone = 0;
    for (const system of systems) {
      const result = await sendPush(system, message, config.key, config.subject);
      if (result === "sent") sent += 1;
      else if (result === "gone") {
        gone += 1;
        this.sql.exec("DELETE FROM devices WHERE endpoint = ?", system.endpoint);
      } else failed += 1;
    }
    return { sent, failed, gone };
  }

  /**
   * HTTP entry point for the cron. Durable Object methods are only callable
   * over RPC by extending the `DurableObject` base class, so the scheduled
   * handler talks to this object the same way every other caller does: fetch.
   *
   * Safe to expose: it only fires inside the 15-minute due window, only when
   * reminders are on, and at most once per slot per day (see sendDueReminder).
   */
  private async handleTick(request: Request): Promise<Response> {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    const secret = this.env.CRON_SECRET;
    if (secret && request.headers.get("x-mess-cron") !== secret) {
      return new Response("Forbidden", { status: 403 });
    }
    return Response.json(await this.sendDueReminder(), { headers: { "Cache-Control": "no-store" } });
  }

  /**
   * Called by the Worker's cron. Sends at most one reminder per slot per day,
   * and only when the whole day is still unlogged (or the evening check finds
   * no meals at all).
   */
  async sendDueReminder(): Promise<{ sent: number; slot?: string; date?: string; reason?: string }> {
    await this.warm();
    const config = await this.ensureVapid();
    const reminders = this.data.reminders;
    if (!reminders.enabled) return { sent: 0, reason: "disabled" };
    const due = dueReminder(new Date(), reminders, REMINDER_WINDOW_MINUTES);
    if (!due) return { sent: 0, reason: "not-due" };
    console.log("reminder due", due.slot, due.dateKey);

    const already = this.sql
      .exec("SELECT date FROM sent_reminders WHERE date = ? AND slot = ?", due.dateKey, due.slot)
      .toArray();
    if (already.length > 0) return { sent: 0, reason: "already-sent" };

    /* Which campuses still have nothing logged? Costs and rates are shared,
     * but the meal register is per campus, so the nudge names the ones that
     * actually need attention instead of buzzing once per branch. */
    const campuses = (await this.campuses()).filter((campus) => !campus.archived);
    const pending = campuses.filter((campus) => {
      const log = this.logsByCampus.get(campus.id)?.[due.dateKey];
      if (log?.status === "vacation") return false;
      return !(log && hasMeals(log));
    });
    if (pending.length === 0) return { sent: 0, reason: "already-logged" };

    const systems = this.loadDevices();
    if (systems.length === 0) return { sent: 0, reason: "no-devices" };

    const brand = this.data.settings.clientName;
    const names = pending.map((campus) => campus.name);
    const who = names.length <= 2 ? names.join(" and ") : `${names.slice(0, 2).join(", ")} +${names.length - 2} more`;
    const message = {
      title: names.length === 1 ? `${brand} · ${names[0]}` : `${brand} · ${names.length} campuses pending`,
      body:
        due.slot === "morning"
          ? `No meals logged yet for ${who}. Tap to fill in today's plates.`
          : `Dinner plates are still missing for ${who}. Tap to log them.`,
      url: "/?page=meals",
      tag: `mess-reminder-${due.slot}`,
    };
    const result = await this.deliver(systems, message, config);

    // Mark the slot when something was delivered, or when every subscription
    // turned out to be dead (nothing left to tell). A transient failure is NOT
    // marked, so the next tick inside the same window retries instead of
    // silently losing that reminder for the day.
    const deadOnly = result.sent === 0 && result.gone === systems.length;
    if (result.sent > 0 || deadOnly) {
      this.sql.exec("INSERT OR REPLACE INTO sent_reminders (date, slot) VALUES (?, ?)", due.dateKey, due.slot);
    }
    return {
      sent: result.sent,
      slot: due.slot,
      date: due.dateKey,
      ...(result.sent === 0 && !deadOnly ? { reason: "delivery-failed" } : {}),
    };
  }

  private async handleOps(request: Request): Promise<Response> {
    const campus = this.campusOf(new URL(request.url));
    await this.warm();
    if (request.method === "GET") {
      await this.warm();
      return Response.json(
        { data: this.snapshotFor(campus), seq: this.cachedSeq },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

    let body: { ops?: unknown; clientId?: unknown };
    try {
      body = (await request.json()) as { ops?: unknown; clientId?: unknown };
    } catch {
      return Response.json({ error: "Invalid JSON" }, { status: 400 });
    }
    if (!Array.isArray(body.ops)) return Response.json({ error: "Expected an ops array" }, { status: 400 });

    const clientId = typeof body.clientId === "string" ? body.clientId.slice(0, 40) : "";
    const applied = await this.write(body.ops, campus);
    if (applied.length > 0) {
      this.broadcast({ type: "ops", ops: applied.map((entry) => entry.op), seq: this.cachedSeq, clientId }, campus);
      if (applied.some((entry) => entry.op.t !== "day")) {
        this.broadcastAll({ type: "shared", seq: this.cachedSeq });
      }
    }
    return Response.json({ ok: true, ids: applied.map((entry) => entry.id), seq: this.cachedSeq });
  }
}

/** Routes /api/sync to the single shared hall; everything else is static. */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/sync" || url.pathname.startsWith("/api/sync/")) {
      const id = env.HALL.idFromName("shared");
      return env.HALL.get(id).fetch(request);
    }
    return env.ASSETS.fetch(request);
  },

  /**
   * Cron trigger (see wrangler.jsonc). This is what makes reminders work with
   * the phone locked: Cloudflare runs the clock, then pushes to the devices.
   */
  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    const id = env.HALL.idFromName("shared");
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (env.CRON_SECRET) headers["x-mess-cron"] = env.CRON_SECRET;
    const response = await env.HALL.get(id).fetch(
      new Request("https://hall.internal/push/tick", { method: "POST", headers }),
    );
    const result = await response.json();
    console.log("reminder tick", JSON.stringify(result));
  },
} satisfies ExportedHandler<Env>;
