import {
  DEFAULT_REMINDERS,
  DEFAULT_SETTINGS,
  STORAGE_KEY,
  type AppData,
  type Campus,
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
  /** Every known campus, archived ones included. */
  campuses: Campus[];
  /** The campus whose register was loaded. */
  activeCampus: string;
}

/**
 * One blob holds every campus's register.
 *
 * A campus owns only its meal logs; rates, student strength, GST and the
 * expense ledger are shared, so those blocks are copied into each register on
 * load rather than stored once. That keeps every existing component working on
 * a single `AppData` — the campus is chosen when loading, not when rendering.
 * Saving writes the shared blocks back to all campuses so they can never drift.
 */
interface CampusBlob {
  version: 3;
  active: string;
  campuses: Campus[];
  registers: Record<string, AppData>;
  /**
   * True only for a blob created on a device that has never held a register.
   * It drives the one-time setup dialog; a newly added empty campus must never
   * look like a first run.
   */
  firstRun?: boolean;
}

const CAMPUS_KEY = "mess_tracker_campuses_v3";
/** The pre-campus key. Read once during migration, then left untouched. */
const LEGACY_KEY = STORAGE_KEY;
const DEFAULT_CAMPUS_ID = "main";
const DEFAULT_CAMPUS_NAME = "Main campus";

