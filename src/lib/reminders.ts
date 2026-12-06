/* Reminder engine rules, shared by the page and the Worker.
 *
 * Must stay DOM-free: worker/index.ts imports it (see tsconfig.worker.json).
 *
 * Two reminders a day, each one only when that day's register is not already
 * filled: breakfast around mid-morning and dinner in the evening. Times are
 * user local, stored as "HH:MM" and interpreted in the mess location's zone
 * (Asia/Kolkata by default) so a phone set to another time zone still gets
 * its reminders at the right wall-clock time.
 */
import { DEFAULT_REMINDERS, type DayLog, type MealKey, type ReminderSettings } from "./types";

export type { ReminderSettings };
export { DEFAULT_REMINDERS };

export type ReminderSlot = "morning" | "evening";

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Keeps stored settings usable even if the wire carries junk. */
export function cleanReminders(raw: unknown): ReminderSettings {
  const row = (raw && typeof raw === "object" ? raw : {}) as Partial<ReminderSettings>;
  const time = (value: unknown, fallback: string) =>
    typeof value === "string" && TIME_RE.test(value) ? value : fallback;
  return {
    enabled: row.enabled === true,
    morning: time(row.morning, DEFAULT_REMINDERS.morning),
    evening: time(row.evening, DEFAULT_REMINDERS.evening),
    timeZone:
      typeof row.timeZone === "string" && row.timeZone.length > 0 && row.timeZone.length <= 64
        ? row.timeZone
        : DEFAULT_REMINDERS.timeZone,
  };
}

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
}

function zoneParts(date: Date, timeZone: string): Parts {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
  });
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) parts[part.type] = part.value;
  const weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  // en-CA hour 24 can appear at midnight; normalise it to 0.
  const hour = Number(parts.hour) % 24;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour,
    minute: Number(parts.minute),
    weekday: Math.max(0, weekdayNames.indexOf(parts.weekday ?? "Sun")),
  };
}

/** Today's date key in the mess time zone, e.g. "2026-12-06". */
export function todayKeyInZone(date: Date, timeZone: string): string {
  const parts = zoneParts(date, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

function minutesOfDay(time: string): number {
  const match = TIME_RE.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : 0;
}

/** True when the log has at least one meal with a positive count. */
export function hasMeals(log: DayLog | undefined | null): boolean {
  if (!log || log.status === "vacation") return false;
  return (["breakfast", "lunch", "hitea", "dinner"] as MealKey[]).some((key) => (log.meals?.[key] ?? 0) > 0);
}

export interface DueReminder {
  slot: ReminderSlot;
  dateKey: string;
  /** Minutes since midnight in the mess zone, used for the "due within" window. */
  dueMinute: number;
}

/**
 * Which reminder (if any) is inside the window that ends at `now`.
 *
 * The cron runs every 15 minutes; a reminder counts as due once its scheduled
 * minute has passed within the last `windowMinutes`, so one missed tick does
 * not skip the notification and a later tick does not repeat it (the server
 * also stores a per-day "sent" mark).
 */
export function dueReminder(
  now: Date,
  reminders: ReminderSettings,
  windowMinutes = 15,
): DueReminder | null {
  if (!reminders.enabled) return null;
  const parts = zoneParts(now, reminders.timeZone);
  const nowMinute = parts.hour * 60 + parts.minute;
  const slots: Array<{ slot: ReminderSlot; at: number }> = [
    { slot: "morning", at: minutesOfDay(reminders.morning) },
    { slot: "evening", at: minutesOfDay(reminders.evening) },
  ];
  let best: DueReminder | null = null;
  for (const entry of slots) {
    const elapsed = nowMinute - entry.at;
    if (elapsed >= 0 && elapsed < windowMinutes) {
      if (!best || entry.at < best.dueMinute) {
        best = {
          slot: entry.slot,
          dateKey: `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`,
          dueMinute: entry.at,
        };
      }
    }
  }
  return best;
}

/** Copy for the notification itself. */
export function reminderMessage(
  slot: ReminderSlot,
  dateKey: string,
  log: DayLog | undefined | null,
  hostelName: string,
): { title: string; body: string; url: string; tag: string } {
  const readable = new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "short",
  }).format(new Date(`${dateKey}T12:00:00Z`));
  const missing: MealKey[] = (["breakfast", "lunch", "hitea", "dinner"] as MealKey[]).filter(
    (key) => !((log?.meals?.[key] ?? 0) > 0),
  );
  const labels: Record<MealKey, string> = {
    breakfast: "Breakfast",
    lunch: "Lunch",
    hitea: "Hi-Tea",
    dinner: "Dinner",
  };
  const left = missing.length === 0 ? "" : ` Still empty: ${missing.map((key) => labels[key]).join(", ")}.`;
  return {
    title: slot === "morning" ? "Log the meal fix ☀️" : "Evening meal fix 🌙",
    body: `${hostelName} · ${readable}.${left || " Tap to review today's counts."}`,
    url: "/?page=meals",
    tag: `mess-${slot}-${dateKey}`,
  };
}
