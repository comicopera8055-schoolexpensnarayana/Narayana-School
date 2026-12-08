import {
  DEFAULT_REMINDERS,
  DEFAULT_SETTINGS,
  STORAGE_KEY,
  type AppData,
  type DayLog,
  type Expense,
  type Settings,
} from "./types";
import { cleanReminders } from "./reminders";
import { store } from "./safe-storage";
import { normalizeExpense, normalizeLog, normaliseSettings } from "./mess";

export interface LoadResult {
  data: AppData;
  /** True when nothing existed yet and fresh defaults were created. */
  isNew: boolean;
  /** Set when stored data could not be parsed fully; the raw text is kept for recovery. */
  recoveryBackup: string | null;
}

export function emptyData(): AppData {
  return {
    settings: structuredClone(DEFAULT_SETTINGS),
    reminders: structuredClone(DEFAULT_REMINDERS),
    logs: {},
    expenses: [],
  };
}

function normalizeData(raw: unknown): { data: AppData; partial: boolean } {
  const source = (raw && typeof raw === "object" ? raw : {}) as Partial<AppData>;
  let partial = false;

  const logs: Record<string, DayLog> = {};
  if (source.logs && typeof source.logs === "object") {
    for (const [key, value] of Object.entries(source.logs)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) {
        partial = true;
        continue;
      }
      const log = normalizeLog(value);
      if (log) logs[key] = log;
      else partial = true;
    }
  } else if (source.logs !== undefined) {
    partial = true;
  }

  const expenses: Expense[] = [];
  if (Array.isArray(source.expenses)) {
    for (const item of source.expenses) {
      const expense = normalizeExpense(item);
      if (expense) expenses.push(expense);
      else partial = true;
    }
  } else if (source.expenses !== undefined) {
    partial = true;
  }

  return {
    data: {
      settings: normaliseSettings(source.settings),
      reminders: cleanReminders(source.reminders),
      logs,
      expenses,
    },
    partial,
  };
}

export function loadData(): LoadResult {
  let raw: string | null = null;
  try {
    raw = store.getItem(STORAGE_KEY);
  } catch {
    return { data: emptyData(), isNew: true, recoveryBackup: null };
  }

  if (!raw) return { data: emptyData(), isNew: true, recoveryBackup: null };

  try {
    const parsed = JSON.parse(raw) as unknown;
    const { data, partial } = normalizeData(parsed);
    return { data, isNew: false, recoveryBackup: partial ? raw : null };
  } catch {
    return { data: emptyData(), isNew: false, recoveryBackup: raw };
  }
}

/** Returns false when the browser rejected the write (quota, private mode). */
export function saveData(data: AppData): boolean {
  try {
    store.setItem(
      STORAGE_KEY,
      JSON.stringify({
        settings: data.settings,
        reminders: data.reminders,
        logs: data.logs,
        expenses: data.expenses,
      }),
    );
    return true;
  } catch {
    return false;
  }
}

export function parseImport(text: string): { data: AppData; partial: boolean } {
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== "object") throw new Error("File does not contain an object.");
  return normalizeData(parsed);
}

export function updateSettings(data: AppData, settings: Settings): AppData {
  return { ...data, settings };
}
