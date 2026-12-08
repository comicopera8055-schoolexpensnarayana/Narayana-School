import { useMemo } from "react";
import type { AppData, MonthStats, Page } from "../lib/types";
import { MEALS } from "../lib/types";
import {
  categoryTotals,
  dayType,
  daysInMonth,
  formatINR,
  formatNumberIN,
  formatShortDate,
  monthExpenses,
  sumAmounts,
  toDateKey,
} from "../lib/mess";
import { StatusTag } from "./ui";
import { IconAlert, IconBilling, IconCalendar, IconExpenses, IconMeals, IconPlus, IconTrophy } from "./icons";

interface Props {
  data: AppData;
  year: number;
  month: number;
  stats: MonthStats;
  onNavigate: (page: Page) => void;
  onSelectDate: (dateKey: string) => void;
  onServeAll: () => void;
  onOpenVacation: () => void;
  todayKey: string;
  /**
   * True when more than one campus is open. Costs and surplus are shared, so a
   * single campus must never imply it earned a surplus on its own; it shows
   * what it owes instead, and the shared figures live once in Expenses.
   */
  sharedFinance: boolean;
  campusName: string;
}

export default function Overview({
  data,
  year,
  month,
  stats,
  onNavigate,
  onSelectDate,
  onServeAll,
  onOpenVacation,
  todayKey,
  sharedFinance,
  campusName,
}: Props) {
  const expenses = useMemo(() => monthExpenses(data, year, month), [data, year, month]);
  const spent = sumAmounts(expenses);
  const totals = useMemo(() => categoryTotals(expenses), [expenses]);
  const surplus = stats.grandTotal - spent;
  const margin = stats.grandTotal > 0 ? (surplus / stats.grandTotal) * 100 : 0;
  const avgPerDay = stats.activeDays > 0 ? spent / stats.activeDays : 0;
  const avgBillPerDay = stats.activeDays > 0 ? stats.grandTotal / stats.activeDays : 0;

  const todayLog = data.logs[todayKey];
  const todayInView = todayKey.startsWith(`${year}-${String(month + 1).padStart(2, "0")}`);
  const todayType = dayType(todayLog);

  const unloggedPast = useMemo(() => {
    const total = daysInMonth(year, month);
    const list: string[] = [];
    for (let day = 1; day <= total; day++) {
      const key = toDateKey(year, month, day);
      if (key > todayKey) break;
      if (!data.logs[key]) list.push(key);
    }
    return list;
  }, [data.logs, year, month, todayKey]);

  return (
    <div className="space-y-4">
      {/* ---------------- action pills ---------------- */}
      <div className="flex flex-wrap gap-2.5">
        <button
          type="button"
          onClick={() => onSelectDate(todayKey)}
          className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-br from-[#5b52f0] to-[#4338ca] px-4 py-2.5 text-[13px] font-bold text-white shadow-[0_4px_14px_-2px_rgba(79,70,229,0.45)] transition active:scale-[0.97]"
        >
          <IconPlus className="h-4 w-4" /> Log Today's Meal
        </button>
        <button
          type="button"
          onClick={onOpenVacation}
          className="inline-flex items-center rounded-full bg-[var(--color-brick-soft)] px-4 py-2.5 text-[13px] font-bold text-[var(--color-brick)] transition active:scale-[0.97]"
        >
          Mark Vacation
        </button>
      </div>

      {/* ---------------- revenue hero ---------------- */}
      <section className="relative overflow-hidden rounded-lg bg-gradient-to-br from-[#5b52f0] via-[#4f46e5] to-[#7c3aed] p-4 text-white shadow-[var(--shadow-m3-3)]">
        <div aria-hidden className="pointer-events-none absolute -right-14 -top-16 h-44 w-44 rounded-full bg-white/10 blur-2xl" />
        <div className="relative">
          <span className="inline-block rounded-full bg-white/15 px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em]">
            {sharedFinance ? `Amount payable · ${campusName}` : "Monthly billable revenue"}
          </span>
          <p className="tnum mt-3 text-[2.4rem] font-extrabold leading-none tracking-tight sm:text-[2.75rem]">
            {formatINR(stats.grandTotal)}
          </p>
          <p className="mt-2 text-xs font-medium text-indigo-100">
            Subtotal {formatINR(stats.subtotal)} (GST {stats.gstPercent}%)
          </p>

          <div className="mt-4 grid grid-cols-2 gap-2.5">
            {sharedFinance ? (
              <>
                <div className="rounded-md border border-white/15 bg-white/12 p-3 backdrop-blur-sm">
                  <p className="text-[10px] font-bold uppercase leading-tight tracking-[0.06em] text-indigo-100">
                    Days logged
                  </p>
                  <p className="tnum mt-1.5 text-xl font-extrabold">{stats.activeDays}</p>
                  <p className="mt-0.5 text-[11px] text-indigo-100/80">of {stats.daysInMonth} in this month</p>
                </div>
                <div className="rounded-md border border-white/15 bg-white/12 p-3 backdrop-blur-sm">
                  <p className="text-[10px] font-bold uppercase leading-tight tracking-[0.06em] text-indigo-100">
                    Average bill / day
                  </p>
                  <p className="tnum mt-1.5 text-xl font-extrabold">{formatINR(Math.round(avgBillPerDay))}</p>
                  <p className="mt-0.5 text-[11px] text-indigo-100/80">Excludes shared costs</p>
                </div>
              </>
            ) : (
              <>
                <div className="rounded-md border border-white/15 bg-white/12 p-3 backdrop-blur-sm">
                  <p className="text-[10px] font-bold uppercase leading-tight tracking-[0.06em] text-indigo-100">
                    Total expenses
                  </p>
                  <p className="tnum mt-1.5 text-xl font-extrabold">{formatINR(spent)}</p>
                  <p className="mt-0.5 text-[11px] text-indigo-100/80">
                    {expenses.length} entr{expenses.length === 1 ? "y" : "ies"}
                  </p>
                </div>
                <div className="rounded-md border border-white/15 bg-white/12 p-3 backdrop-blur-sm">
                  <div className="flex items-start justify-between gap-1">
                    <p className="text-[10px] font-bold uppercase leading-tight tracking-[0.06em] text-indigo-100">
                      Net surplus
                    </p>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-bold ${
                        surplus >= 0 ? "bg-emerald-400/30 text-emerald-50" : "bg-rose-400/35 text-rose-50"
                      }`}
                    >
                      {surplus >= 0 ? "Profit" : "Loss"}
                    </span>
                  </div>
                  <p className="tnum mt-1.5 text-xl font-extrabold">
                    {surplus < 0 ? "−" : ""}
                    {formatINR(Math.abs(surplus))}
                  </p>
                  <p className="mt-0.5 text-[11px] text-indigo-100/80">Margin: {margin.toFixed(1)}%</p>
                </div>
              </>
            )}
          </div>
          {sharedFinance ? (
            <p className="mt-2.5 text-[11px] leading-relaxed text-indigo-100/85">
              Kitchen costs and surplus are shared by every campus, so they appear once in Expenses.
            </p>
          ) : null}
        </div>
      </section>

      {/* ---------------- stacked metric cards ---------------- */}
      <div className="space-y-3">
        <MetricCard
          label="Service days"
          icon={<IconMeals className="h-4 w-4" />}
          tint="bg-[var(--color-teal-soft)] text-[#0b5c58]"
          value={
            <div className="flex items-baseline gap-2">
              <span className="tnum text-3xl font-extrabold leading-none">{stats.activeDays}</span>
              <span className="text-sm font-bold text-[#0b5c58]">Active</span>
              <span className="text-ink-faint">•</span>
              <span className="tnum text-3xl font-extrabold leading-none text-[var(--color-brick)]">{stats.vacationDays}</span>
              <span className="text-sm font-bold text-[var(--color-brick)]">Off</span>
            </div>
          }
          meta={`${stats.unloggedDays} day${stats.unloggedDays === 1 ? "" : "s"} not logged yet`}
          onClick={() => onNavigate("meals")}
        />

        <MetricCard
          label="Plates served"
          icon={<IconTrophy className="h-4 w-4" />}
          tint="bg-[var(--color-moss-soft)] text-[#4338ca]"
          value={<span className="tnum text-3xl font-extrabold leading-none">{formatNumberIN(stats.totalPlates)}</span>}
          meta={
            <span className="flex flex-wrap gap-x-3">
              {MEALS.map((meal) => (
                <span key={meal.key} className="tnum font-semibold">
                  {meal.short}: {formatNumberIN(stats.mealTotals[meal.key])}
                </span>
              ))}
            </span>
          }
        />

        <MetricCard
          label="Skipped sessions"
          icon={<IconAlert className="h-4 w-4" />}
          tint="bg-[var(--color-brass-soft)] text-[#92400e]"
          value={
            <div className="flex items-baseline gap-1.5">
              <span className="tnum text-3xl font-extrabold leading-none text-[#c2410c]">{stats.skippedSessions}</span>
              <span className="text-sm font-semibold text-ink-soft">sessions</span>
            </div>
          }
          meta={`Across ${stats.partialDays} partial day${stats.partialDays === 1 ? "" : "s"}`}
        />

        {sharedFinance ? (
          <MetricCard
            label="Per plate"
            icon={<IconMeals className="h-4 w-4" />}
            tint="bg-[var(--color-teal-soft)] text-[#0f766e]"
            value={
              <span className="tnum text-3xl font-extrabold leading-none">
                {formatINR(stats.totalPlates > 0 ? stats.grandTotal / stats.totalPlates : 0)}
              </span>
            }
            meta={`${formatNumberIN(stats.totalPlates)} plates this month`}
          />
        ) : (
          <MetricCard
            label="Avg expense / day"
            icon={<IconExpenses className="h-4 w-4" />}
            tint="bg-[var(--color-teal-soft)] text-[#0f766e]"
            value={<span className="tnum text-3xl font-extrabold leading-none">{formatINR(avgPerDay)}</span>}
            meta={totals.length > 0 ? `Top: ${totals[0][0]}` : "No expenses booked yet"}
          />
        )}
      </div>

      {/* ---------------- today strip ---------------- */}
      <section className="rounded-lg bg-white p-4 shadow-[var(--shadow-m3-2)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--color-moss)]">
              {todayInView ? "Today" : "Reviewing another month"}
            </p>
            <h2 className="text-sm font-extrabold">{formatShortDate(todayKey)}</h2>
          </div>
          {todayInView ? (
            <StatusTag
              type={todayType}
              label={todayType === "unlogged" ? "Not logged" : todayType === "vacation" ? "Vacation" : todayType === "full" ? "All four" : "Partial"}
            />
          ) : (
            <button type="button" onClick={() => onSelectDate(todayKey)} className="rounded-full bg-[var(--color-moss-soft)] px-3 py-1.5 text-xs font-bold text-[#3f35c9]">
              Open today
            </button>
          )}
        </div>

        {todayInView ? (
          todayType === "unlogged" ? (
            <button
              type="button"
              onClick={onServeAll}
              className="mt-3 flex w-full items-center gap-3 rounded-md bg-[var(--color-moss-soft)]/70 px-3.5 py-3 text-left transition active:scale-[0.99]"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--color-moss)] text-white">
                <IconPlus className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-bold text-[#3f35c9]">Log all four meals</span>
                <span className="block text-[11px] text-[#5b55a8]">
                  {data.settings.defaultStudents} plates each · adjust after serving
                </span>
              </span>
            </button>
          ) : (
            <div className="mt-3 grid grid-cols-4 gap-2">
              {MEALS.map((meal) => {
                const count = todayLog?.status === "vacation" ? 0 : todayLog?.meals[meal.key] || 0;
                return (
                  <div key={meal.key} className={`rounded-sm py-2 text-center ${count > 0 ? "bg-[var(--color-moss-soft)]" : "bg-[#f3f5fc]"}`}>
                    <p className="text-[10px] font-bold text-ink-soft">{meal.short}</p>
                    <p className={`tnum text-base font-extrabold ${count > 0 ? "text-[#4338ca]" : "text-ink-faint"}`}>
                      {count > 0 ? formatNumberIN(count) : "—"}
                    </p>
                  </div>
                );
              })}
            </div>
          )
        ) : null}

        {unloggedPast.length > 0 ? (
          <button
            type="button"
            onClick={() => onSelectDate(unloggedPast[0])}
            className="mt-3 flex w-full items-center gap-2.5 rounded-md bg-[var(--color-brass-soft)] px-3 py-2.5 text-left transition active:scale-[0.99]"
          >
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#f6d8b4] text-[var(--color-brass)]">
              <IconAlert className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-bold text-[#8a4a0b]">
                {stats.unloggedDays > 0
                  ? `${stats.unloggedDays} day${stats.unloggedDays === 1 ? "" : "s"} not logged`
                  : "All days logged"}
              </span>
              <span className="block truncate text-[11px] text-[#8a4a0b]">Start with {formatShortDate(unloggedPast[0])}</span>
            </span>
          </button>
        ) : null}
      </section>

      {/* ---------------- shortcut grid ---------------- */}
      <div className="grid grid-cols-2 gap-3">
        {[
          {
            label: "Meal Calendar",
            hint: "Mark daily sittings",
            icon: <IconCalendar className="h-5 w-5" />,
            tint: "bg-[var(--color-moss-soft)] text-[#4338ca]",
            run: () => onNavigate("meals"),
          },
          {
            label: "Add Expense",
            hint: "Record purchases",
            icon: <IconExpenses className="h-5 w-5" />,
            tint: "bg-[var(--color-moss-soft)] text-[#4338ca]",
            run: () => onNavigate("expenses"),
          },
          {
            label: "Monthly Bill",
            hint: "View & print invoice",
            icon: <IconBilling className="h-5 w-5" />,
            tint: "bg-[var(--color-moss-soft)] text-[#4338ca]",
            run: () => onNavigate("billing"),
          },
          {
            label: "Mark Vacation",
            hint: "Holidays & off days",
            icon: <IconCalendar className="h-5 w-5" />,
            tint: "bg-[var(--color-moss-soft)] text-[#4338ca]",
            run: onOpenVacation,
          },
        ].map((tile) => (
          <button
            key={tile.label}
            type="button"
            onClick={tile.run}
            className="rounded-lg bg-white p-4 text-left shadow-[var(--shadow-m3-1)] transition active:scale-[0.97] hover:shadow-[var(--shadow-m3-2)]"
          >
            <span className={`grid h-11 w-11 place-items-center rounded-full ${tile.tint}`}>{tile.icon}</span>
            <p className="mt-3 text-sm font-extrabold leading-tight">{tile.label}</p>
            <p className="mt-0.5 text-[11px] leading-snug text-ink-faint">{tile.hint}</p>
          </button>
        ))}
      </div>
    </div>
  );
}

function MetricCard({
  label,
  icon,
  tint,
  value,
  meta,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  tint: string;
  value: React.ReactNode;
  meta: React.ReactNode;
  onClick?: () => void;
}) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] font-semibold text-ink-soft">{label}</p>
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${tint}`}>{icon}</span>
      </div>
      <div className="mt-3">{value}</div>
      <div className="mt-2 text-xs text-ink-faint">{meta}</div>
    </>
  );

  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className="w-full rounded-lg bg-white px-4 py-4 text-left shadow-[var(--shadow-m3-1)] transition active:scale-[0.99] hover:shadow-[var(--shadow-m3-2)]"
    >
      {body}
    </button>
  ) : (
    <div className="rounded-lg bg-white px-4 py-4 shadow-[var(--shadow-m3-1)]">{body}</div>
  );
}
