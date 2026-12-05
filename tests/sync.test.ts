/* The register is reduced from ops in two places: the Worker (stored history)
 * and the browser (live messages). These tests pin the merge rules that the
 * two-device promise depends on.
 */
import { expect, test } from "vite-plus/test";
import { applyOps, emptyRegister, type RegisterData, type SyncOp } from "../src/lib/sync-protocol";
import { DEFAULT_SETTINGS, type DayLog } from "../src/lib/types";

const day = (breakfast: number, note = ""): DayLog => ({
  status: "active",
  meals: { breakfast, lunch: 0, hitea: 0, dinner: 0 },
  note,
});

const base = (): RegisterData => ({
  settings: structuredClone(DEFAULT_SETTINGS),
  logs: {},
  expenses: [],
});

test("two devices editing different days both survive a merge", () => {
  // Phone A logs 1 Dec, phone B logs 2 Dec while offline. Replaying in either
  // order must keep both days — this is the bug a whole-document write causes.
  const a: SyncOp[] = [{ t: "day", date: "2026-12-01", log: day(40) }];
  const b: SyncOp[] = [{ t: "day", date: "2026-12-02", log: day(55) }];

  const result = applyOps(applyOps(base(), a), b);
  expect(Object.keys(result.logs).sort()).toEqual(["2026-12-01", "2026-12-02"]);
  expect(result.logs["2026-12-01"].meals.breakfast).toBe(40);
  expect(result.logs["2026-12-02"].meals.breakfast).toBe(55);
});

test("the last edit to the same day wins", () => {
  const ops: SyncOp[] = [
    { t: "day", date: "2026-12-03", log: day(10, "first") },
    { t: "day", date: "2026-12-03", log: day(20, "second") },
  ];
  const result = applyOps(base(), ops);
  expect(Object.keys(result.logs)).toHaveLength(1);
  expect(result.logs["2026-12-03"].note).toBe("second");
});

test("clearing a day removes it rather than leaving an empty row", () => {
  const result = applyOps(base(), [
    { t: "day", date: "2026-12-04", log: day(12) },
    { t: "day", date: "2026-12-04", log: null },
  ]);
  expect(result.logs["2026-12-04"]).toBeUndefined();
});

test("expenses are keyed by id so a retry does not duplicate them", () => {
  const expense = {
    id: "exp_1",
    date: "2026-12-05",
    category: "Milk & Dairy",
    item: "Curd",
    amount: 640,
    paymentMode: "UPI",
  };
  // The same op can be delivered twice (socket plus HTTP fallback).
  const result = applyOps(base(), [
    { t: "expense-add", expense },
    { t: "expense-add", expense },
  ]);
  expect(result.expenses).toHaveLength(1);
  expect(result.expenses[0].amount).toBe(640);
});

test("deleting an expense and undoing it restores it once", () => {
  const expense = {
    id: "exp_2",
    date: "2026-12-06",
    category: "LPG / Gas & Fuel",
    item: "Cylinder",
    amount: 1100,
    paymentMode: "Cash",
  };
  const result = applyOps(base(), [
    { t: "expense-add", expense },
    { t: "expense-del", id: "exp_2" },
    { t: "expense-add", expense },
  ]);
  expect(result.expenses.map((item) => item.id)).toEqual(["exp_2"]);
});

test("replace swaps the register wholesale, as restore and clear-all need", () => {
  const seeded = applyOps(base(), [{ t: "day", date: "2026-11-01", log: day(9) }]);
  const replacement: RegisterData = {
    settings: { ...DEFAULT_SETTINGS, clientName: "Narayana Hostel" },
    logs: { "2026-12-07": day(30) },
    expenses: [],
  };
  const result = applyOps(seeded, [{ t: "replace", data: replacement }]);
  expect(result.settings.clientName).toBe("Narayana Hostel");
  expect(result.logs["2026-11-01"]).toBeUndefined();
  expect(result.logs["2026-12-07"]).toBeDefined();
});

test("clear keeps settings but drops entries, and later edits still apply", () => {
  const result = applyOps(base(), [
    { t: "settings", settings: { ...DEFAULT_SETTINGS, defaultStudents: 150 } },
    { t: "day", date: "2026-12-08", log: day(8) },
    { t: "clear" },
    { t: "day", date: "2026-12-09", log: day(7) },
  ]);
  expect(result.settings.defaultStudents).toBe(150);
  expect(result.logs["2026-12-08"]).toBeUndefined();
  expect(result.logs["2026-12-09"].meals.breakfast).toBe(7);
});

test("applying ops does not mutate the input register", () => {
  const original = base();
  const result = applyOps(original, [{ t: "day", date: "2026-12-10", log: day(3) }]);
  expect(original.logs["2026-12-10"]).toBeUndefined();
  expect(result).not.toBe(original);
  expect(emptyRegister().logs).toEqual({});
});
