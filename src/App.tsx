import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  DEFAULT_SETTINGS,
  MEALS,
  type AppData,
  type DayLog,
  type Expense,
  type Campus,
  type MealKey,
  type Page,
} from "./lib/types";
import {
  dailyBudget,
  dayType,
  daysInMonth,
  dayPlates,
  downloadFile,
  formatDisplayDate,
  formatINR,
  formatNumberIN,
  monthExpenses,
  monthLabel,
  monthStats,
  parseDateKey,
  safeFileName,
  sampleData,
  shortMonthLabel,
  toCSV,
  toDateKey,
  randomId,
} from "./lib/mess";
import {
  addCampus,
  archiveCampus,
  emptyData,
  loadCampuses,
  loadData,
  parseImport,
  renameCampus,
  saveCampusData,
  setActiveCampus as persistActiveCampus,
} from "./lib/storage";
import { DEFAULT_REMINDERS } from "./lib/types";
import { refreshPushIfNeeded } from "./lib/push";
import { downloadServiceSheetPdf } from "./lib/service-sheet-pdf";
import { swContainer } from "./lib/sw";
import { SyncEngine, type SyncStatus } from "./lib/sync";
import type { SyncOp } from "./lib/sync-protocol";
import { Modal, Segmented, Toast, type ToastMessage } from "./components/ui";
import {
  IconBilling,
  IconCalendar,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconExpenses,
  IconMeals,
  IconOverview,
  IconPlus,
  IconSettings,
  IconTrash,
  IconUpload,
} from "./components/icons";
import Overview from "./components/Overview";
import Meals from "./components/Meals";
import Expenses from "./components/Expenses";
import Billing from "./components/Billing";
import { BillSheet, PnlSheet, ServiceSheet } from "./components/print";
import { InstallBanner, UpdateBanner } from "./components/Install";
import SyncBanner from "./components/SyncBanner";
import RemindersCard from "./components/RemindersCard";
import { CampusTabs, ManageCampuses } from "./components/Campuses";

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const NAV: Array<{ page: Page; label: string; icon: typeof IconOverview }> = [
  { page: "overview", label: "Overview", icon: IconOverview },
  { page: "meals", label: "Meals", icon: IconMeals },
  { page: "expenses", label: "Expenses", icon: IconExpenses },
  { page: "billing", label: "Billing", icon: IconBilling },
];

const todayDate = new Date();
const TODAY_KEY = toDateKey(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate());

