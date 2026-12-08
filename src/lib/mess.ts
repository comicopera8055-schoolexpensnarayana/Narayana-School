import {
  DEFAULT_REMINDERS,
  DEFAULT_SETTINGS,
  MEALS,
  type AppData,
  type DayLog,
  type DayType,
  type Expense,
  type MealKey,
  type MonthStats,
  type Settings,
} from "./types";

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const pad2 = (n: number): string => String(n).padStart(2, "0");

export function toDateKey(year: number, monthIndex: number, day: number): string {
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

export function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

export function formatINR(amount: number): string {
  const rounded = Math.round(Number(amount) || 0);
  return `₹${Math.abs(rounded).toLocaleString("en-IN")}`;
}

export function formatNumberIN(num: number): string {
  return (Number(num) || 0).toLocaleString("en-IN");
}

export function formatDisplayDate(dateKey: string): string {
  return parseDateKey(dateKey).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatShortDate(dateKey: string): string {
  return parseDateKey(dateKey).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "2-digit",
    month: "short",
  });
}

export function monthLabel(year: number, monthIndex: number): string {
  return new Date(year, monthIndex, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

export function shortMonthLabel(year: number, monthIndex: number): string {
  return `${MONTHS_SHORT[monthIndex]} '${String(year).slice(-2)}`;
}

export function emptyMeals(): Record<MealKey, number> {
  return { breakfast: 0, lunch: 0, hitea: 0, dinner: 0 };
}

/** Defensive day reader: tolerates imported/legacy rows with missing fields. */
export function normalizeLog(raw: unknown): DayLog | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Partial<DayLog> & { meals?: Record<string, unknown> };
  const meals = emptyMeals();
  for (const m of MEALS) {
    const value = Number(row.meals?.[m.key]);
    meals[m.key] = Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  }
  return {
    status: row.status === "vacation" ? "vacation" : "active",
    meals,
    note: typeof row.note === "string" ? row.note : "",
  };
}

export function dayType(log: DayLog | undefined | null): DayType {
  if (!log) return "unlogged";
  if (log.status === "vacation") return "vacation";
  const served = MEALS.filter((m) => (log.meals[m.key] || 0) > 0).length;
  if (served === 0) return "vacation";
  if (served === MEALS.length) return "full";
  return "partial";
}

export function dailyBudget(settings: Settings): number {
  const r = settings.rates;
  return (Number(r.breakfast) || 0) + (Number(r.lunch) || 0) + (Number(r.hitea) || 0) + (Number(r.dinner) || 0);
}

export function dayAmount(log: DayLog | undefined | null, settings: Settings): number {
  if (!log || log.status === "vacation") return 0;
  const r = settings.rates;
  return MEALS.reduce((sum, m) => sum + (log.meals[m.key] || 0) * (Number(r[m.key]) || 0), 0);
}

export function dayPlates(log: DayLog | undefined | null): number {
  if (!log || log.status === "vacation") return 0;
  return MEALS.reduce((sum, m) => sum + (log.meals[m.key] || 0), 0);
}

export function monthStats(data: AppData, year: number, monthIndex: number): MonthStats {
  const total = daysInMonth(year, monthIndex);
  const mealTotals = emptyMeals();
  let activeDays = 0;
  let vacationDays = 0;
  let unloggedDays = 0;
  let partialDays = 0;
  let skippedSessions = 0;
  let subtotal = 0;

  for (let d = 1; d <= total; d++) {
    const log = data.logs[toDateKey(year, monthIndex, d)];
    const type = dayType(log);
    if (type === "unlogged") {
      unloggedDays++;
      continue;
    }
    if (type === "vacation") {
      vacationDays++;
      continue;
    }
    activeDays++;
    if (type === "partial") partialDays++;
    for (const m of MEALS) {
      const qty = log!.meals[m.key] || 0;
      mealTotals[m.key] += qty;
      if (qty === 0) skippedSessions++;
    }
    subtotal += dayAmount(log, data.settings);
  }

  const gstPercent = Number(data.settings.gstPercent) || 0;
  const gstAmount = subtotal * (gstPercent / 100);
  return {
    daysInMonth: total,
    activeDays,
    vacationDays,
    unloggedDays,
    partialDays,
    skippedSessions,
    mealTotals,
    totalPlates: MEALS.reduce((sum, m) => sum + mealTotals[m.key], 0),
    subtotal,
    gstPercent,
    gstAmount,
    grandTotal: subtotal + gstAmount,
  };
}

function monthPrefix(year: number, monthIndex: number): string {
  return `${year}-${pad2(monthIndex + 1)}-`;
}

export function monthExpenses(data: AppData, year: number, monthIndex: number): Expense[] {
  const prefix = monthPrefix(year, monthIndex);
  return data.expenses.filter((e) => e.date?.startsWith(prefix)).sort((a, b) => b.date.localeCompare(a.date));
}

export function dayExpenses(data: AppData, dateKey: string): Expense[] {
  return data.expenses.filter((e) => e.date === dateKey);
}

export function sumAmounts(items: Expense[]): number {
  return items.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
}

export function categoryTotals(items: Expense[]): Array<[string, number]> {
  const totals = new Map<string, number>();
  for (const e of items) totals.set(e.category, (totals.get(e.category) || 0) + (Number(e.amount) || 0));
  return [...totals.entries()].sort((a, b) => b[1] - a[1]);
}

export const CATEGORY_COLORS: Record<string, string> = {
  "Groceries & Provisions": "bg-[#6366f1]",
  "Vegetables & Fruits": "bg-[#10b981]",
  "Milk & Dairy": "bg-[#0ea5e9]",
  "Meat / Eggs / Paneer": "bg-[#f59e0b]",
  "LPG / Gas & Fuel": "bg-[#f43f5e]",
  "Staff Salaries & Wages": "bg-[#a855f7]",
  "Rent, Water & Electricity": "bg-[#64748b]",
  "Transport & Misc": "bg-[#14b8a6]",
};

/** Soft tint per category, used for row and card backgrounds. */
export const CATEGORY_TINTS: Record<string, string> = {
  "Groceries & Provisions": "bg-[#eef0ff]",
  "Vegetables & Fruits": "bg-[#e6f9f0]",
  "Milk & Dairy": "bg-[#e6f4fd]",
  "Meat / Eggs / Paneer": "bg-[#fff5e2]",
  "LPG / Gas & Fuel": "bg-[#ffecef]",
  "Staff Salaries & Wages": "bg-[#f6ecff]",
  "Rent, Water & Electricity": "bg-[#eef1f6]",
  "Transport & Misc": "bg-[#e3f8f6]",
};

/** Neutralise spreadsheet formula injection and quote fields safely. */
export function csvCell(value: string | number): string {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCSV(rows: Array<Array<string | number>>): string {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

export function downloadFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8;` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function safeFileName(name: string): string {
  return name.replace(/[^\w]+/g, "_").replace(/^_+|_+$/g, "");
}

export interface SheetPdfOptions {
  clientName: string;
  campusName: string;
  year: number;
  month: number;
  withAmounts: boolean;
}

/** Stable, descriptive name so several campuses' files never overwrite each other. */
export function serviceSheetFileName(options: SheetPdfOptions): string {
  const campus = safeFileName(options.campusName || options.clientName) || "Campus";
  const period = safeFileName(monthLabel(options.year, options.month));
  return `Service_Sheet_${campus}_${period}_${options.withAmounts ? "with" : "without"}_amounts.pdf`;
}

export function normaliseSettings(raw: unknown): Settings {
  const source = (raw && typeof raw === "object" ? raw : {}) as Partial<Settings> & {
    rates?: Record<string, unknown>;
  };
  const rates = emptyMeals();
  for (const m of MEALS) {
    const value = Number(source.rates?.[m.key]);
    rates[m.key] = Number.isFinite(value) && value >= 0 ? value : DEFAULT_SETTINGS.rates[m.key];
  }
  const students = Number(source.defaultStudents);
  const gst = Number(source.gstPercent);
  return {
    clientName:
      typeof source.clientName === "string" && source.clientName.trim()
        ? source.clientName.trim()
        : DEFAULT_SETTINGS.clientName,
    // Registers saved before campus names existed get the default, so the
    // service sheet always has a campus line to print.
    campusName:
      typeof source.campusName === "string" && source.campusName.trim()
        ? source.campusName.trim()
        : DEFAULT_SETTINGS.campusName,
    defaultStudents: Number.isFinite(students) && students > 0 ? Math.round(students) : DEFAULT_SETTINGS.defaultStudents,
    rates,
    gstPercent: Number.isFinite(gst) && gst >= 0 ? gst : DEFAULT_SETTINGS.gstPercent,
  };
}

export function normalizeExpense(raw: unknown): Expense | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Partial<Expense>;
  const amount = Number(row.amount);
  if (typeof row.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return null;
  if (typeof row.item !== "string" || !row.item.trim()) return null;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return {
    id: typeof row.id === "string" && row.id ? row.id : `exp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    date: row.date,
    category: typeof row.category === "string" && row.category ? row.category : "Transport & Misc",
    item: row.item.trim(),
    amount,
    paymentMode: typeof row.paymentMode === "string" && row.paymentMode ? row.paymentMode : "Cash",
  };
}

export function sampleData(year: number, monthIndex: number): AppData {
  const def = DEFAULT_SETTINGS.defaultStudents;
  const key = (day: number) => toDateKey(year, monthIndex, day);
  const logs: Record<string, DayLog> = {
    [key(1)]: { status: "active", meals: { breakfast: def, lunch: def, hitea: def, dinner: def }, note: "" },
    [key(2)]: { status: "active", meals: { breakfast: def, lunch: def, hitea: def, dinner: def }, note: "" },
    [key(3)]: {
      status: "active",
      meals: { breakfast: def, lunch: 0, hitea: def, dinner: def },
      note: "Field trip — lunch not served",
    },
    [key(5)]: { status: "vacation", meals: emptyMeals(), note: "Local holiday" },
  };
  const expenses: Expense[] = [
    {
      id: "exp_s1",
      date: key(1),
      category: "Groceries & Provisions",
      item: "Rice (100kg), dal & cooking oil",
      amount: 11800,
      paymentMode: "UPI",
    },
    {
      id: "exp_s2",
      date: key(1),
      category: "Vegetables & Fruits",
      item: "Daily vegetables & greens",
      amount: 2650,
      paymentMode: "Cash",
    },
    {
      id: "exp_s3",
      date: key(2),
      category: "Milk & Dairy",
      item: "Milk (45L) & curd",
      amount: 2800,
      paymentMode: "UPI",
    },
    {
      id: "exp_s4",
      date: key(2),
      category: "LPG / Gas & Fuel",
      item: "2 commercial LPG cylinders",
      amount: 3650,
      paymentMode: "UPI",
    },
    {
      id: "exp_s5",
      date: key(3),
      category: "Meat / Eggs / Paneer",
      item: "Eggs (300) & paneer (8kg)",
      amount: 4400,
      paymentMode: "UPI",
    },
  ];
  return {
    settings: structuredClone(DEFAULT_SETTINGS),
    reminders: structuredClone(DEFAULT_REMINDERS),
    logs,
    expenses,
  };
}

/** Short unique id for expense rows, queued sync ops and this install. */
export function randomId(prefix = "id"): string {
  const random = globalThis.crypto?.randomUUID?.();
  if (random) return `${prefix}_${random.replace(/-/g, "").slice(0, 16)}`;
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