function readBlob(): CampusBlob | null {
  try {
    const raw = store.getItem(CAMPUS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CampusBlob>;
    if (parsed?.version !== 3 || !parsed.registers || !Array.isArray(parsed.campuses)) return null;
    return parsed as CampusBlob;
  } catch {
    return null;
  }
}

function writeBlob(blob: CampusBlob): boolean {
  try {
    store.setItem(CAMPUS_KEY, JSON.stringify(blob));
    return true;
  } catch {
    return false;
  }
}

/**
 * Builds the first blob, taking over the pre-campus register if there is one.
 * The old key is left in place on purpose: if anything looks wrong, the
 * original bytes are still there to recover from.
 */
function migrate(): CampusBlob {
  let hadLegacy = false;
  let legacy: Partial<AppData> | null = null;
  try {
    const raw = store.getItem(LEGACY_KEY);
    if (raw) {
      hadLegacy = true;
      legacy = JSON.parse(raw) as Partial<AppData>;
    }
  } catch {
    legacy = null;
  }

  const settings = normaliseSettings(legacy?.settings);
  const campus: Campus = {
    id: DEFAULT_CAMPUS_ID,
    name: settings.campusName || settings.clientName || DEFAULT_CAMPUS_NAME,
    createdAt: Date.now(),
    archived: false,
  };

  let register: AppData;
  if (legacy) {
    try {
      register = normalizeData(legacy).data;
    } catch {
      register = emptyData();
    }
  } else {
    register = emptyData();
  }

  const blob: CampusBlob = {
    version: 3,
    active: campus.id,
    campuses: [campus],
    registers: { [campus.id]: register },
    firstRun: !hadLegacy,
  };
  writeBlob(blob);
  return blob;
}

function ensureBlob(): CampusBlob {
  const existing = readBlob();
  if (existing) return existing;
  return migrate();
}

/**
 * The shared blocks (settings, rates, expenses) are common to every campus.
 * `campusName` is the one exception: it is the name printed on this campus's
 * statement, so it always follows the campus record, never another branch's.
 */
function withShared(register: AppData, shared: AppData, campusName?: string): AppData {
  return {
    ...register,
    settings: campusName ? { ...shared.settings, campusName } : shared.settings,
    reminders: shared.reminders,
    expenses: shared.expenses,
  };
}

export function loadCampuses(): { campuses: Campus[]; active: string } {
  const blob = ensureBlob();
  const open = blob.campuses.filter((campus) => !campus.archived);
  const active = open.some((campus) => campus.id === blob.active) ? blob.active : (open[0]?.id ?? blob.active);
  return { campuses: blob.campuses, active };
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
  let blob: CampusBlob;
  try {
    blob = ensureBlob();
  } catch {
    return { data: emptyData(), isNew: true, recoveryBackup: null, campuses: [], activeCampus: DEFAULT_CAMPUS_ID };
  }

  const open = blob.campuses.filter((campus) => !campus.archived);
  const campus = open.find((item) => item.id === blob.active) ?? open[0];
  const id = campus?.id ?? blob.active;
  const stored = campus ? blob.registers[campus.id] : undefined;

  // First run means "this device has never had a register". An empty campus on
  // an existing install is a new branch, not a fresh start, so it must not
  // trigger the setup dialog.
  const isNew = Boolean(blob.firstRun);

  if (!stored) {
    return { data: emptyData(), isNew, recoveryBackup: null, campuses: blob.campuses, activeCampus: id };
  }

  try {
    const checked = normalizeData(stored);
    // The printed campus name comes from the campus record, so a rename shows
    // up on the bill without needing a settings edit on every device.
    const data = campus
      ? { ...checked.data, settings: { ...checked.data.settings, campusName: campus.name } }
      : checked.data;
    return {
      data,
      isNew,
      recoveryBackup: checked.partial ? JSON.stringify(stored) : null,
      campuses: blob.campuses,
      activeCampus: id,
    };
  } catch {
    return {
      data: emptyData(),
      isNew,
      recoveryBackup: JSON.stringify(stored),
      campuses: blob.campuses,
      activeCampus: id,
    };
  }
}

/** Saves one campus's register, writing the shared blocks to every campus. */
export function saveCampusData(campusId: string, data: AppData): boolean {
  const blob = ensureBlob();
  const next: CampusBlob = {
    ...blob,
    firstRun: false,
    registers: { ...blob.registers, [campusId]: data },
  };
  // Rates, GST, student strength and expenses are shared: copy them onto every
  // campus so switching tabs can never show an older rate card.
  for (const campus of next.campuses) {
    const register = next.registers[campus.id];
    if (register) next.registers[campus.id] = withShared(register, data, campus.name);
  }
  return writeBlob(next);
}

export function setActiveCampus(campusId: string): void {
  const blob = ensureBlob();
  if (!blob.campuses.some((campus) => campus.id === campusId)) return;
  writeBlob({ ...blob, active: campusId });
}

export function addCampus(name: string, campusId?: string): Campus {
  const blob = ensureBlob();
  const clean = name.trim().slice(0, 60) || `Campus ${blob.campuses.length + 1}`;
  const id = campusId ?? `c-${Math.random().toString(36).slice(2, 10)}`;
  const campus: Campus = { id, name: clean, createdAt: Date.now(), archived: false };
  const shared = blob.registers[blob.active];
  // A new campus starts with no days but the same rate card and books.
  const base = shared ? { ...structuredClone(shared), logs: {} } : emptyData();
  const register = withShared(base, shared ?? base, clean);
  writeBlob({
    ...blob,
    campuses: [...blob.campuses, campus],
    registers: { ...blob.registers, [campus.id]: register },
  });
  return campus;
}

export function renameCampus(campusId: string, name: string): void {
  const blob = ensureBlob();
  const clean = name.trim().slice(0, 60);
  if (!clean) return;
  const register = blob.registers[campusId];
  writeBlob({
    ...blob,
    campuses: blob.campuses.map((campus) => (campus.id === campusId ? { ...campus, name: clean } : campus)),
    registers: register
      ? {
          ...blob.registers,
          [campusId]: { ...register, settings: { ...register.settings, campusName: clean } },
        }
      : blob.registers,
  });
}

/** Archived, never deleted: the logs stay and the campus can be restored. */
export function archiveCampus(campusId: string, archived = true): void {
  const blob = ensureBlob();
  const open = blob.campuses.filter((campus) => !campus.archived && campus.id !== campusId);
  if (archived && open.length === 0) return;
  const campuses = blob.campuses.map((campus) =>
    campus.id === campusId ? { ...campus, archived } : campus,
  );
  const nextActive = campuses.some((campus) => !campus.archived && campus.id === blob.active)
    ? blob.active
    : (campuses.find((campus) => !campus.archived)?.id ?? blob.active);
  writeBlob({ ...blob, campuses, active: nextActive });
}

/** Returns false when the browser rejected the write (quota, private mode). */
export function saveData(data: AppData): boolean {
  const { active } = loadCampuses();
  return saveCampusData(active, data);
}

export function parseImport(text: string): { data: AppData; partial: boolean } {
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== "object") throw new Error("File does not contain an object.");
  return normalizeData(parsed);
}

export function updateSettings(data: AppData, settings: Settings): AppData {
  return { ...data, settings };
}
