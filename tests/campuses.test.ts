/* The campus partition is the whole point of multi-campus support: one
 * branch's meal log must never reach another's statement. These tests pin the
 * storage half of that promise — registers stay apart while rates and the
 * expense ledger stay shared.
 */
import { expect, test, beforeEach } from "vite-plus/test";
import {
  addCampus,
  archiveCampus,
  emptyData,
  loadCampuses,
  loadData,
  renameCampus,
  saveCampusData,
  setActiveCampus,
} from "../src/lib/storage";
import type { AppData, DayLog } from "../src/lib/types";

beforeEach(() => {
  localStorage.clear();
});

const day = (breakfast: number): DayLog => ({
  status: "active",
  meals: { breakfast, lunch: 0, hitea: 0, dinner: 0 },
  note: "",
});

test("each campus keeps its own meals and switching loads only that register", () => {
  const first = loadData();
  expect(first.activeCampus).toBeTruthy();

  const a = emptyData();
  a.logs["2026-12-01"] = day(120);
  saveCampusData(first.activeCampus, a);

  const second = addCampus("Campus B");
  const b = emptyData();
  b.logs["2026-12-01"] = day(60);
  saveCampusData(second.id, b);

  setActiveCampus(first.activeCampus);
  const back = loadData();
  expect(back.activeCampus).toBe(first.activeCampus);
  expect(back.data.logs["2026-12-01"].meals.breakfast).toBe(120);

  setActiveCampus(second.id);
  const other = loadData();
  expect(other.activeCampus).toBe(second.id);
  // Same date, different campus: the two numbers must not merge.
  expect(other.data.logs["2026-12-01"].meals.breakfast).toBe(60);
});

test("rates and the single expense ledger are shared by every campus", () => {
  const first = loadData();
  const second = addCampus("Campus B");

  const edited: AppData = {
    ...first.data,
    settings: { ...first.data.settings, rates: { ...first.data.settings.rates, lunch: 77 } },
    expenses: [
      { id: "exp_1", date: "2026-12-02", category: "Milk & Dairy", item: "Curd", amount: 640, paymentMode: "UPI" },
    ],
  };
  saveCampusData(first.activeCampus, edited);

  setActiveCampus(second.id);
  const other = loadData().data;
  expect(other.settings.rates.lunch).toBe(77);
  // One merged ledger, not one per branch.
  expect(other.expenses).toHaveLength(1);
  expect(other.expenses[0].amount).toBe(640);
});

test("a renamed campus prints its own name without touching the other register", () => {
  const first = loadData();
  const second = addCampus("Campus B");
  const b = emptyData();
  b.logs["2026-12-03"] = day(33);
  saveCampusData(second.id, b);

  renameCampus(second.id, "Narayana North");

  setActiveCampus(second.id);
  const north = loadData();
  expect(north.data.settings.campusName).toBe("Narayana North");
  expect(north.data.logs["2026-12-03"].meals.breakfast).toBe(33);

  setActiveCampus(first.activeCampus);
  const original = loadData();
  expect(original.data.settings.campusName).not.toBe("Narayana North");
});

test("archiving a campus keeps its days and it can be restored", () => {
  const first = loadData();
  const second = addCampus("Campus B");
  const b = emptyData();
  b.logs["2026-12-04"] = day(44);
  saveCampusData(second.id, b);

  archiveCampus(second.id, true);
  expect(loadCampuses().campuses.find((campus) => campus.id === second.id)?.archived).toBe(true);

  archiveCampus(second.id, false);
  setActiveCampus(second.id);
  expect(loadData().data.logs["2026-12-04"].meals.breakfast).toBe(44);
});

test("the last open campus cannot be archived", () => {
  const first = loadData();
  archiveCampus(first.activeCampus, true);
  const open = loadCampuses().campuses.filter((campus) => !campus.archived);
  expect(open.map((campus) => campus.id)).toEqual([first.activeCampus]);
});
