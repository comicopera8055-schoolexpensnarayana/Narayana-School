import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, beforeEach } from "vite-plus/test";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import App from "../src/App";
import { dayType, monthStats, toCSV } from "../src/lib/mess";
import { emptyData } from "../src/lib/storage";

beforeEach(() => {
  cleanup();
  localStorage.clear();
});

/** The active campus's register, as the app now stores it (one blob, v3). */
function stored(): any {
  const blob = JSON.parse(localStorage.getItem("mess_tracker_campuses_v3") ?? "{}");
  return blob.registers?.[blob.active] ?? null;
}

test("first run shows setup and samples are not written before the choice", async () => {
  render(<App />);
  expect(screen.getByText(/Set up your mess register/i)).toBeTruthy();
  expect(localStorage.getItem("mess_tracker_v2")).toBeNull();
});

test("loading the sample month renders the overview with real numbers", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: /Load a sample month/i }));
  expect(await screen.findByRole("heading", { name: "Overview" })).toBeTruthy();
  expect(screen.getAllByText(/Net surplus/i).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/Monthly billable revenue/i).length).toBeGreaterThan(0);
  // Reference overview structure: action pills, hero, four metric cards, shortcut tiles.
  expect(screen.getByRole("button", { name: /Log Today's Meal/i })).toBeTruthy();
  for (const label of ["Service days", "Plates served", "Skipped sessions", "Avg expense / day"]) {
    expect(screen.getAllByText(label).length).toBeGreaterThan(0);
  }
  for (const tile of ["Meal Calendar", "Add Expense", "Monthly Bill", "Mark Vacation"]) {
    expect(screen.getAllByText(tile).length).toBeGreaterThan(0);
  }
  expect(stored().logs).toBeTruthy();
});

test("logging a full day persists and shows an undo action", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: /Start empty/i }));
  await user.click(screen.getAllByRole("button", { name: "Meals" })[0]);
  await user.click(screen.getByRole("button", { name: /^Serve all \(\d+\)$/ }));
  expect(screen.getByRole("status").textContent).toContain("Day updated");
  expect(screen.getByRole("button", { name: /Undo/ })).toBeTruthy();
  const saved = stored();
  expect(Object.keys(saved.logs).length).toBe(1);
});

test("meal count input keeps focus while typing", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: /Start empty/i }));
  await user.click(screen.getAllByRole("button", { name: "Meals" })[0]);
  const input = screen.getByLabelText("Breakfast plates count") as HTMLInputElement;
  await user.click(input);
  await user.keyboard("42");
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("42");
});

test("vacation range writes every day in the span", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: /Start empty/i }));
  await user.click(screen.getByRole("button", { name: /Vacation range/i }));
  const dialog = await screen.findByRole("dialog");
  const [from, to] = dialog.querySelectorAll<HTMLInputElement>("input[type=date]");
  fireEvent.change(from, { target: { value: "2026-12-01" } });
  fireEvent.change(to, { target: { value: "2026-12-04" } });
  await user.click(within(dialog).getByRole("button", { name: /^Mark vacation$/i }));
  const saved = stored();
  expect(Object.keys(saved.logs).length).toBe(4);
  expect(Object.values(saved.logs).every((l: any) => l.status === "vacation")).toBe(true);
});

test("month stats ignore unlogged days and tolerate legacy records", () => {
  const data = emptyData();
  data.logs["2026-12-01"] = { status: "active", meals: { breakfast: 10, lunch: 0, hitea: 10, dinner: 10 }, note: "" };
  data.logs["2026-12-02"] = { status: "active", meals: {} as never, note: "" };
  const stats = monthStats(data, 2026, 11);
  // A day saved with all-zero sittings counts as no service, not as a crash.
  expect(stats.activeDays).toBe(1);
  expect(stats.vacationDays).toBe(1);
  expect(stats.totalPlates).toBe(30);
  expect(dayType(data.logs["2026-12-01"])).toBe("partial");
  expect(dayType(data.logs["2026-12-02"])).toBe("vacation");
});

test("CSV export neutralises formula injection", () => {
  expect(toCSV([["=SUM(A1)"], ["+91 999"], ["plain"]])).toBe("'=SUM(A1)\r\n'+91 999\r\nplain");
});

test("dialog styles keep native centring (Tailwind preflight resets margin)", () => {
  // Tailwind's preflight sets `margin: 0` on all elements, which silently
  // cancels the browser's default `margin: auto` for <dialog> and pins every
  // modal to the top-left corner. Guard against that regression.
  const css = readFileSync(resolve(process.cwd(), "src/index.css"), "utf8");
  const rule = css.slice(css.indexOf(".dialog {"), css.indexOf(".dialog::backdrop"));
  expect(rule).toContain("margin: auto");
  expect(rule).toContain("position: fixed");
});

test("opening another page scrolls the document back to the top", async () => {
  // The app scrolls the window (not <main>). If navigation forgets to reset it,
  // cards near the bottom of Overview open their page at the old offset.
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: /Load a sample month/i }));
  await screen.findByRole("heading", { name: "Overview" });

  window.scrollTo(0, 700);
  await user.click(screen.getByRole("button", { name: /Meal Calendar/i }));
  expect(window.scrollY).toBe(0);

  window.scrollTo(0, 700);
  await user.click(screen.getAllByRole("button", { name: "Meals" })[0]);
  expect(window.scrollY).toBe(0);
});

