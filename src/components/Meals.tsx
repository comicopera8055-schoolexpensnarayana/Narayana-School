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
  monthLabel,
  parseDateKey,
  sumAmounts,
  toDateKey,
} from "../lib/mess";
import { StatusTag } from "./ui";
import { IconChevronLeft, IconChevronRight, IconPlus, IconTrash } from "./icons";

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
  onShiftMonth: (delta: number) => void;
  todayKey: string;
}

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];

const PILL_STYLES = {
  full: "ios-pill-green",
  partial: "ios-pill-amber",
  vacation: "ios-pill-red",
  unlogged: "",
} as const;

const MEAL_ICONS = ["☕", "🍚", "🫖", "🍛"] as const;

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
  onShiftMonth,
  todayKey,
}: Props) {
  const log = data.logs[selectedDate];
  const type = dayType(log);
  const firstWeekday = new Date(year, month, 1).getDay();
  const total = daysInMonth(year, month);
  const exps = dayExpenses(data, selectedDate);
  const defaultStudents = data.settings.defaultStudents;
  const selectedMonthIsViewing = selectedDate.startsWith(`${year}-${String(month + 1).padStart(2, "0")}-`);

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[1.05fr_1fr]">
      {/* ---------------- month calendar ---------------- */}
      <section className="overflow-hidden rounded-[22px] bg-white shadow-[var(--shadow-m3-2)]">
        <header className="flex items-center justify-between gap-2 px-4 pb-2 pt-3.5">
          <button
            type="button"
            onClick={() => onShiftMonth(-1)}
            aria-label="Previous month"
            className="grid h-8 w-8 place-items-center rounded-full text-[var(--color-ios-red)] transition active:bg-black/5"
          >
            <IconChevronLeft className="h-4.5 w-4.5" />
          </button>
          <div className="min-w-0 text-center">
            <h2 className="truncate text-[17px] font-bold tracking-[-0.02em]">{monthLabel(year, month)}</h2>
            <p className="text-[11px] font-medium text-ink-faint">
              {selectedMonthIsViewing ? formatDisplayDate(selectedDate) : "Tap a day to edit it"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onShiftMonth(1)}
            aria-label="Next month"
            className="grid h-8 w-8 place-items-center rounded-full text-[var(--color-ios-red)] transition active:bg-black/5"
          >
            <IconChevronRight className="h-4.5 w-4.5" />
          </button>
        </header>

        <div className="grid grid-cols-7 border-b border-[var(--color-ios-sep)] px-2 pb-1.5">
          {WEEKDAYS.map((day, index) => (
            <div
              key={`${day}-${index}`}
              className="text-center text-[10px] font-semibold uppercase tracking-wide text-ink-faint"
              aria-hidden
            >
              {day}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-y-1 px-2 pb-2 pt-1.5">
          {Array.from({ length: firstWeekday }).map((_, index) => (
            <div key={`blank-${index}`} aria-hidden />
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
            const weekday = parseDateKey(key).getDay();

            return (
              <button
                key={key}
                type="button"
                data-day={key}
                data-today={isToday}
                onClick={() => onSelectDate(key)}
                aria-pressed={selected}
                aria-label={`${parseDateKey(key).toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "long",
                  weekday: "long",
                })}: ${dayKind === "unlogged" ? "not logged" : dayKind}${
                  dayKind === "full" || dayKind === "partial" ? `, ${plates} plates` : ""
                }`}
                className="ios-day pb-1.5"
              >
                <span className={`ios-day-num ${!selected && weekday === 0 ? "text-[var(--color-ios-red)]" : ""}`}>
                  {day}
                </span>
                {dayKind === "unlogged" ? (
                  <span className="h-[13px]" aria-hidden />
                ) : (
                  <span className={`ios-pill ${PILL_STYLES[dayKind]}`}>
                    {dayKind === "vacation" ? "Off" : `${formatNumberIN(plates)}p`}
                  </span>
                )}
                {note ? (
                  <span className="absolute right-1 top-1 h-1 w-1 rounded-full bg-[var(--color-ios-gray)]" aria-hidden />
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--color-ios-sep)] px-4 py-2.5 text-[11px] font-medium text-ink-faint">
          {(
            [
              ["full", "All four"],
              ["partial", "Partial"],
              ["vacation", "Vacation"],
              ["unlogged", "Not logged"],
            ] as const
          ).map(([kind, label]) => (
            <span key={kind} className="inline-flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${PILL_STYLES[kind] || "bg-[var(--color-ios-gray-2)]"}`} />
              {label}
            </span>
          ))}
        </div>
      </section>

      {/* ---------------- day sheet ---------------- */}
      <div className="space-y-3">
        <section className="overflow-hidden rounded-[22px] bg-white shadow-[var(--shadow-m3-2)]">
          <div className="flex items-start justify-between gap-3 px-4 pb-2.5 pt-4">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-ink-faint">Selected</p>
              <h2 className="mt-0.5 truncate text-[19px] font-bold tracking-[-0.02em]">{formatDisplayDate(selectedDate)}</h2>
              <p className="tnum mt-0.5 text-[11px] font-medium text-ink-faint">
                {formatNumberIN(dayPlates(log))} plates · {formatINR(dayAmount(log, data.settings))}
              </p>
            </div>
            <StatusTag
              type={type}
              label={type === "unlogged" ? "Unlogged" : type === "vacation" ? "Vacation" : type === "full" ? "All four" : "Partial"}
            />
          </div>

          <div className="flex gap-2 px-4 pb-3">
            <button
              type="button"
              onClick={() =>
                onSetDay(selectedDate, {
                  status: "active",
                  meals: {
                    breakfast: defaultStudents,
                    lunch: defaultStudents,
                    hitea: defaultStudents,
                    dinner: defaultStudents,
                  },
                  note: data.logs[selectedDate]?.note ?? "",
                })
              }
              className="flex-1 rounded-full bg-[var(--color-ios-green)] px-3 py-2.5 text-[12.5px] font-semibold text-white shadow-[0_2px_6px_rgba(52,199,89,0.3)] transition active:scale-[0.97]"
            >
              Serve all ({defaultStudents})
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
              className="flex-1 rounded-full bg-[var(--color-ios-group)] px-3 py-2.5 text-[12.5px] font-semibold text-[var(--color-ios-red)] transition active:scale-[0.97]"
            >
              Vacation
            </button>
            <button
              type="button"
              onClick={() => onSetDay(selectedDate, null)}
              disabled={!log}
              className="flex-1 rounded-full bg-[var(--color-ios-group)] px-3 py-2.5 text-[12.5px] font-semibold text-[var(--color-ink-soft)] transition active:scale-[0.97] disabled:opacity-40"
            >
              Clear
            </button>
          </div>

          <div className="px-4 pb-1">
            <p className="px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">Meals served</p>
            <div className="ios-group border border-[var(--color-ios-sep)]">
              {MEALS.map((meal, index) => {
                const count = log && log.status !== "vacation" ? log.meals[meal.key] : 0;
                const served = count > 0;
                return (
                  <div key={meal.key} className="ios-row">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--color-ios-group)] text-[15px]" aria-hidden>
                      {MEAL_ICONS[index]}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14.5px] font-medium leading-tight">{meal.label}</p>
                      <p className="tnum text-[11px] font-normal text-ink-faint">
                        {formatINR(data.settings.rates[meal.key])}/plate
                        {served ? ` · ${formatINR(count * data.settings.rates[meal.key])}` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={served}
                      aria-label={`${meal.label} served`}
                      onClick={() => onSetMeal(selectedDate, meal.key, served ? 0 : defaultStudents)}
                      className="ios-switch"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="px-4 pb-1 pt-3">
            <p className="px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">Plate counts</p>
            <div className="ios-group border border-[var(--color-ios-sep)]">
              {MEALS.map((meal) => {
                const count = log && log.status !== "vacation" ? log.meals[meal.key] : 0;
                return (
                  <div key={meal.key} className="ios-row">
                    <p className="min-w-0 flex-1 truncate text-[14px] font-medium">{meal.label}</p>
                    <div className="ios-stepper">
                      <button
                        type="button"
                        onClick={() => onSetMeal(selectedDate, meal.key, Math.max(0, count - 5))}
                        disabled={count === 0}
                        aria-label={`Remove five from ${meal.label}`}
                      >
                        −
                      </button>
                      <CountInput
                        value={count}
                        label={`${meal.label} plates`}
                        onCommit={(value) => onSetMeal(selectedDate, meal.key, value)}
                      />
                      <button
                        type="button"
                        onClick={() => onSetMeal(selectedDate, meal.key, count + 5)}
                        aria-label={`Add five to ${meal.label}`}
                      >
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="px-4 pb-4 pt-3">
            <label htmlFor="day-note" className="mb-1.5 block px-1 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">
              Daily note
            </label>
            <input
              id="day-note"
              type="text"
              className="field"
              placeholder="e.g. Field trip — no lunch served"
              value={log?.note ?? ""}
              onChange={(event) => onSetNote(selectedDate, event.target.value)}
            />
          </div>
        </section>

        <section className="overflow-hidden rounded-[22px] bg-white shadow-[var(--shadow-m3-1)]">
          <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-3.5">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-ink-faint">Day's expenses</p>
              <p className="tnum text-[15px] font-bold text-[var(--color-brick)]">
                {formatINR(sumAmounts(exps))}
                <span className="ml-1.5 text-[11px] font-medium text-ink-faint">
                  {exps.length} item{exps.length === 1 ? "" : "s"}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={onAddExpenseForDate}
              className="btn bg-[var(--color-ios-group)] px-3 py-1.5 text-[12px] text-[var(--color-ios-red)]"
            >
              <IconPlus className="h-3.5 w-3.5" /> Expense
            </button>
          </div>
          {exps.length > 0 ? (
            <div className="ios-group mx-4 mb-4 border border-[var(--color-ios-sep)]">
              {exps.map((expense) => (
                <div key={expense.id} className="ios-row">
                  <span className="min-w-0 flex-1 truncate text-[13.5px]">{expense.item}</span>
                  <span className="tnum text-[13.5px] font-semibold">{formatINR(expense.amount)}</span>
                  <button
                    type="button"
                    onClick={() => onDeleteExpense(expense.id)}
                    className="grid h-7 w-7 place-items-center rounded-full text-ink-faint transition active:bg-black/5"
                    aria-label={`Delete ${expense.item}`}
                  >
                    <IconTrash className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="px-5 pb-4 text-[12.5px] text-ink-faint">Nothing booked on this day yet.</p>
          )}
        </section>
      </div>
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
      className="tnum w-11 border-x border-[var(--color-ios-sep)] bg-white text-center text-[14px] font-semibold text-ink focus:outline-none focus:ring-2 focus:ring-[var(--color-ios-red)]/30"
    />
  );
}
