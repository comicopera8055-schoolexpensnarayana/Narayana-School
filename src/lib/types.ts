export const MEALS = [
  { key: "breakfast", label: "Breakfast", short: "B" },
  { key: "lunch", label: "Lunch", short: "L" },
  { key: "hitea", label: "Hi-Tea", short: "H" },
  { key: "dinner", label: "Dinner", short: "D" },
] as const;

export type MealKey = (typeof MEALS)[number]["key"];

export type DayStatus = "active" | "vacation";

export interface DayLog {
  status: DayStatus;
  meals: Record<MealKey, number>;
  note: string;
  /** When this day was last touched, used to settle edits made offline. */
  updatedAt?: number;
}

export interface Rates extends Record<MealKey, number> {}

/** One branch/campus. Ids are permanent; only the displayed name changes. */
export interface Campus {
  id: string;
  name: string;
  createdAt: number;
  archived: boolean;
}

export interface Settings {
  clientName: string;
  /**
   * Which campus this register belongs to. Printed on the service sheet so two
   * statements from the same institution can never be confused for one another.
   * Kept separate from clientName: the institution name stays constant while
   * the campus does not (and multi-campus will reuse this field per register).
   */
  campusName: string;
  defaultStudents: number;
  rates: Rates;
  gstPercent: number;
}

export const EXPENSE_CATEGORIES = [
  "Groceries & Provisions",
  "Vegetables & Fruits",
  "Milk & Dairy",
  "Meat / Eggs / Paneer",
  "LPG / Gas & Fuel",
  "Staff Salaries & Wages",
  "Rent, Water & Electricity",
  "Transport & Misc",
] as const;

export const PAYMENT_MODES = ["UPI", "Cash", "Bank Transfer", "Credit / Due"] as const;

export interface Expense {
  id: string;
  date: string;
  category: string;
  item: string;
  amount: number;
  paymentMode: string;
}

export interface AppData {
  settings: Settings;
  /** Twice-daily logging reminders (shared across devices). */
  reminders: ReminderSettings;
  logs: Record<string, DayLog>;
  expenses: Expense[];
}

export type DayType = "unlogged" | "vacation" | "partial" | "full";

export type Page = "overview" | "meals" | "expenses" | "billing";

export interface MonthStats {
  daysInMonth: number;
  activeDays: number;
  vacationDays: number;
  unloggedDays: number;
  partialDays: number;
  skippedSessions: number;
  mealTotals: Record<MealKey, number>;
  totalPlates: number;
  subtotal: number;
  gstPercent: number;
  gstAmount: number;
  grandTotal: number;
}

export const DEFAULT_SETTINGS: Settings = {
  clientName: "Hostel Mess",
  campusName: "Main campus",
  defaultStudents: 135,
  rates: { breakfast: 30, lunch: 55, hitea: 20, dinner: 55 },
  gstPercent: 0,
};

/** Twice-daily logging reminders. Lives here so AppData and the sync protocol
 * share one shape without importing the reminder engine. */
export interface ReminderSettings {
  enabled: boolean;
  /** Local wall-clock time for the first reminder, 24h "HH:MM". */
  morning: string;
  /** Local wall-clock time for the second reminder. */
  evening: string;
  /** IANA zone the times above refer to. */
  timeZone: string;
}

export const DEFAULT_REMINDERS: ReminderSettings = {
  enabled: false,
  morning: "09:30",
  evening: "20:30",
  timeZone: "Asia/Kolkata",
};

export const STORAGE_KEY = "mess_tracker_v2";
