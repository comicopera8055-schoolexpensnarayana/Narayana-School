/* Shared message shapes between the browser and the sync worker.
 *
 * Imported by both sides, so it stays free of DOM and Cloudflare-only types.
 * The register is stored as granular operations rather than one document: two
 * phones editing different days then never overwrite each other, and replaying
 * the same ops produces the same data everywhere.
 */
import {
  DEFAULT_REMINDERS,
  DEFAULT_SETTINGS,
  type Campus,
  type DayLog,
  type Expense,
  type ReminderSettings,
  type Settings,
} from "./types";

export const SYNC_PROTOCOL = 1;

/** The reduced register — what the app renders. */
export interface RegisterData {
  settings: Settings;
  /** Twice-daily logging reminders; shared so both phones agree. */
  reminders: ReminderSettings;
  logs: Record<string, DayLog>;
  expenses: Expense[];
}

/** A single change to the register, stored by the worker. */
export type SyncOp =
  | { t: "day"; date: string; log: DayLog | null }
  | { t: "settings"; settings: Settings }
  | { t: "reminders"; reminders: ReminderSettings }
  | { t: "expense-add"; expense: Expense }
  | { t: "expense-del"; id: string }
  | { t: "clear" }
  | { t: "replace"; data: RegisterData };

/** Every queued op carries an id so the server can ignore a replayed one. */
export interface SyncEnvelope {
  id: string;
  op: SyncOp;
}

export type ClientMessage =
  | { type: "ops"; ops: SyncEnvelope[]; clientId: string }
  | { type: "ping" };

export type ServerMessage =
  | { type: "snapshot"; data: RegisterData; seq: number }
  | { type: "ops"; ops: SyncOp[]; seq: number; clientId: string }
  | { type: "ack"; ids: string[]; seq: number }
  /** The campus list changed (created, renamed, archived) on another device. */
  | { type: "campuses"; campuses: Campus[] }
  /** Shared books changed (rates, expenses) — reload to stay in step. */
  | { type: "shared"; seq: number };

export function emptyRegister(): RegisterData {
  return {
    settings: structuredClone(DEFAULT_SETTINGS),
    reminders: structuredClone(DEFAULT_REMINDERS),
    logs: {},
    expenses: [],
  };
}

/**
 * Older snapshots predate reminders. Filling the field here (rather than in
 * each consumer) keeps every reducer result complete, so the Worker, the page
 * and saved data all agree on the shape.
 */
export function withDefaults(data: RegisterData): RegisterData {
  if (data.reminders) return data;
  return { ...data, reminders: structuredClone(DEFAULT_REMINDERS) };
}

/** Reduces ops in order. Pure, so the worker and the browser agree exactly. */
export function applyOps(data: RegisterData, ops: readonly SyncOp[]): RegisterData {
  let next = withDefaults(data);
  // withDefaults may already have returned a new object, so comparing with
  // `data` is not enough to know whether logs/expenses are safe to touch.
  // Track ownership explicitly: the input must never be mutated.
  let ownsContainers = false;
  const copy = () => {
    if (!ownsContainers) {
      next = { ...next, logs: { ...next.logs }, expenses: [...next.expenses] };
      ownsContainers = true;
    }
    return next;
  };
  for (const op of ops) {
    switch (op.t) {
      case "day": {
        const target = copy();
        if (op.log) target.logs[op.date] = op.log;
        else delete target.logs[op.date];
        break;
      }
      case "settings":
        copy().settings = op.settings;
        break;
      case "reminders":
        copy().reminders = op.reminders;
        break;
      case "expense-add": {
        const target = copy();
        const index = target.expenses.findIndex((item) => item.id === op.expense.id);
        if (index >= 0) target.expenses[index] = op.expense;
        else target.expenses.push(op.expense);
        break;
      }
      case "expense-del": {
        const target = copy();
        target.expenses = target.expenses.filter((item) => item.id !== op.id);
        break;
      }
      case "clear": {
        const target = copy();
        target.logs = {};
        target.expenses = [];
        break;
      }
      case "replace": {
        const target = copy();
        target.settings = op.data.settings;
        target.reminders = op.data.reminders ?? target.reminders;
        target.logs = { ...op.data.logs };
        target.expenses = [...op.data.expenses];
        break;
      }
    }
  }
  return next;
}