test("loading the sample over real entries asks before replacing the shared register", async () => {
  const user = userEvent.setup();
  const data = emptyData();
  data.settings.clientName = "Narayana Hostel Mess";
  data.logs["2026-12-01"] = {
    status: "active",
    meals: { breakfast: 120, lunch: 118, hitea: 90, dinner: 115 },
    note: "Opening day",
  };
  localStorage.setItem("mess_tracker_v2", JSON.stringify(data));

  render(<App />);
  await screen.findByRole("heading", { name: "Overview" });

  // Settings → Backup holds the sample action on a register that has data.
  await user.click(screen.getByRole("button", { name: /Settings/i }));
  const settings = screen.getByRole("heading", { name: "Mess settings" }).closest("dialog") as HTMLElement;
  await user.click(within(settings).getByRole("button", { name: "Backup" }));
  await user.click(screen.getByRole("button", { name: /Load sample data/i }));

  const confirm = await screen.findByRole("heading", { name: /Replace this month's data with the sample/i });
  expect(confirm).toBeTruthy();

  // Backing out must leave the real entry untouched.
  await user.click(screen.getByRole("button", { name: /Keep my data/i }));
  const kept = stored().logs;
  expect(Object.keys(kept)).toEqual(["2026-12-01"]);
  expect(kept["2026-12-01"].meals.lunch).toBe(118);
});

test("a single campus still shows its own costs, and a second one switches to amount payable", async () => {
  const user = userEvent.setup();
  const withDay = (breakfast: number) => {
    const register = emptyData();
    register.logs["2026-12-01"] = {
      status: "active",
      meals: { breakfast, lunch: breakfast, hitea: 0, dinner: breakfast },
      note: "",
    };
    return register;
  };
  const a = withDay(120);
  const b = withDay(40);
  // Two open campuses: A is active, B holds its own (smaller) register.
  localStorage.setItem(
    "mess_tracker_campuses_v3",
    JSON.stringify({
      version: 3,
      active: "main",
      campuses: [
        { id: "main", name: "Campus A", createdAt: 1, archived: false },
        { id: "c-b", name: "Campus B", createdAt: 2, archived: false },
      ],
      registers: { main: { ...a, settings: { ...a.settings, campusName: "Campus A" } }, "c-b": { ...b, settings: { ...b.settings, campusName: "Campus B" } } },
    }),
  );

  render(<App />);
  await screen.findByRole("heading", { name: "Overview" });

  // Shared kitchen costs would make one campus look wildly profitable, so the
  // per-campus view shows what it owes instead of a surplus.
  expect(screen.getByText(/Amount payable · Campus A/i)).toBeTruthy();
  expect(screen.queryByText(/Net surplus/i)).toBeNull();

  // The bar and the desktop rail both render the switch.
  await user.click(screen.getAllByRole("tab", { name: "Campus B" })[0]);
  expect(await screen.findByText(/Amount payable · Campus B/i)).toBeTruthy();
});

test("opening a past logged day asks before it can be edited, and Clear asks again", async () => {
  const user = userEvent.setup();
  const data = emptyData();
  data.logs["2026-12-01"] = {
    status: "active",
    meals: { breakfast: 120, lunch: 118, hitea: 90, dinner: 115 },
    note: "Opening day",
  };
  localStorage.setItem(
    "mess_tracker_campuses_v3",
    JSON.stringify({
      version: 3,
      active: "main",
      campuses: [{ id: "main", name: "Campus A", createdAt: 1, archived: false }],
      registers: { main: { ...data, settings: { ...data.settings, campusName: "Campus A" } } },
    }),
  );

  render(<App />);
  await screen.findByRole("heading", { name: "Overview" });
  await user.click(screen.getAllByRole("button", { name: "Meals" })[0]);

  // A past day that already has entries is behind a confirmation.
  await user.click(screen.getByRole("button", { name: /1 December.*full, 443 plates/i }));
  expect(await screen.findByRole("heading", { name: /Edit .*1 Dec/i })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Open for editing" }));
  // The day is now open for editing on the Meals page.
  await screen.findByLabelText("Breakfast plates count");

  // Clearing a logged day is destructive, so it asks too.
  await user.click(screen.getByRole("button", { name: /^Clear$/ }));
  expect(await screen.findByRole("heading", { name: /Clear this day's meals/i })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /Keep it as it is/i }));

  const kept = stored().logs;
  expect(kept["2026-12-01"].meals.lunch).toBe(118);
});

test("booking the same purchase twice on the shared ledger asks first", async () => {
  const user = userEvent.setup();
  const data = emptyData();
  data.expenses = [
    { id: "exp_1", date: "2026-12-02", category: "Grains & Rice", item: "Rice 20 kg", amount: 650, paymentMode: "UPI" },
  ];
  localStorage.setItem(
    "mess_tracker_campuses_v3",
    JSON.stringify({
      version: 3,
      active: "main",
      campuses: [{ id: "main", name: "Campus A", createdAt: 1, archived: false }],
      registers: { main: data },
    }),
  );

  render(<App />);
  await screen.findByRole("heading", { name: "Overview" });
  await user.click(screen.getAllByRole("button", { name: "Expenses" })[0]);

  // Same date, item and amount: the shared ledger must not count it twice.
  const dialogScope = screen.getByRole("main");
  const dateInput = dialogScope.querySelector<HTMLInputElement>('input[type="date"]')!;
  fireEvent.change(dateInput, { target: { value: "2026-12-02" } });
  fireEvent.change(within(dialogScope).getByPlaceholderText(/50 kg rice/i), { target: { value: "Rice 20 kg" } });
  fireEvent.change(within(dialogScope).getByPlaceholderText("2500"), { target: { value: "650" } });
  await user.click(within(dialogScope).getByRole("button", { name: /Save expense/i }));

  expect(await screen.findByRole("heading", { name: /already booked/i })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /Keep it as it is/i }));
  expect(stored().expenses).toHaveLength(1);
});
