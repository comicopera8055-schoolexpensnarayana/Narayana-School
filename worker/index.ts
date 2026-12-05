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
import { DEFAULT_SETTINGS, type DayLog, type Expense, type MealKey, type Settings } from "../src/lib/types";
import { applyOps, emptyRegister, type RegisterData, type SyncEnvelope, type SyncOp } from "../src/lib/sync-protocol";

export interface Env {
  HALL: DurableObjectNamespace;
  ASSETS: Fetcher;
}

const MEAL_KEYS: MealKey[] = ["breakfast", "lunch", "hitea", "dinner"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DATE_MS = Date.UTC(2200, 0, 1);
const MAX_AMOUNT = 10_000_000;
const MAX_BATCH = 500;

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
  return { settings, logs, expenses };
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
  private clients = new Set<WebSocket>();
  private cache: RegisterData | null = null;
  private cachedSeq = 0;

  constructor(state: DurableObjectState, _env: Env) {
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ops (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      op TEXT NOT NULL
    )`);
    // Replayed batches are recognised by id, so a reconnect never applies twice.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS seen (
      id TEXT PRIMARY KEY,
      seq INTEGER NOT NULL
    )`);
    state.blockConcurrencyWhile(async () => {
      await this.warm();
    });
  }

  /** Rebuilds the register from stored ops. Cheap: a mess register is small. */
  private async warm(): Promise<RegisterData> {
    if (this.cache) return this.cache;
    let data = emptyRegister();
    let last = 0;
    const ops: SyncOp[] = [];
    for (const raw of this.sql.exec("SELECT seq, op FROM ops ORDER BY seq").toArray()) {
      const seq = Number(raw.seq);
      try {
        const op = cleanOp(JSON.parse(String(raw.op)));
        if (op) ops.push(op);
        last = Math.max(last, seq);
      } catch {
        /* a corrupt row must not take the whole hall down */
      }
    }
    data = applyOps(data, ops);
    this.cache = data;
    this.cachedSeq = last;
    return data;
  }

  private get data(): RegisterData {
    return this.cache ?? emptyRegister();
  }

  private broadcast(message: unknown, except?: WebSocket): void {
    const text = JSON.stringify(message);
    for (const socket of this.clients) {
      if (socket === except) continue;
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

    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.accept(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname.endsWith("/snapshot")) {
      await this.warm();
      return Response.json({ data: this.data, seq: this.cachedSeq });
    }

    return new Response("Not found", { status: 404 });
  }

  private accept(socket: WebSocket): void {
    socket.accept();
    this.clients.add(socket);
    const forget = () => this.clients.delete(socket);
    socket.addEventListener("close", forget);
    socket.addEventListener("error", forget);
    socket.addEventListener("message", (event) => {
      void this.handleMessage(socket, event.data);
    });
    void this.warm().then(() => {
      try {
        socket.send(JSON.stringify({ type: "snapshot", data: this.data, seq: this.cachedSeq }));
      } catch {
        forget();
      }
    });
  }

  private async handleMessage(socket: WebSocket, raw: unknown): Promise<void> {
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
    const applied = await this.write(message.ops);
    const ids = applied.map((entry) => entry.id);
    try {
      socket.send(JSON.stringify({ type: "ack", ids, seq: this.cachedSeq }));
    } catch {
      /* ignore */
    }
    if (applied.length > 0) {
      this.broadcast({ type: "ops", ops: applied.map((entry) => entry.op), seq: this.cachedSeq, clientId }, socket);
    }
  }

  /** Stores new envelopes, skipping ids already stored, and returns what landed. */
  private async write(raw: unknown): Promise<Array<{ id: string; op: SyncOp }>> {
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
      const cursor = this.sql.exec("INSERT INTO ops (op) VALUES (?) RETURNING seq", JSON.stringify(entry.op));
      seq = Number(cursor.toArray()[0]?.seq ?? seq + 1);
      this.sql.exec("INSERT INTO seen (id, seq) VALUES (?, ?)", entry.id, seq);
    }
    this.cachedSeq = seq;
    this.cache = applyOps(this.data, ops);
    return accepted;
  }

  private async handleOps(request: Request): Promise<Response> {
    if (request.method === "GET") {
      await this.warm();
      return Response.json({ data: this.data, seq: this.cachedSeq }, { headers: { "Cache-Control": "no-store" } });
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
    const applied = await this.write(body.ops);
    if (applied.length > 0) {
      this.broadcast({ type: "ops", ops: applied.map((entry) => entry.op), seq: this.cachedSeq, clientId });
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
} satisfies ExportedHandler<Env>;