export default function App() {
  const [initial] = useState(() => loadData());
  const [data, setData] = useState<AppData>(initial.data);
  // Only the meal register is per campus. Rates, students, GST and the expense
  // ledger stay shared, so the campus switches which register is loaded — it
  // never filters one combined document.
  const [campuses, setCampuses] = useState<Campus[]>(initial.campuses);
  const [activeCampus, setActiveCampusState] = useState(initial.activeCampus);
  const activeCampusRef = useRef(initial.activeCampus);
  const [manageCampusesOpen, setManageCampusesOpen] = useState(false);
  const [campusBusy, setCampusBusy] = useState(false);
  const campusesRef = useRef(initial.campuses);
  // The register is shared through the worker. localState is kept in a ref so
  // two edits in the same tick build on each other instead of racing.
  const dataRef = useRef<AppData>(initial.data);
  const [syncEngine] = useState(() => new SyncEngine());
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({ state: "connecting", pending: 0, lastSync: null });
  // A manifest shortcut opens /?page=meals; only known pages are accepted so a
  // hand-edited URL cannot put the app into an unknown state.
  const [page, setPage] = useState<Page>(() => {
    const requested = new URLSearchParams(window.location.search).get("page");
    return NAV.some((item) => item.page === requested) ? (requested as Page) : "overview";
  });
  const [year, setYear] = useState(todayDate.getFullYear());
  const [month, setMonth] = useState(todayDate.getMonth());
  const [selectedDate, setSelectedDate] = useState(TODAY_KEY);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [recovered, setRecovered] = useState<string | null>(initial.recoveryBackup);

  const [monthPickerOpen, setMonthPickerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [vacationOpen, setVacationOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [confirmSampleOpen, setConfirmSampleOpen] = useState(false);
  /**
   * A pending destructive edit waiting for confirmation. Past days and day
   * clearing both go through here, because one mistaken tap on a day that is
   * already logged is visible to every phone and cannot be undone by others.
   */
  const [guard, setGuard] = useState<
    | {
        title: string;
        body: string;
        confirmLabel: string;
        danger: boolean;
        run: () => void;
      }
    | null
  >(null);
  /** Past days the operator has explicitly opened for editing this session. */
  const pastEditOk = useRef<Set<string>>(new Set());
  const [printMode, setPrintMode] = useState<"bill" | "pnl" | null>(null);
  const [pdfMode, setPdfMode] = useState<"with" | "without" | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);

  const importInput = useRef<HTMLInputElement>(null);
  const [pendingImport, setPendingImport] = useState<{ data: AppData; partial: boolean; name: string } | null>(null);

  const activeCampusName =
    campuses.find((campus) => campus.id === activeCampus)?.name ?? data.settings.campusName;
  // With one campus the books are that campus's own, so costs and surplus are
  // shown as usual. With several, costs are shared and only the combined
  // ledger can claim a surplus.
  const openCampuses = campuses.filter((campus) => !campus.archived).length;
  const stats = useMemo(() => monthStats(data, year, month), [data, year, month]);
  const budget = dailyBudget(data.settings);
  const monthKeyPrefix = `${year}-${String(month + 1).padStart(2, "0")}-`;

  /* ---------------- persistence ---------------- */
  const applyLocal = useCallback((next: AppData) => {
    dataRef.current = next;
    setData(next);
    setSaveFailed(!saveCampusData(activeCampusRef.current, next));
  }, []);

  /**
   * One edit, one op. Building the op from the current register (not a stale
   * closure) is what keeps two quick taps from overwriting each other.
   */
  const commit = useCallback(
    (update: (current: AppData) => { data: AppData; op: SyncOp | SyncOp[] }) => {
      const { data: next, op } = update(dataRef.current);
      applyLocal(next);
      const ops = Array.isArray(op) ? op : [op];
      for (const item of ops) syncEngine.enqueue(item);
    },
    [applyLocal, syncEngine],
  );

  /* ---------------- reminder health ---------------- */
  // Keeps this phone's push subscription usable. Silently repairs one that was
  // created with an older server key, which otherwise fails invisibly.
  useEffect(() => {
    const inTest = Boolean(
      (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.VITEST,
    );
    if (inTest || !data.reminders.enabled) return;
    void refreshPushIfNeeded();
  }, [data.reminders.enabled]);

  /* ---------------- notification taps ---------------- */
  // A tapped reminder focuses the app and asks it to open the right page; the
  // window may already be showing another tab, so this is a message, not a URL.
  useEffect(() => {
    const container = swContainer();
    if (!container) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== "notification-click") return;
      const target = new URL(String(event.data.url ?? "/"), window.location.href);
      const requested = target.searchParams.get("page");
      if (requested && NAV.some((item) => item.page === requested)) {
        setPage(requested as Page);
        window.scrollTo(0, 0);
      }
    };
    container.addEventListener("message", onMessage);
    return () => container.removeEventListener("message", onMessage);
  }, []);

  /* ---------------- campuses ---------------- */
  /**
   * Mirrors the server's campus list into this device.
   *
   * The list is authoritative on the server, but the registers are local, so a
   * campus seen for the first time here gets an empty register with the shared
   * rate card. Ids are permanent: a rename can never move anyone's days.
   */
  const mirrorCampuses = useCallback(
    (list: Campus[]) => {
      const known = new Map(loadCampuses().campuses.map((campus) => [campus.id, campus]));
      for (const campus of list) {
        const local = known.get(campus.id);
        if (!local) addCampus(campus.name, campus.id);
        else if (local.name !== campus.name) renameCampus(campus.id, campus.name);
        if (local && local.archived !== campus.archived) archiveCampus(campus.id, campus.archived);
      }
      const next = loadCampuses();
      setCampuses(next.campuses);
      // An archived campus cannot stay open, so adopt whatever the storage
      // layer picked and load that register instead of leaving a stale one up.
      if (next.active !== activeCampusRef.current) {
        activeCampusRef.current = next.active;
        setActiveCampusState(next.active);
        const loaded = loadData();
        dataRef.current = loaded.data;
        setData(loaded.data);
        setRecovered(loaded.recoveryBackup);
        syncEngine.switchCampus(next.active);
      }
    },
    [syncEngine],
  );

  /** Switches which register is on screen, loaded and syncing. */
  const chooseCampus = useCallback(
    (id: string) => {
      if (id === activeCampusRef.current) return;
      const target = loadCampuses().campuses.find((campus) => campus.id === id);
      if (!target || target.archived) return;
      // Persist first: loadData reads the active id from storage.
      persistActiveCampus(id);
      activeCampusRef.current = id;
      setActiveCampusState(id);
      const loaded = loadData();
      dataRef.current = loaded.data;
      setData(loaded.data);
      setRecovered(loaded.recoveryBackup);
      syncEngine.switchCampus(id);
      setManageCampusesOpen(false);
    },
    [syncEngine],
  );

  async function refreshCampuses(): Promise<void> {
    try {
      const response = await fetch("/api/sync/campuses", { headers: { Accept: "application/json" } });
      if (!response.ok) return;
      const payload = (await response.json()) as { campuses?: Campus[] };
      if (payload.campuses) mirrorCampuses(payload.campuses);
    } catch {
      /* offline: the local list stays */
    }
  }

  async function campusAction(body: Record<string, unknown>): Promise<Campus[] | null> {
    setCampusBusy(true);
    try {
      const response = await fetch("/api/sync/campuses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json()) as { campuses?: Campus[]; error?: string };
      if (!response.ok || !payload.campuses) {
        notify(payload.error ?? "Could not save that campus change.");
        return null;
      }
      mirrorCampuses(payload.campuses);
      return payload.campuses;
    } catch {
      notify("Changing campuses needs a connection.");
      return null;
    } finally {
      setCampusBusy(false);
    }
  }

  async function createCampus(name: string): Promise<void> {
    const before = new Set(loadCampuses().campuses.map((campus) => campus.id));
    const list = await campusAction({ action: "create", name });
    if (!list) return;
    const created = list.find((campus) => !before.has(campus.id));
    if (created) {
      chooseCampus(created.id);
      notify(`${created.name} added — its register starts empty`);
    }
  }

  async function renameCampusTo(id: string, name: string): Promise<void> {
    if (!name.trim()) return;
    const list = await campusAction({ action: "rename", id, name });
    if (list) notify("Campus renamed");
  }

  async function setCampusArchived(id: string, archived: boolean): Promise<void> {
    const list = await campusAction({ action: archived ? "archive" : "restore", id });
    if (list) notify(archived ? "Campus archived — its days are kept" : "Campus restored");
  }

  useEffect(() => {
    campusesRef.current = campuses;
  }, [campuses]);

  /* ---------------- live sync ---------------- */
  useEffect(() => {
    // Tests render this screen without a server; starting a socket there only
    // leaves retry timers behind. The merge logic itself is unit-tested.
    const inTest = Boolean(
      (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.VITEST,
    );
    if (inTest) {
      setSyncStatus({ state: "live", pending: 0, lastSync: null });
      return;
    }
    syncEngine.start({
      getLocal: () => dataRef.current,
      onRemote: (apply, remote) => {
        const applied = apply(dataRef.current);
        // Settings are shared, so a remote payload carries the default campus
        // name. Re-stamp this register's own name or the header and bill would
        // briefly show another branch.
        const mine = campusesRef.current.find((campus) => campus.id === activeCampusRef.current);
        const next = mine ? { ...applied, settings: { ...applied.settings, campusName: mine.name } } : applied;
        applyLocal(next);
        // Only the device that finds an empty shared register opens the
        // welcome dialog; a second phone should just show the data.
        if (remote && Object.keys(remote.logs).length === 0 && remote.expenses.length === 0) {
          const localHasData = Object.keys(next.logs).length > 0 || next.expenses.length > 0;
          if (!localHasData) setFirstRunOpen(true);
        }
      },
      onStatus: setSyncStatus,
      onCampuses: mirrorCampuses,
    }, activeCampusRef.current);
    // A campus added on another phone before this one opened is not in the
    // socket's snapshot, so ask for the list once on start.
    void refreshCampuses();
    return () => syncEngine.stop();
  }, [applyLocal, syncEngine, mirrorCampuses]);

  const notify = useCallback((text: string, options?: Omit<ToastMessage, "id" | "text">) => {
    setToast({ id: Date.now(), text, ...options });
  }, []);

  /* ---------------- print ---------------- */
  useEffect(() => {
    if (!printMode) return;
    const frame = window.requestAnimationFrame(() => {
      window.print();
      setPrintMode(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [printMode]);

  /* ---------------- service sheet PDF ---------------- */
  // The PDF is rendered from the same component as the print sheet: put it
  // off-screen, let the browser lay it out, capture it, then remove it. Doing
  // it this way is why the download cannot drift from the printed design.
  useEffect(() => {
    if (!pdfMode) return;
    const withAmounts = pdfMode === "with";
    let cancelled = false;
    const frame = window.requestAnimationFrame(() => {
      const node = document.getElementById("service-sheet-pdf");
      if (!node) {
        setPdfMode(null);
        return;
      }
      void (async () => {
        try {
          const filename = await downloadServiceSheetPdf(node, {
            clientName: dataRef.current.settings.clientName,
            campusName: dataRef.current.settings.campusName,
            year,
            month,
            withAmounts,
          });
          if (!cancelled) notify(`${filename} saved to this device.`);
        } catch (error) {
          console.error("service sheet pdf", error);
          if (!cancelled) {
            notify("Could not build the PDF on this device. Use Print bill instead.", { tone: "error" });
          }
        } finally {
          if (!cancelled) setPdfMode(null);
        }
      })();
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [pdfMode, year, month, notify]);

  /* ---------------- day editing ---------------- */
  const applyDay = useCallback(
    (dateKey: string, log: DayLog | null) => {
      const previous = dataRef.current.logs[dateKey] ?? null;
      const stamped = log ? { ...log, updatedAt: Date.now() } : null;
      commit((current) => {
        const logs = { ...current.logs };
        if (stamped) logs[dateKey] = stamped;
        else delete logs[dateKey];
        return { data: { ...current, logs }, op: { t: "day", date: dateKey, log: stamped } };
      });
      notify(log ? (log.status === "vacation" ? "Day marked as vacation" : "Day updated") : "Day cleared", {
        action: {
          label: "Undo",
          run: () => {
            const restored = previous ? { ...previous, updatedAt: Date.now() } : null;
            commit((current) => {
              const logs = { ...current.logs };
              if (restored) logs[dateKey] = restored;
              else delete logs[dateKey];
              return { data: { ...current, logs }, op: { t: "day", date: dateKey, log: restored } };
            });
          },
        },
      });
    },
    [commit, notify],
  );

  /**
   * Wraps a day write with a confirmation when it would erase or rewrite
   * something already logged. Typing a plate count is not guarded (that would
   * interrupt every keystroke); the destructive whole-day actions are.
   */
  const setDay = useCallback(
    (dateKey: string, log: DayLog | null) => {
      const previous = dataRef.current.logs[dateKey] ?? null;
      const isPast = dateKey < TODAY_KEY;
      if (!previous) {
        applyDay(dateKey, log);
        return;
      }
      const clearing = log === null;
      const replacingPast = !clearing && isPast;
      if (!clearing && !replacingPast) {
        applyDay(dateKey, log);
        return;
      }
      const plates = dayPlates(previous);
      setGuard({
        title: clearing ? "Clear this day's meals?" : "Replace this logged day?",
        body: clearing
          ? `${formatDisplayDate(dateKey)} has ${formatNumberIN(plates)} plates logged. Clearing it removes them from every device, and the bill changes immediately.`
          : `${formatDisplayDate(dateKey)} is already logged with ${formatNumberIN(plates)} plates. This replaces the whole day, not just the meals you changed.`,
        confirmLabel: clearing ? "Clear the day" : "Replace it",
        danger: true,
        run: () => {
          setGuard(null);
          applyDay(dateKey, log);
        },
      });
    },
    [applyDay],
  );

  const setMeal = useCallback(
    (dateKey: string, meal: MealKey, count: number) => {
      const clamped = Math.max(0, Math.round(Number(count) || 0));
      commit((current) => {
        const existing = current.logs[dateKey];
        const meals = { ...(existing?.meals ?? { breakfast: 0, lunch: 0, hitea: 0, dinner: 0 }), [meal]: clamped };
        const hasAny = MEALS.some((m) => (meals[m.key] || 0) > 0);
        const next: DayLog = {
          status: hasAny ? "active" : existing?.status === "vacation" ? "vacation" : "active",
          meals,
          note: existing?.note ?? "",
          updatedAt: Date.now(),
        };
        return {
          data: { ...current, logs: { ...current.logs, [dateKey]: next } },
          op: { t: "day", date: dateKey, log: next },
        };
      });
    },
    [commit],
  );

  const setNote = useCallback(
    (dateKey: string, note: string) => {
      commit((current) => {
        const existing = current.logs[dateKey];
        const next: DayLog = existing
          ? { ...existing, note, updatedAt: Date.now() }
          : { status: "active", meals: { breakfast: 0, lunch: 0, hitea: 0, dinner: 0 }, note, updatedAt: Date.now() };
        return {
          data: { ...current, logs: { ...current.logs, [dateKey]: next } },
          op: { t: "day", date: dateKey, log: next },
        };
      });
    },
    [commit],
  );

  const bookExpense = useCallback(
    (expense: Omit<Expense, "id">) => {
      const entry: Expense = { ...expense, id: randomId("exp") };
      commit((current) => ({
        data: { ...current, expenses: [...current.expenses, entry] },
        op: { t: "expense-add", expense: entry },
      }));
      const date = parseDateKey(expense.date);
      setYear(date.getFullYear());
      setMonth(date.getMonth());
      setSelectedDate(expense.date);
      notify(`${formatINR(expense.amount)} booked · ${expense.item}`);
    },
    [commit, notify],
  );

  /**
   * Expenses are one shared ledger for every campus — a sack of rice is cooked
   * for all of them — so the same purchase must not be entered twice. An
   * identical date, item and amount asks first; two real deliveries of the same
   * size on the same day can still be booked after confirming.
   */
  const addExpense = useCallback(
    (expense: Omit<Expense, "id">) => {
      const needle = expense.item.trim().toLowerCase();
      const duplicate = dataRef.current.expenses.find(
        (existing) =>
          existing.date === expense.date &&
          existing.amount === expense.amount &&
          existing.item.trim().toLowerCase() === needle,
      );
      if (duplicate) {
        setGuard({
          title: "This looks like it is already booked",
          body: `${formatDisplayDate(expense.date)} already has ${expense.item.trim()} for ${formatINR(expense.amount)}. The expense ledger is shared by all campuses, so booking it again would double the kitchen cost.`,
          confirmLabel: "Book it anyway",
          danger: true,
          run: () => {
            setGuard(null);
            bookExpense(expense);
          },
        });
        return;
      }
      bookExpense(expense);
    },
    [bookExpense],
  );

  const deleteExpense = useCallback(
    (id: string) => {
      const removed = dataRef.current.expenses.find((expense) => expense.id === id);
      if (!removed) return;
      commit((current) => ({
        data: { ...current, expenses: current.expenses.filter((expense) => expense.id !== id) },
        op: { t: "expense-del", id },
      }));
      notify("Expense deleted", {
        action: {
          label: "Undo",
          run: () =>
            commit((current) => ({
              data: { ...current, expenses: [...current.expenses, removed] },
              op: { t: "expense-add", expense: removed },
            })),
        },
      });
    },
    [commit, notify],
  );

  /* ---------------- navigation ---------------- */
  const goToDate = useCallback((dateKey: string) => {
    const parsed = parseDateKey(dateKey);
    setYear(parsed.getFullYear());
    setMonth(parsed.getMonth());
    setSelectedDate(dateKey);
  }, []);

  const navigate = useCallback((next: Page) => {
    setPage(next);
    // The document scrolls, not <main> — reset it before the next page paints
    // so a tab/card tap always opens the destination at the top.
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, []);

  // Belt and braces: if a layout change moves the document after paint, put it
  // back at the top for the page that just opened.
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [page]);

  /**
   * Opening a past day that already has entries asks first. Editing it changes
   * a closed day's bill for every device, which is easy to do by accident when
   * tapping around the calendar.
   */
  const openDayEditor = useCallback(
    (dateKey: string) => {
      const enter = () => {
        goToDate(dateKey);
        navigate("meals");
      };
      const log = dataRef.current.logs[dateKey];
      const isPast = dateKey < TODAY_KEY;
      if (log && isPast && !pastEditOk.current.has(dateKey)) {
        const plates = dayPlates(log);
        setGuard({
          title: `Edit ${formatDisplayDate(dateKey)}?`,
          body:
            log.status === "vacation"
              ? "This day is marked as a vacation. Changes here are shared with every device."
              : `This day is already logged with ${formatNumberIN(plates)} plates. Changes here update the shared register and the month's bill.`,
          confirmLabel: "Open for editing",
          danger: false,
          run: () => {
            pastEditOk.current.add(dateKey);
            setGuard(null);
            enter();
          },
        });
        return;
      }
      enter();
    },
    [goToDate, navigate],
  );

  function shiftMonth(delta: number) {
    const next = new Date(year, month + delta, 1);
    setYear(next.getFullYear());
    setMonth(next.getMonth());
    // Keep the day the operator was looking at (clamped to the shorter month)
    // so stepping through months stays on the same date.
    const day = Math.min(parseDateKey(selectedDate).getDate(), daysInMonth(next.getFullYear(), next.getMonth()));
    setSelectedDate(toDateKey(next.getFullYear(), next.getMonth(), day));
  }

  /* ---------------- exports ---------------- */
  function exportMealsCsv() {
    const rows: Array<Array<string | number>> = [
      ["Date", "Status", "Breakfast", "Lunch", "Hi-Tea", "Dinner", "Notes", "Amount (INR)"],
    ];
    for (let day = 1; day <= stats.daysInMonth; day++) {
      const key = toDateKey(year, month, day);
      const log = data.logs[key];
      if (!log) continue;
      rows.push([
        key,
        dayType(log),
        log.status === "vacation" ? 0 : log.meals.breakfast || 0,
        log.status === "vacation" ? 0 : log.meals.lunch || 0,
        log.status === "vacation" ? 0 : log.meals.hitea || 0,
        log.status === "vacation" ? 0 : log.meals.dinner || 0,
        log.note || "",
        Math.round(dayAmountSafe(log, data)),
      ]);
    }
    downloadFile(`mess_meals_${safeFileName(monthLabel(year, month))}.csv`, toCSV(rows), "text/csv");
    notify("Meal register exported");
  }

  function exportExpensesCsv() {
    const rows: Array<Array<string | number>> = [
      ["Date", "Category", "Item", "Payment mode", "Amount (INR)"],
    ];
    for (const expense of monthExpenses(data, year, month)) {
      rows.push([expense.date, expense.category, expense.item, expense.paymentMode, expense.amount]);
    }
    downloadFile(`mess_expenses_${safeFileName(monthLabel(year, month))}.csv`, toCSV(rows), "text/csv");
    notify("Expense ledger exported");
  }

  function exportBackup() {
    const payload = JSON.stringify(
      { app: "mess-tracker", version: 2, exportedAt: new Date().toISOString(), ...data },
      null,
      2,
    );
    downloadFile(`mess_backup_${new Date().toISOString().slice(0, 10)}.json`, payload, "application/json");
    notify("Backup downloaded");
  }

  async function handleImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return notify("That file is larger than 5 MB", { tone: "error" });
    try {
      const text = await file.text();
      const result = parseImport(text);
      setPendingImport({ ...result, name: file.name });
      setImportOpen(true);
    } catch {
      notify("That file is not a valid backup", { tone: "error" });
    }
  }

  /** Whole-register changes are one op, so other devices switch in one step. */
  const replaceRegister = useCallback(
    (next: AppData, options: { keepSettings?: boolean } = {}) => {
      const current = dataRef.current;
      const payload = {
        settings: options.keepSettings ? current.settings : next.settings,
        // Reminders belong to the device owner, not to a backup file, so a
        // restore or a sample month never silently switches them off/on.
        reminders: next.reminders ?? current.reminders,
        logs: next.logs,
        expenses: next.expenses,
      };
      commit((current) => ({
        data: { ...current, ...payload },
        op: { t: "replace", data: payload },
      }));
    },
    [commit],
  );

  function applyImport() {
    if (!pendingImport) return;
    replaceRegister(pendingImport.data);
    setImportOpen(false);
    setPendingImport(null);
    notify(pendingImport.partial ? "Imported — some rows were skipped" : "Backup restored");
  }

  /**
   * The sample month is a whole-register replacement and it is shared, so on a
   * register that already holds days it would erase every device's entries.
   * Ask first in that case; an empty register loads immediately.
   */
  function loadSample() {
    const current = dataRef.current;
    const hasEntries = Object.keys(current.logs).length > 0 || current.expenses.length > 0;
    if (hasEntries) {
      setConfirmSampleOpen(true);
      return;
    }
    applySample();
  }

  function applySample() {
    const sample = sampleData(todayDate.getFullYear(), todayDate.getMonth());
    replaceRegister(sample, { keepSettings: true });
    setYear(todayDate.getFullYear());
    setMonth(todayDate.getMonth());
    setSettingsOpen(false);
    setConfirmSampleOpen(false);
    notify("Sample month loaded");
  }

  function resetAll() {
    replaceRegister(emptyData());
    setConfirmResetOpen(false);
    setSettingsOpen(false);
    setYear(todayDate.getFullYear());
    setMonth(todayDate.getMonth());
    setSelectedDate(TODAY_KEY);
    notify("All data cleared on every device");
  }

  /* ---------------- first run ---------------- */
  // Only a device that finds the shared register empty asks how to start; a
  // phone joining an existing register goes straight to the calendar.
  const firstRun = Object.keys(data.logs).length === 0 && data.expenses.length === 0;
  const [firstRunOpen, setFirstRunOpen] = useState(() => firstRun && initial.isNew);

  function startWithSample() {
    const sample = sampleData(todayDate.getFullYear(), todayDate.getMonth());
    replaceRegister(sample);
    setFirstRunOpen(false);
    notify("Sample month loaded — edit or clear it any time");
  }

  function startEmpty() {
    setFirstRunOpen(false);
    notify("Ready when you are");
  }

  return (
    <div className="flex min-h-[100dvh] flex-col">
      {/* ---------- top bar ---------- */}
      <header className="top-safe no-print sticky top-0 z-30 border-b border-white/60 bg-white/85 backdrop-blur-md">
        <div className="flex items-center gap-2 px-3 py-2.5 sm:gap-3 sm:px-5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#5b52f0] to-[#7c3aed] text-white shadow-[0_2px_10px_rgba(79,70,229,0.4)]">
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.9">
                <path d="M6 3v8a3 3 0 0 0 6 0V3M9 11v10M15 3c2 1.5 3 3.5 3 6v14" strokeLinecap="round" />
              </svg>
            </span>
            <div className="min-w-0">
              <p className="truncate text-[15px] font-extrabold leading-tight">{data.settings.clientName}</p>
              <p className="tnum truncate text-[11px] font-medium leading-tight text-ink-faint">
                <span className="font-bold text-[var(--color-moss)]">{activeCampusName}</span> · ₹{budget}/student/day ·{" "}
                {formatNumberIN(data.settings.defaultStudents)} on roll
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <div className="flex items-center rounded-full bg-[var(--color-inset)] py-0.5 pl-1.5 pr-0.5">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                className="grid h-8 w-6 place-items-center rounded-full text-ink-soft transition hover:bg-white hover:text-[var(--color-moss)]"
                aria-label="Previous month"
              >
                <IconChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setMonthPickerOpen(true)}
                aria-label={`Change month, currently ${monthLabel(year, month)}`}
                className="flex h-8 items-center gap-1 rounded-full px-1.5 text-xs font-bold hover:text-[var(--color-moss)]"
              >
                <IconCalendar className="hidden h-3.5 w-3.5 text-[var(--color-moss)] sm:block" />
                <span className="tnum">{shortMonthLabel(year, month)}</span>
                <IconChevronRight className="hidden h-3 w-3 rotate-90 text-ink-faint sm:block" />
              </button>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                className="grid h-8 w-6 place-items-center rounded-full text-ink-soft transition hover:bg-white hover:text-[var(--color-moss)]"
                aria-label="Next month"
              >
                <IconChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="grid h-9 w-9 place-items-center rounded-full bg-[var(--color-inset)] text-ink-soft transition hover:bg-[var(--color-moss-soft)] hover:text-[var(--color-moss)]"
              aria-label="Settings and rates"
            >
              <IconSettings className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="md:hidden">
          <CampusTabs
            campuses={campuses}
            active={activeCampus}
            onSelect={chooseCampus}
            onManage={() => setManageCampusesOpen(true)}
          />
        </div>

        {saveFailed ? (
          <div className="bg-[var(--color-brick-soft)] px-4 py-1.5 text-center text-xs font-semibold text-[var(--color-brick)]">
            Changes are not being saved — browser storage is full or blocked. Download a backup now.
          </div>
        ) : null}
        {recovered ? (
          <div className="flex flex-wrap items-center justify-center gap-2 bg-[var(--color-brass-soft)] px-4 py-1.5 text-xs text-[#8a4a0b]">
            <span className="font-medium">Some saved entries could not be read and were skipped.</span>
            <button
              type="button"
              className="font-bold underline underline-offset-2"
              onClick={() => {
                downloadFile("mess_recovery_backup.json", recovered, "application/json");
                notify("Original data downloaded");
              }}
            >
              Download original
            </button>
            <button type="button" className="font-bold underline underline-offset-2" onClick={() => setRecovered(null)}>
              Dismiss
            </button>
          </div>
        ) : null}
      </header>

      <SyncBanner status={syncStatus} />
      <InstallBanner />
      <UpdateBanner />

      <div className="flex flex-1">
        {/* ---------- desktop rail ---------- */}
        <aside className="no-print sticky top-[61px] hidden h-[calc(100dvh-61px)] w-[14rem] shrink-0 flex-col px-3 py-4 md:flex">
          <CampusTabs
            campuses={campuses}
            active={activeCampus}
            onSelect={chooseCampus}
            onManage={() => setManageCampusesOpen(true)}
            variant="rail"
          />
          <nav aria-label="Main" className="space-y-1">
            {NAV.map((item) => {
              const Icon = item.icon;
              const active = page === item.page;
              return (
                <button
                  key={item.page}
                  type="button"
                  onClick={() => navigate(item.page)}
                  aria-current={active ? "page" : undefined}
                  className={`flex w-full items-center gap-3 rounded-full px-3.5 py-2.5 text-[13px] font-bold transition ${
                    active
                      ? "bg-[var(--color-moss-soft)] text-[#3f35c9] shadow-[inset_0_0_0_1px_rgba(199,193,255,0.7)]"
                      : "text-ink-soft hover:bg-white hover:text-ink"
                  }`}
                >
                  <span
                    className={`grid h-7 w-7 place-items-center rounded-full ${
                      active ? "bg-[var(--color-moss)] text-white" : "bg-[var(--color-inset)] text-ink-faint"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <span className="flex-1 text-left">{item.label}</span>
                  {item.page === "expenses" ? (
                    <span
                      className={`tnum rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        active ? "bg-white/70 text-[#4338ca]" : "bg-[var(--color-inset)] text-ink-faint"
                      }`}
                    >
                      {monthExpenses(data, year, month).length}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="mt-5 space-y-2">
            <button
              type="button"
              onClick={() => {
                goToDate(TODAY_KEY);
                navigate("meals");
              }}
              className="btn btn-primary w-full py-2.5"
            >
              <IconPlus /> Log today
            </button>
            <button
              type="button"
              onClick={() => setVacationOpen(true)}
              className="btn w-full bg-[var(--color-brick-soft)] py-2.5 text-[var(--color-brick)] hover:brightness-[0.97]"
            >
              <IconCalendar /> Vacation range
            </button>
          </div>

          <div className="mt-auto space-y-0.5 pt-4">
            <button type="button" onClick={() => importInput.current?.click()} className="btn btn-quiet w-full justify-start text-xs">
              <IconUpload className="h-3.5 w-3.5" /> Restore backup
            </button>
            <button type="button" onClick={exportBackup} className="btn btn-quiet w-full justify-start text-xs">
              <IconDownload className="h-3.5 w-3.5" /> Download backup
            </button>
            <button
              type="button"
              onClick={() => setConfirmResetOpen(true)}
              className="btn btn-quiet w-full justify-start text-xs hover:text-[var(--color-brick)]"
            >
              <IconTrash className="h-3.5 w-3.5" /> Clear all data
            </button>
          </div>
        </aside>

        {/* ---------- main ---------- */}
        <main id="main-scroll" className="min-w-0 flex-1">
          <div className="mx-auto w-full max-w-5xl px-3 pt-4 pb-[calc(var(--nav-h)+6rem)] sm:px-5 md:pb-12">
            <PageHead page={page} stats={stats} year={year} month={month} />

            <div className="mt-4">
              {page === "overview" ? (
                <Overview
                  data={data}
                  year={year}
                  month={month}
                  stats={stats}
                  onNavigate={navigate}
                  onSelectDate={openDayEditor}
                  onServeAll={() => {
                    if (!TODAY_KEY.startsWith(`${year}-${String(month + 1).padStart(2, "0")}-`)) goToDate(TODAY_KEY);
                    setDay(TODAY_KEY, {
                      status: "active",
                      meals: {
                        breakfast: data.settings.defaultStudents,
                        lunch: data.settings.defaultStudents,
                        hitea: data.settings.defaultStudents,
                        dinner: data.settings.defaultStudents,
                      },
                      note: data.logs[TODAY_KEY]?.note ?? "",
                    });
                  }}
                  onOpenVacation={() => setVacationOpen(true)}
                  todayKey={TODAY_KEY}
                  sharedFinance={openCampuses > 1}
                  campusName={activeCampusName}
                />
              ) : null}

              {page === "meals" ? (
                <Meals
                  data={data}
                  year={year}
                  month={month}
                  selectedDate={selectedDate}
                  onSelectDate={openDayEditor}
                  onSetDay={setDay}
                  onSetMeal={setMeal}
                  onSetNote={setNote}
                  onDeleteExpense={deleteExpense}
                  onAddExpenseForDate={() => {
                    goToDate(selectedDate);
                    navigate("expenses");
                  }}
                  onShiftMonth={shiftMonth}
                  todayKey={TODAY_KEY}
                />
              ) : null}

              {page === "expenses" ? (
                <Expenses
                  key={`${year}-${month}`}
                  data={data}
                  year={year}
                  month={month}
                  stats={stats}
                  initialDate={selectedDate.startsWith(monthKeyPrefix) ? selectedDate : toDateKey(year, month, 1)}
                  onAdd={addExpense}
                  onDelete={deleteExpense}
                  onPrint={() => setPrintMode("pnl")}
                  onExportCsv={exportExpensesCsv}
                  campusCount={openCampuses}
                />
              ) : null}

              {page === "billing" ? (
                <Billing
                  data={data}
                  year={year}
                  month={month}
                  stats={stats}
                  selectedDate={selectedDate}
                  onSelectDate={openDayEditor}
                  onPrintBill={() => setPrintMode("bill")}
                  onPrintPnl={() => setPrintMode("pnl")}
                  onDownloadPdf={(withAmounts) => setPdfMode(withAmounts ? "with" : "without")}
                  pdfBusy={pdfMode !== null}
                  onExportCsv={exportMealsCsv}
                  onExportExpensesCsv={exportExpensesCsv}
                  onExportBackup={exportBackup}
                />
              ) : null}
            </div>
          </div>
        </main>
      </div>

      {/* ---------- quick add (mobile FAB) ---------- */}
      <button
        type="button"
        onClick={() => setQuickOpen(true)}
        className="no-print fixed right-4 z-40 grid h-14 w-14 place-items-center rounded-full bg-gradient-to-br from-[#5b52f0] to-[#4338ca] text-white shadow-[0_8px_20px_-4px_rgba(79,70,229,0.55)] transition active:scale-90 md:hidden"
        style={{ bottom: "calc(var(--nav-h) + 0.75rem)" }}
        aria-label="Quick add"
      >
        <IconPlus className="h-6 w-6" />
      </button>

      <Modal
        open={quickOpen}
        onClose={() => setQuickOpen(false)}
        title="What do you want to add?"
        size="sm"
      >
        <div className="grid gap-2.5">
          {[
            {
              label: "Log today's meals",
              hint: "Open today's day sheet",
              tint: "bg-[var(--color-moss-soft)] text-[#3f35c9]",
              icon: <IconMeals className="h-4 w-4" />,
              run: () => {
                goToDate(TODAY_KEY);
                navigate("meals");
              },
            },
            {
              label: "Book an expense",
              hint: "Groceries, gas, salaries",
              tint: "bg-[var(--color-teal-soft)] text-[#0b5c58]",
              icon: <IconExpenses className="h-4 w-4" />,
              run: () => {
                goToDate(selectedDate);
                navigate("expenses");
              },
            },
            {
              label: "Mark vacation",
              hint: "One day or a whole range",
              tint: "bg-[var(--color-brick-soft)] text-[var(--color-brick)]",
              icon: <IconCalendar className="h-4 w-4" />,
              run: () => setVacationOpen(true),
            },
            {
              label: "Download backup",
              hint: "Save a copy of everything",
              tint: "bg-[var(--color-sky-soft)] text-[#0b4f78]",
              icon: <IconDownload className="h-4 w-4" />,
              run: () => exportBackup(),
            },
          ].map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={() => {
                setQuickOpen(false);
                action.run();
              }}
              className="flex items-center gap-3 rounded-md bg-[#f3f5fc] px-3.5 py-3 text-left transition hover:bg-[var(--color-inset)] active:scale-[0.99]"
            >
              <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${action.tint}`}>{action.icon}</span>
              <span className="min-w-0">
                <span className="block text-sm font-bold">{action.label}</span>
                <span className="block text-[11px] text-ink-faint">{action.hint}</span>
              </span>
            </button>
          ))}
        </div>
      </Modal>

      {/* ---------- mobile nav ---------- */}
      <nav
        aria-label="Main"
        className="bottom-nav no-print fixed inset-x-0 bottom-0 z-30 border-t border-[var(--color-rule)] bg-white/95 backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-4">
          {NAV.map((item) => {
            const Icon = item.icon;
            const active = page === item.page;
            return (
              <button
                key={item.page}
                type="button"
                onClick={() => navigate(item.page)}
                aria-current={active ? "page" : undefined}
                className={`flex h-full flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition ${
                  active ? "text-[#3f35c9]" : "text-ink-faint"
                }`}
              >
                <span
                  className={`grid h-7 w-11 place-items-center rounded-full transition ${
                    active ? "bg-[var(--color-moss-soft)] text-[var(--color-moss)]" : ""
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                {item.label}
              </button>
            );
          })}
        </div>
      </nav>

      <input
        ref={importInput}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={handleImportFile}
        aria-hidden
        tabIndex={-1}
      />

      {/* ---------------- month picker ---------------- */}
      <MonthPicker
        open={monthPickerOpen}
        year={year}
        month={month}
        onClose={() => setMonthPickerOpen(false)}
        onPick={(nextYear, nextMonth) => {
          setYear(nextYear);
          setMonth(nextMonth);
          setSelectedDate(toDateKey(nextYear, nextMonth, 1));
          setMonthPickerOpen(false);
        }}
      />

      {/* ---------------- vacation ---------------- */}
      <VacationDialog
        open={vacationOpen}
        defaultDate={selectedDate}
        onClose={() => setVacationOpen(false)}
        onApply={(from, to, reason) => {
          const start = parseDateKey(from);
          const end = parseDateKey(to);
          if (end < start) return "End date must be on or after the start date.";
          const days: string[] = [];
          const cursor = new Date(start);
          while (cursor <= end) {
            days.push(toDateKey(cursor.getFullYear(), cursor.getMonth(), cursor.getDate()));
            cursor.setDate(cursor.getDate() + 1);
          }
          const stamp = Date.now();
          const log: DayLog = { status: "vacation", meals: { breakfast: 0, lunch: 0, hitea: 0, dinner: 0 }, note: reason, updatedAt: stamp };
          // One op per day: a range marked on one phone merges with another
          // phone editing a single day at the same time.
          commit((current) => {
            const logs = { ...current.logs };
            for (const key of days) logs[key] = { ...log, updatedAt: stamp };
            return {
              data: { ...current, logs },
              op: days.map((key) => ({ t: "day" as const, date: key, log: { ...log, updatedAt: stamp } })),
            };
          });
          const count = days.length;
          setVacationOpen(false);
          notify(`${count} day${count === 1 ? "" : "s"} marked as vacation`);
          return null;
        }}
      />

      {/* ---------------- settings ---------------- */}
      <SettingsDialog
        open={settingsOpen}
        data={data}
        recovered={recovered}
        onClose={() => setSettingsOpen(false)}
        onSave={(settings) => {
          const next = { ...settings, rates: { ...settings.rates } };
          commit((current) => ({
            data: { ...current, settings: next },
            op: { t: "settings", settings: next },
          }));
          setSettingsOpen(false);
          notify("Settings saved");
        }}
        notify={notify}
        onSaveReminders={(reminders) => {
          commit((current) => ({
            data: { ...current, reminders },
            op: { t: "reminders", reminders },
          }));
          notify(reminders.enabled ? "Reminders saved" : "Reminders turned off");
        }}
        onLoadSample={loadSample}
        onReset={() => setConfirmResetOpen(true)}
        onImport={() => importInput.current?.click()}
        onExport={exportBackup}
      />

      {/* ---------------- import review ---------------- */}
      <Modal
        open={importOpen}
        onClose={() => {
          setImportOpen(false);
          setPendingImport(null);
        }}
        title="Restore this backup?"
        description={pendingImport ? `${pendingImport.name} · ${Object.keys(pendingImport.data.logs).length} days · ${pendingImport.data.expenses.length} expenses` : ""}
        footer={
          <>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setImportOpen(false);
                setPendingImport(null);
              }}
            >
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={applyImport}>
              Replace current data
            </button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-ink-soft">
          Restoring replaces every meal entry, expense and setting currently saved in this browser. Download a backup
          first if you might need the current data.
        </p>
        {pendingImport?.partial ? (
          <p className="mt-3 rounded-xs bg-[var(--color-brass-soft)] px-3 py-2 text-xs font-medium text-[#8a4a0b]">
            Some rows in this file are incomplete and will be skipped.
          </p>
        ) : null}
      </Modal>

      {/* ---------------- reset confirm ---------------- */}
      <Modal
        open={confirmResetOpen}
        onClose={() => setConfirmResetOpen(false)}
        title="Clear all saved data?"
        description="This cannot be undone unless you have a backup."
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmResetOpen(false)}>
              Keep data
            </button>
            <button type="button" className="btn btn-danger" onClick={resetAll}>
              Delete everything
            </button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-ink-soft">
          Every meal entry, kitchen expense and rate setting will be removed from this browser.
        </p>
      </Modal>

      {/* ---------------- edit confirmation ---------------- */}
      <Modal
        open={guard !== null}
        onClose={() => setGuard(null)}
        title={guard?.title ?? ""}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setGuard(null)}>
              Keep it as it is
            </button>
            <button
              type="button"
              className={guard?.danger ? "btn btn-danger" : "btn btn-primary"}
              onClick={() => guard?.run()}
            >
              {guard?.confirmLabel ?? "Continue"}
            </button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-ink-soft">{guard?.body}</p>
      </Modal>

      {/* ---------------- campuses ---------------- */}
      <Modal
        open={manageCampusesOpen}
        onClose={() => setManageCampusesOpen(false)}
        title="Campuses"
        description="One register per campus, one shared rate card and expense ledger."
        footer={
          <button type="button" className="btn btn-ghost" onClick={() => setManageCampusesOpen(false)}>
            Done
          </button>
        }
      >
        <ManageCampuses
          campuses={campuses}
          active={activeCampus}
          busy={campusBusy}
          onAdd={createCampus}
          onRename={renameCampusTo}
          onArchive={setCampusArchived}
          onOpen={chooseCampus}
        />
      </Modal>

      {/* ---------------- sample confirm ---------------- */}
      <Modal
        open={confirmSampleOpen}
        onClose={() => setConfirmSampleOpen(false)}
        title="Replace this month's data with the sample?"
        description="The sample replaces the shared register, so every device loses its entries."
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmSampleOpen(false)}>
              Keep my data
            </button>
            <button type="button" className="btn btn-danger" onClick={applySample}>
              Load the sample
            </button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-ink-soft">
          You have {Object.keys(data.logs).length} logged {Object.keys(data.logs).length === 1 ? "day" : "days"} and{" "}
          {data.expenses.length} {data.expenses.length === 1 ? "expense" : "expenses"} in this register. Download a
          backup first if you want to keep them.
        </p>
      </Modal>

      {/* ---------------- first run ---------------- */}
      <Modal
        open={firstRunOpen}
        onClose={startEmpty}
        title="Set up your mess register"
        description="Everything stays in this browser. No account needed."
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={startEmpty}>
              Start empty
            </button>
            <button type="button" className="btn btn-primary" onClick={startWithSample}>
              Load a sample month
            </button>
          </>
        }
      >
        <div className="mb-3 grid grid-cols-2 gap-2">
          {[
            ["Meals", "4 sittings a day", "bg-[var(--color-moss-soft)] text-[#3f35c9]"],
            ["Expenses", "Kitchen ledger", "bg-[var(--color-teal-soft)] text-[#0b5c58]"],
            ["Billing", "Print statements", "bg-[var(--color-brass-soft)] text-[#8a4a0b]"],
            ["Backups", "Download anytime", "bg-[var(--color-sky-soft)] text-[#0b4f78]"],
          ].map(([title, hint, tint]) => (
            <div key={title} className={`rounded-sm px-3 py-2 ${tint}`}>
              <p className="text-xs font-bold">{title}</p>
              <p className="text-[10px] opacity-80">{hint}</p>
            </div>
          ))}
        </div>
        <ul className="space-y-2 text-sm text-ink-soft">
          {[
            "Log breakfast, lunch, hi-tea and dinner per day.",
            "Book kitchen expenses and see the month's surplus.",
            "Print a service statement for the warden.",
            "Set your own plate rates and student strength.",
          ].map((line) => (
            <li key={line} className="flex gap-2">
              <IconCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-moss)]" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </Modal>

      <Toast message={toast} onDismiss={() => setToast(null)} />

      {/* Off-screen copy used to build the PDF. Never visible, never printed. */}
      {pdfMode ? (
        <div className="pdf-stage" aria-hidden="true">
          <div id="service-sheet-pdf" className="pdf-sheet">
            <ServiceSheet
              data={data}
              year={year}
              month={month}
              stats={stats}
              withAmounts={pdfMode === "with"}
            />
          </div>
        </div>
      ) : null}

      {printMode === "bill" ? <BillSheet data={data} year={year} month={month} stats={stats} /> : null}
      {printMode === "pnl" ? <PnlSheet data={data} year={year} month={month} stats={stats} /> : null}
    </div>
  );
}

/* ================================================================== */

function PageHead({ page, stats, year, month }: { page: Page; stats: ReturnType<typeof monthStats>; year: number; month: number }) {
  const copy: Record<Page, { title: string; sub: string }> = {
    overview: {
      title: "Overview",
      sub: `${monthLabel(year, month)} · ${stats.unloggedDays} unlogged day${stats.unloggedDays === 1 ? "" : "s"}`,
    },
    meals: { title: "Meals & Calendar", sub: "Tap any date, then set each meal below" },
    expenses: { title: "Daily Expenses", sub: "Track groceries, vegetables, gas, milk & staff costs" },
    billing: {
      title: "Billing & Close",
      sub: `${stats.activeDays} service days · ${formatNumberIN(stats.totalPlates)} plates`,
    },
  };

  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-2 px-1">
      <div className="min-w-0">
        <h1 className="text-[1.6rem] font-extrabold leading-tight tracking-tight sm:text-[1.75rem]">{copy[page].title}</h1>
        <p className="mt-0.5 text-[13px] leading-snug text-ink-faint">{copy[page].sub}</p>
      </div>
      {page === "meals" ? (
        <span className="rounded-full bg-[var(--color-teal-soft)] px-2.5 py-1 text-[11px] font-bold text-[#0b5c58]">
          Saved offline
        </span>
      ) : null}
    </div>
  );
}

function dayAmountSafe(log: DayLog, data: AppData): number {
  const rates = data.settings.rates;
  if (log.status === "vacation") return 0;
  return log.meals.breakfast * rates.breakfast + log.meals.lunch * rates.lunch + log.meals.hitea * rates.hitea + log.meals.dinner * rates.dinner;
}

/* ---------------- month picker ---------------- */
function MonthPicker({
  open,
  year,
  month,
  onClose,
  onPick,
}: {
  open: boolean;
  year: number;
  month: number;
  onClose: () => void;
  onPick: (year: number, month: number) => void;
}) {
  const [viewYear, setViewYear] = useState(year);

  useEffect(() => {
    if (open) setViewYear(year);
  }, [open, year]);

  return (
    <Modal open={open} onClose={onClose} title="Choose a month" size="sm">
      <div className="mb-3 flex items-center justify-between">
        <button type="button" className="btn btn-ghost px-2" onClick={() => setViewYear((y) => y - 1)} aria-label="Previous year">
          <IconChevronLeft />
        </button>
        <span className="tnum rounded-full bg-[var(--color-moss-soft)] px-3 py-1 text-sm font-extrabold text-[#3f35c9]">{viewYear}</span>
        <button type="button" className="btn btn-ghost px-2" onClick={() => setViewYear((y) => y + 1)} aria-label="Next year">
          <IconChevronRight />
        </button>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {MONTHS_SHORT.map((label, index) => {
          const active = viewYear === year && index === month;
          return (
            <button
              key={label}
              type="button"
              onClick={() => onPick(viewYear, index)}
              aria-pressed={active}
              className={`rounded-sm px-2 py-2.5 text-xs font-bold transition-colors ${
                active
                  ? "bg-gradient-to-br from-[#5b52f0] to-[#4338ca] text-white shadow-[0_2px_8px_rgba(79,70,229,0.3)]"
                  : "bg-[var(--color-inset)] text-ink-soft hover:bg-[var(--color-moss-soft)] hover:text-[#3f35c9]"
              }`}
            >
              <span className="block">{label}</span>
              {viewYear === todayDate.getFullYear() && index === todayDate.getMonth() ? (
                <span className={`mt-0.5 block text-[9px] font-semibold ${active ? "text-white/70" : "text-[var(--color-moss)]"}`}>current</span>
              ) : null}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className="btn btn-quiet mt-2 w-full text-xs"
        onClick={() => onPick(todayDate.getFullYear(), todayDate.getMonth())}
      >
        Jump to this month
      </button>
    </Modal>
  );
}

/* ---------------- vacation range ---------------- */
function VacationDialog({
  open,
  defaultDate,
  onClose,
  onApply,
}: {
  open: boolean;
  defaultDate: string;
  onClose: () => void;
  onApply: (from: string, to: string, reason: string) => string | null;
}) {
  const [from, setFrom] = useState(defaultDate);
  const [to, setTo] = useState(defaultDate);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setFrom(defaultDate);
      setTo(defaultDate);
      setReason("");
      setError(null);
    }
  }, [open, defaultDate]);

  function submit() {
    const message = onApply(from, to, reason.trim() || "Vacation / holiday");
    if (message) setError(message);
    else setError(null);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Mark a vacation range"
      description="Every date in the range becomes an off day with zero plates."
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={submit}>
            Mark vacation
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label htmlFor="vac-from" className="rule-label mb-1 block">
            First day
          </label>
          <input id="vac-from" type="date" className="field" value={from} onChange={(event) => setFrom(event.target.value)} />
        </div>
        <div>
          <label htmlFor="vac-to" className="rule-label mb-1 block">
            Last day
          </label>
          <input id="vac-to" type="date" className="field" value={to} onChange={(event) => setTo(event.target.value)} />
        </div>
      </div>
      <div className="mt-3">
        <label htmlFor="vac-reason" className="rule-label mb-1 block">
          Reason
        </label>
        <input
          id="vac-reason"
          type="text"
          className="field"
          placeholder="Winter vacation, Sankranti holidays…"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      {error ? (
        <p role="alert" className="mt-2 rounded-xs bg-[var(--color-brick-soft)] px-3 py-2 text-xs font-medium text-[var(--color-brick)]">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}

/* ---------------- settings ---------------- */
function SettingsDialog({
  open,
  data,
  recovered,
  onClose,
  onSave,
  onSaveReminders,
  notify,
  onLoadSample,
  onReset,
  onImport,
  onExport,
}: {
  open: boolean;
  data: AppData;
  recovered: string | null;
  onClose: () => void;
  onSave: (settings: AppData["settings"]) => void;
  onSaveReminders: (reminders: AppData["reminders"]) => void;
  notify: (text: string) => void;
  onLoadSample: () => void;
  onReset: () => void;
  onImport: () => void;
  onExport: () => void;
}) {
  const [form, setForm] = useState(data.settings);
  const [reminders, setReminders] = useState(data.reminders ?? DEFAULT_REMINDERS);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [section, setSection] = useState<"rates" | "reminders" | "data">("rates");

  useEffect(() => {
    if (open) {
      setForm({ ...data.settings, rates: { ...data.settings.rates } });
      setReminders(data.reminders ?? DEFAULT_REMINDERS);
      setErrors({});
      setSection("rates");
    }
  }, [open, data.settings, data.reminders]);

  const rateSum = MEALS.reduce((sum, meal) => sum + (Number(form.rates[meal.key]) || 0), 0);

  function save() {
    const next: AppData["settings"] = {
      clientName: form.clientName.trim() || DEFAULT_SETTINGS.clientName,
      campusName: form.campusName.trim() || DEFAULT_SETTINGS.campusName,
      defaultStudents: Math.round(Number(form.defaultStudents) || 0),
      rates: { ...form.rates },
      gstPercent: Number(form.gstPercent) || 0,
    };
    const found: Record<string, string> = {};
    if (next.defaultStudents < 1 || next.defaultStudents > 20000) found.students = "Enter between 1 and 20,000.";
    if (rateSum <= 0) found.rates = "At least one meal needs a rate above zero.";
    if (next.gstPercent < 0 || next.gstPercent > 28) found.gst = "GST must be between 0 and 28%.";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    onSave(next);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Mess settings"
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              save();
              onSaveReminders(reminders);
            }}
          >
            Save settings
          </button>
        </>
      }
    >
      <div className="mb-4">
        <Segmented
          label="Settings section"
          value={section}
          onChange={setSection}
          options={[
            { value: "rates", label: "Rates & name" },
            { value: "reminders", label: "Reminders" },
            { value: "data", label: "Backup" },
          ]}
        />
      </div>

      {section === "reminders" ? (
        <RemindersCard value={reminders} onChange={setReminders} notify={notify} />
      ) : null}

      {section === "rates" ? (
        <div className="space-y-4">
          <div>
            <label htmlFor="set-name" className="rule-label mb-1 block">
              Hostel or institution name
            </label>
            <input
              id="set-name"
              type="text"
              className="field"
              value={form.clientName}
              onChange={(event) => setForm((prev) => ({ ...prev, clientName: event.target.value }))}
            />
          </div>

          <div className="rounded-lg bg-[var(--color-inset)] px-3 py-2.5">
            <p className="text-xs text-ink-soft">
              This register is <span className="font-bold text-ink">{data.settings.campusName}</span>. Campus names are
              managed from the campus switch, so each branch&apos;s statement carries its own name.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="set-students" className="rule-label mb-1 block">
                Students on roll
              </label>
              <input
                id="set-students"
                type="number"
                min={1}
                className="field tnum"
                aria-invalid={Boolean(errors.students)}
                value={form.defaultStudents}
                onChange={(event) => setForm((prev) => ({ ...prev, defaultStudents: Number(event.target.value) }))}
              />
              {errors.students ? <p className="mt-1 text-[11px] text-[var(--color-brick)]">{errors.students}</p> : null}
            </div>
            <div>
              <label htmlFor="set-gst" className="rule-label mb-1 block">
                GST % (optional)
              </label>
              <input
                id="set-gst"
                type="number"
                min={0}
                max={28}
                step={0.5}
                className="field tnum"
                aria-invalid={Boolean(errors.gst)}
                value={form.gstPercent}
                onChange={(event) => setForm((prev) => ({ ...prev, gstPercent: Number(event.target.value) }))}
              />
              {errors.gst ? <p className="mt-1 text-[11px] text-[var(--color-brick)]">{errors.gst}</p> : null}
            </div>
          </div>

          <fieldset>
            <legend className="rule-label mb-2 flex w-full items-center justify-between">
              <span>Rate per plate</span>
              <span className="tnum rounded-full bg-[var(--color-teal-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[#0b5c58]">
                {formatINR(rateSum)} / day
              </span>
            </legend>
            <div className="grid grid-cols-2 gap-2.5">
              {MEALS.map((meal) => (
                <div key={meal.key}>
                  <label htmlFor={`rate-${meal.key}`} className="mb-1 block text-xs font-medium text-ink-soft">
                    {meal.label}
                  </label>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-ink-faint">₹</span>
                    <input
                      id={`rate-${meal.key}`}
                      type="number"
                      min={0}
                      className="field tnum border-[var(--color-moss)]/15 bg-[var(--color-moss-soft)]/50 pl-6 font-bold text-[#3f35c9]"
                      value={form.rates[meal.key]}
                      onChange={(event) =>
                        setForm((prev) => ({
                          ...prev,
                          rates: { ...prev.rates, [meal.key]: Number(event.target.value) },
                        }))
                      }
                    />
                  </div>
                </div>
              ))}
            </div>
            {errors.rates ? <p className="mt-1 text-[11px] text-[var(--color-brick)]">{errors.rates}</p> : null}
          </fieldset>

          <p className="rounded-xs bg-[var(--color-brass-soft)] px-3 py-2 text-[11px] leading-relaxed text-[#8a4a0b]">
            Changing rates recalculates every saved day, including closed months. Print past statements before adjusting
            rates if you need them to stay fixed.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="rounded-sm bg-[var(--color-sky-soft)] px-3.5 py-3">
            <p className="text-sm font-bold text-[#0b4f78]">Backup</p>
            <p className="mt-0.5 text-xs text-ink-soft">Keep a copy of every meal entry and expense.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn btn-ghost" onClick={onExport}>
                <IconDownload /> Download JSON
              </button>
              <button type="button" className="btn btn-ghost" onClick={onImport}>
                <IconUpload /> Restore from file
              </button>
            </div>
          </div>

          <div className="rounded-sm bg-[var(--color-moss-soft)] px-3.5 py-3">
            <p className="text-sm font-bold text-[#3f35c9]">Sample month</p>
            <p className="mt-0.5 text-xs text-ink-soft">
              Adds demo meals and expenses for the current month. Existing entries are replaced.
            </p>
            <button type="button" className="btn btn-ghost mt-2" onClick={onLoadSample}>
              Load sample data
            </button>
          </div>

          <div className="rounded-sm bg-[var(--color-brick-soft)] px-3.5 py-3">
            <p className="text-sm font-bold text-[var(--color-brick)]">Clear everything</p>
            <p className="mt-0.5 text-xs text-ink-soft">Removes all logs, expenses and settings from this browser.</p>
            <button type="button" className="btn btn-danger mt-2" onClick={onReset}>
              <IconTrash /> Clear all data
            </button>
          </div>

          {recovered ? (
            <div className="rounded-sm bg-[var(--color-brass-soft)] px-3.5 py-3">
              <p className="text-sm font-bold text-[#8a4a0b]">Unreadable saved data</p>
              <p className="mt-0.5 text-xs text-ink-soft">Download the raw copy to inspect or recover entries manually.</p>
              <button
                type="button"
                className="btn btn-ghost mt-2"
                onClick={() => downloadFile("mess_recovery_backup.json", recovered, "application/json")}
              >
                Download raw data
              </button>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
