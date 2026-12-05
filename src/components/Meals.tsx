import { useEffect, useRef, useState } from "react";
import { MEALS, type AppData, type DayLog, type MealKey } from "../lib/types";
import {
  dayAmount,
  dayExpenses,
  dayPlates,
  dayType,
  daysInMonth,
  formatDisplayDate,
  formatINR,
  formatNumberIN,
  parseDateKey,
  sumAmounts,
  toDateKey,
} from "../lib/mess";
import { StatusTag } from "./ui";
import { IconPlus, IconTrash } from "./icons";

interface Props {
  data: AppData;
  year: number;
  month: number;
  selectedDate: string;
  onSelectDate: (dateKey: string) => void;
  onSetDay: (dateKey: string, log: DayLog | null) => void;
  onSetMeal: (dateKey: string, meal: MealKey, count: number) => void;
  onSetNote: (dateKey: string, note: string) => void;
  onDeleteExpense: (id: string) => void;
  onAddExpenseForDate: () => void;
  todayKey: string;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const CELL_STYLES = {
  full: "bg-[var(--color-teal-soft)] text-[#0b5c58] hover:brightness-[0.98]",
  partial: "bg-[var(--color-brass-soft)] text-[#8a4a0b] hover:brightness-[0.98]",
  vacation: "bg-[var(--color-brick-soft)] text-[var(--color-brick)] hover:brightness-[0.98]",
  unlogged: "bg-[var(--color-inset)] text-ink-soft hover:bg-[#dfe5f8]",
} as const;

const DOT_STYLES = {
  full: "bg-[#0d9488]",
  partial: "bg-[#f59e0b]",
  vacation: "bg-[var(--color-brick)]",
  unlogged: "bg-[var(--color-rule-strong)]",
} as const;

const MEAL_TINTS = [
  "bg-[var(--color-moss-soft)] text-[#4338ca]",
  "bg-[var(--color-teal-soft)] text-[#0b5c58]",
  "bg-[var(--color-brass-soft)] text-[#8a4a0b]",
  "bg-[var(--color-sky-soft)] text-[#0b4f78]",
] as const;

export default function Meals({
  data,
  year,
  month,
  selectedDate,
  onSelectDate,
  onSetDay,
  onSetMeal,
  onSetNote,
  onDeleteExpense,
  onAddExpenseForDate,
  todayKey,
}: Props) {
  const log = data.logs[selectedDate];
  const type = dayType(log);
  const firstWeekday = new Date(year, month, 1).getDay();
  const total = daysInMonth(year, month);
  const exps = dayExpenses(data, selectedDate);
  const defaultStudents = data.settings.defaultStudents;

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[1.1fr_1fr]">
      {/* ---------------- calendar ---------------- */}
      <section className="overflow-hidden rounded-lg bg-white p-3 shadow-[var(--shadow-m3-2)] sm:p-4">
        <div className="mb-1.5 grid grid-cols-7 gap-1 sm:gap-1.5">
          {WEEKDAYS.map((day, index) => (
            <div
              key={day}
              className={`py-1 text-center text-[10px] font-bold ${
                index === 0 ? "text-[var(--color-brick)]" : "text-ink-faint"
              }`}
            >
              {day.slice(0, 3)}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
          {Array.from({ length: firstWeekday }).map((_, index) => (
            <div key={`blank-${index}`} className="min-h-[3.4rem] rounded-xs sm:min-h-[4rem]" />
          ))}
          {Array.from({ length: total }).map((_, index) => {
            const day = index + 1;
            const key = toDateKey(year, month, day);
            const dayLog = data.logs[key];
            const dayKind = dayType(dayLog);
            const selected = key === selectedDate;
            const isToday = key === todayKey;
            const plates = dayPlates(dayLog);
            const note = dayLog?.note?.trim();

            return (
              <button
                key={key}
                type="button"
                onClick={() => onSelectDate(key)}
                aria-pressed={selected}
                aria-label={`${parseDateKey(key).toLocaleDateString("en-IN", {
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                })}: ${dayKind === "unlogged" ? "not logged" : dayKind}`}
                className={`relative flex min-h-[3.6rem] flex-col justify-between rounded-md p-1.5 text-left transition sm:min-h-[4rem] ${
                  CELL_STYLES[dayKind]
                } ${selected ? "ring-2 ring-[var(--color-moss)] ring-offset-1 ring-offset-white" : ""}`}
              >
                <span className="flex w-full items-start justify-between gap-1">
                  <span
                    className={`tnum grid h-5 min-w-5 place-items-center rounded-full text-[11px] font-bold ${
                      isToday ? "bg-[var(--color-moss)] px-1 text-white" : ""
                    }`}
                  >
                    {day}
                  </span>
                  {note ? <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-moss)]" aria-hidden /> : null}
                </span>
                <span className="w-full">
                  <span className="tnum block text-[11px] font-bold">
                    {dayKind === "vacation" ? "Off" : dayKind === "unlogged" ? "—" : `${formatNumberIN(plates)}p`}
                  </span>
                  <span className="mt-1 flex gap-0.5" aria-hidden>
                    {MEALS.map((meal) => {
                      const served = dayKind !== "vacation" && dayKind !== "unlogged" && (dayLog?.meals[meal.key] || 0) > 0;
                      return (
                        <span
                          key={meal.key}
                          className={`h-1 w-full rounded-full ${served ? DOT_STYLES[dayKind] : "bg-black/10"}`}
                        />
                      );
                    })}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 px-1 text-[11px] font-medium text-ink-faint">
          {(
            [
              ["full", "All four"],
              ["partial", "Skipped sitting"],
              ["vacation", "Vacation"],
              ["unlogged", "Not logged"],
            ] as const
          ).map(([kind, label]) => (
            <span key={kind} className="inline-flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${DOT_STYLES[kind]}`} />
              {label}
            </span>
          ))}
        </div>
      </section>

      {/* ---------------- day sheet ---------------- */}
      <section className="overflow-hidden rounded-lg bg-white shadow-[var(--shadow-m3-2)]">
        <div className="flex items-center justify-between gap-3 px-4 pb-3 pt-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--color-moss)]">Selected date</p>
            <h2 className="mt-0.5 text-lg font-extrabold tracking-tight">{formatDisplayDate(selectedDate)}</h2>
          </div>
          <StatusTag type={type} label={type === "unlogged" ? "Unlogged" : type === "vacation" ? "Vacation" : type === "full" ? "All four" : "Partial"} />
        </div>

        <div className="flex gap-2 px-4">
          <button
            type="button"
            onClick={() =>
              onSetDay(selectedDate, {
                status: "active",
                meals: { breakfast: defaultStudents, lunch: defaultStudents, hitea: defaultStudents, dinner: defaultStudents },
                note: data.logs[selectedDate]?.note ?? "",
              })
            }
            className="flex-1 rounded-full bg-[var(--color-teal-soft)] px-3 py-2.5 text-xs font-extrabold text-[#0b5c58] transition active:scale-[0.97]"
          >
            All ({defaultStudents})
          </button>
          <button
            type="button"
            onClick={() =>
              onSetDay(selectedDate, {
                status: "vacation",
                meals: { breakfast: 0, lunch: 0, hitea: 0, dinner: 0 },
                note: data.logs[selectedDate]?.note || "Vacation / holiday",
              })
            }
            className="flex-1 rounded-full bg-[var(--color-brick-soft)] px-3 py-2.5 text-xs font-extrabold text-[var(--color-brick)] transition active:scale-[0.97]"
          >
            Vacation
          </button>
          <button
            type="button"
            onClick={() => onSetDay(selectedDate, null)}
            disabled={!log}
            className="flex-1 rounded-full bg-[var(--color-inset)] px-3 py-2.5 text-xs font-extrabold text-ink-soft transition active:scale-[0.97] disabled:opacity-45"
          >
            Clear
          </button>
        </div>

        <div className="mt-3 space-y-2 px-4">
          {MEALS.map((meal, index) => {
            const count = log && log.status !== "vacation" ? log.meals[meal.key] : 0;
            const served = count > 0;
            return (
              <div
                key={meal.key}
                className={`flex items-center gap-2.5 rounded-md px-3 py-2.5 transition ${
                  served ? MEAL_TINTS[index] : "bg-[#f3f5fc]"
                }`}
              >
                <button
                  type="button"
                  role="switch"
                  aria-checked={served}
                  aria-label={`${meal.label} served`}
                  onClick={() => onSetMeal(selectedDate, meal.key, served ? 0 : defaultStudents)}
                  className={`relative h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors ${
                    served ? "bg-[var(--color-moss)]" : "bg-[#c3c8dd]"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-4.5 w-4.5 rounded-full bg-white shadow-sm transition-all ${
                      served ? "left-[1.35rem]" : "left-0.5"
                    }`}
                  />
                </button>

                <div className="min-w-0 flex-1">
                  <p className={`text-sm font-extrabold leading-tight ${served ? "" : "text-ink-faint line-through decoration-1"}`}>
                    {meal.label}
                  </p>
                  <p className="tnum text-[11px] font-medium opacity-70">₹{data.settings.rates[meal.key]}/plate</p>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onSetMeal(selectedDate, meal.key, Math.max(0, count - 5))}
                    className="grid h-7 w-7 place-items-center rounded-full text-xs font-bold text-ink-soft transition hover:bg-white/70"
                    aria-label={`Remove five from ${meal.label}`}
                  >
                    −5
                  </button>
                  <CountInput value={count} label={`${meal.label} plates`} onCommit={(value) => onSetMeal(selectedDate, meal.key, value)} />
                  <button
                    type="button"
                    onClick={() => onSetMeal(selectedDate, meal.key, count + 5)}
                    className="grid h-7 w-7 place-items-center rounded-full text-xs font-bold text-ink-soft transition hover:bg-white/70"
                    aria-label={`Add five to ${meal.label}`}
                  >
                    +5
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-3 px-4">
          <label htmlFor="day-note" className="mb-1 block text-xs font-bold text-ink-soft">
            Daily note / outing reason
          </label>
          <input
            id="day-note"
            type="text"
            className="field rounded-full"
            placeholder="e.g. Field trip — no lunch served"
            value={log?.note ?? ""}
            onChange={(event) => onSetNote(selectedDate, event.target.value)}
          />
        </div>

        <div className="mx-4 mb-3 mt-4 flex items-end justify-between gap-3 border-t border-[var(--color-rule)] pt-3">
          <div>
            <p className="text-xs font-bold text-ink-soft">Calculated day total</p>
            <p className="tnum text-[11px] text-ink-faint">{formatNumberIN(dayPlates(log))} total plates</p>
          </div>
          <p className="tnum text-2xl font-extrabold text-[var(--color-moss)]">{formatINR(dayAmount(log, data.settings))}</p>
        </div>

        <div className="mx-4 mb-4 rounded-md bg-[#f3f5fc] px-3.5 py-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-ink-faint">Day's expenses</p>
              <p className="tnum text-sm font-extrabold text-[var(--color-brick)]">
                {formatINR(sumAmounts(exps))}
                <span className="ml-1 text-[11px] font-medium text-ink-faint">
                  ({exps.length} item{exps.length === 1 ? "" : "s"})
                </span>
              </p>
            </div>
            <button type="button" onClick={onAddExpenseForDate} className="btn bg-white px-3 py-1.5 text-xs text-[var(--color-teal)] shadow-sm">
              <IconPlus className="h-3.5 w-3.5" /> Expense
            </button>
          </div>
          {exps.length > 0 ? (
            <ul className="mt-2 divide-y divide-white">
              {exps.map((expense) => (
                <li key={expense.id} className="flex items-center gap-2 py-1.5">
                  <span className="min-w-0 flex-1 truncate text-xs">{expense.item}</span>
                  <span className="tnum text-xs font-bold">{formatINR(expense.amount)}</span>
                  <button
                    type="button"
                    onClick={() => onDeleteExpense(expense.id)}
                    className="grid h-6 w-6 place-items-center rounded-full text-ink-faint transition hover:bg-white hover:text-[var(--color-brick)]"
                    aria-label={`Delete ${expense.item}`}
                  >
                    <IconTrash className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </section>
    </div>
  );
}

/* Draft keeps the caret stable while typing; commits on change without
   rewriting the input's value from outside. */
function CountInput({ value, label, onCommit }: { value: number; label: string; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(String(value));
  }, [value]);

  return (
    <input
      type="number"
      inputMode="numeric"
      min={0}
      aria-label={`${label} count`}
      value={draft}
      onFocus={(event) => {
        focused.current = true;
        event.target.select();
      }}
      onBlur={() => {
        focused.current = false;
        const parsed = Math.max(0, Math.round(Number(draft) || 0));
        setDraft(String(parsed));
        if (parsed !== value) onCommit(parsed);
      }}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        if (next === "") return onCommit(0);
        const parsed = Number(next);
        if (Number.isFinite(parsed) && parsed >= 0) onCommit(Math.round(parsed));
      }}
      className="tnum h-8 w-12 rounded-full border-0 bg-white text-center text-sm font-extrabold text-ink shadow-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-moss)]/40"
    />
  );
}
