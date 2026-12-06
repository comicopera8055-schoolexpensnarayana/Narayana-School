import { expect, test } from "vite-plus/test";
import {
  DEFAULT_REMINDERS,
  cleanReminders,
  dueReminder,
  hasMeals,
  reminderMessage,
  todayKeyInZone,
} from "../src/lib/reminders";
import { DEFAULT_SETTINGS, type DayLog } from "../src/lib/types";
import { applyOps, emptyRegister } from "../src/lib/sync-protocol";

const at = (iso: string) => new Date(iso);

const log = (meals: Partial<Record<"breakfast" | "lunch" | "hitea" | "dinner", number>>, status: "active" | "vacation" = "active"): DayLog => ({
  status,
  meals: { breakfast: 0, lunch: 0, hitea: 0, dinner: 0, ...meals },
  note: "",
});

test("defaults are off, twice daily, India time", () => {
  expect(DEFAULT_REMINDERS.enabled).toBe(false);
  expect(DEFAULT_REMINDERS.morning).toBe("09:30");
  expect(DEFAULT_REMINDERS.evening).toBe("20:30");
  expect(DEFAULT_REMINDERS.timeZone).toBe("Asia/Kolkata");
});

test("a reminder is due inside its 15-minute window only", () => {
  const on = { ...DEFAULT_REMINDERS, enabled: true };
  // 09:30 IST == 04:00 UTC.
  expect(dueReminder(at("2026-12-06T04:00:00Z"), on)?.slot).toBe("morning");
  expect(dueReminder(at("2026-12-06T04:14:00Z"), on)?.slot).toBe("morning");
  // One second past the window must not fire again.
  expect(dueReminder(at("2026-12-06T04:15:00Z"), on)).toBeNull();
  // Early is not "due" either.
  expect(dueReminder(at("2026-12-06T03:59:00Z"), on)).toBeNull();
  // 20:30 IST == 15:00 UTC.
  expect(dueReminder(at("2026-12-06T15:00:00Z"), on)?.slot).toBe("evening");
});

test("nothing is due when reminders are switched off", () => {
  expect(dueReminder(at("2026-12-06T04:00:00Z"), { ...DEFAULT_REMINDERS, enabled: false })).toBeNull();
});

test("the due reminder carries the local date, not the UTC date", () => {
  // 21:00 UTC on 5 Dec is 02:30 IST on 6 Dec.
  const due = dueReminder(at("2026-12-05T21:00:00Z"), {
    ...DEFAULT_REMINDERS,
    enabled: true,
    morning: "02:30",
  });
  expect(due?.dateKey).toBe("2026-12-06");
  expect(todayKeyInZone(at("2026-12-05T21:00:00Z"), "Asia/Kolkata")).toBe("2026-12-06");
});

test("a custom zone shifts the window", () => {
  // 09:30 in London (GMT) is 09:30 UTC in December.
  const due = dueReminder(at("2026-12-06T09:30:00Z"), {
    ...DEFAULT_REMINDERS,
    enabled: true,
    timeZone: "Europe/London",
  });
  expect(due?.slot).toBe("morning");
});

test("bad stored times fall back instead of breaking the schedule", () => {
  const cleaned = cleanReminders({ enabled: true, morning: "9:5", evening: "25:99", timeZone: "" });
  expect(cleaned.morning).toBe(DEFAULT_REMINDERS.morning);
  expect(cleaned.evening).toBe(DEFAULT_REMINDERS.evening);
  expect(cleaned.timeZone).toBe(DEFAULT_REMINDERS.timeZone);
  expect(cleanReminders(null)).toEqual(DEFAULT_REMINDERS);
});

test("only a real meal count counts as logged", () => {
  expect(hasMeals(undefined)).toBe(false);
  expect(hasMeals(log({}))).toBe(false);
  expect(hasMeals(log({ lunch: 1 }))).toBe(true);
  // A vacation day is settled by definition, so it never needs a nudge.
  expect(hasMeals(log({ lunch: 120 }, "vacation"))).toBe(false);
});

test("the notification names the missing meals", () => {
  const message = reminderMessage("morning", "2026-12-06", log({ breakfast: 135, hitea: 135 }), "Narayana Hostel");
  expect(message.title).toContain("meal fix");
  expect(message.body).toContain("Narayana Hostel");
  expect(message.body).toContain("Lunch");
  expect(message.body).toContain("Dinner");
  expect(message.body).not.toContain("Breakfast");
  expect(message.url).toBe("/?page=meals");
  // The tag is per slot per day, so a newer push replaces the older one.
  expect(message.tag).toBe("mess-morning-2026-12-06");
});

test("reminders are part of the shared register and survive a reload of old data", () => {
  const base = emptyRegister();
  expect(base.reminders).toEqual(DEFAULT_REMINDERS);

  const next = applyOps(base, [
    { t: "reminders", reminders: { ...DEFAULT_REMINDERS, enabled: true, morning: "07:05" } },
  ]);
  expect(next.reminders.enabled).toBe(true);
  expect(next.reminders.morning).toBe("07:05");
  // Other device state is untouched by a reminder change.
  expect(next.settings).toEqual(DEFAULT_SETTINGS);

  // A register saved before this feature existed must still load.
  const legacy = { settings: structuredClone(DEFAULT_SETTINGS), logs: {}, expenses: [] } as never;
  expect(applyOps(legacy, []).reminders).toEqual(DEFAULT_REMINDERS);
});

test("replacing data keeps the current reminders unless the backup has newer ones", () => {
  const base = applyOps(emptyRegister(), [
    { t: "reminders", reminders: { ...DEFAULT_REMINDERS, enabled: true } },
  ]);
  const restored = applyOps(base, [
    {
      t: "replace",
      data: {
        settings: structuredClone(DEFAULT_SETTINGS),
        reminders: { ...DEFAULT_REMINDERS, enabled: false, evening: "21:00" },
        logs: {},
        expenses: [],
      },
    },
  ]);
  expect(restored.reminders).toEqual({ ...DEFAULT_REMINDERS, enabled: false, evening: "21:00" });
});
