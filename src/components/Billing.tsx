import { useEffect, useMemo, useRef, useState } from "react";
import { MEALS, type AppData, type MonthStats } from "../lib/types";
import {
  categoryTotals,
  dayAmount,
  dayType,
  daysInMonth,
  formatINR,
  formatNumberIN,
  formatShortDate,
  monthExpenses,
  monthLabel,
  sumAmounts,
  toDateKey,
} from "../lib/mess";
import { EmptyState, Segmented, StatusTag } from "./ui";
import { IconChevronDown, IconDownload, IconPrint, IconSheet } from "./icons";

interface Props {
  data: AppData;
  year: number;
  month: number;
  stats: MonthStats;
  selectedDate: string;
  onSelectDate: (dateKey: string) => void;
  onPrintBill: () => void;
  onPrintPnl: () => void;
  /** Renders the same sheet the printer gets, as a downloadable PDF. */
  onDownloadPdf: (withAmounts: boolean) => void;
  /** True while a PDF is being prepared, so the menu can show progress. */
  pdfBusy: boolean;
  onExportCsv: () => void;
  onExportExpensesCsv: () => void;
  onExportBackup: () => void;
}

type RowFilter = "all" | "partial" | "vacation";

export default function Billing({
  data,
  year,
  month,
  stats,
  selectedDate,
  onSelectDate,
  onPrintBill,
  onPrintPnl,
  onDownloadPdf,
  pdfBusy,
  onExportCsv,
  onExportExpensesCsv,
  onExportBackup,
}: Props) {
  const [filter, setFilter] = useState<RowFilter>("all");
  const [showStatement, setShowStatement] = useState(false);
  const [sheetMenu, setSheetMenu] = useState(false);
  const sheetMenuRef = useRef<HTMLDivElement>(null);

  // Close on outside tap / Escape: the menu floats over the table.
  useEffect(() => {
    if (!sheetMenu) return;
    function onPointerDown(event: PointerEvent) {
      if (!sheetMenuRef.current?.contains(event.target as Node)) setSheetMenu(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setSheetMenu(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [sheetMenu]);

  const expenses = useMemo(() => monthExpenses(data, year, month), [data, year, month]);
  const spent = sumAmounts(expenses);
  const surplus = stats.grandTotal - spent;
  const totals = useMemo(() => categoryTotals(expenses), [expenses]);
  const total = daysInMonth(year, month);

  const rows = useMemo(() => {
    const list: Array<{ key: string; type: ReturnType<typeof dayType> }> = [];
    for (let day = 1; day <= total; day++) {
      const key = toDateKey(year, month, day);
      const type = dayType(data.logs[key]);
      if (filter === "partial" && type !== "partial") continue;
      if (filter === "vacation" && type !== "vacation") continue;
      list.push({ key, type });
    }
    return list;
  }, [data.logs, year, month, total, filter]);

  const loggedDays = Object.keys(data.logs).filter((k) => k.startsWith(`${year}-${String(month + 1).padStart(2, "0")}-`)).length;

  return (
    <div className="space-y-4">
      {/* month close */}
      <section className="overflow-hidden rounded-md bg-gradient-to-br from-[#4338ca] via-[#4f46e5] to-[#7c3aed] p-4 text-white shadow-[var(--shadow-m3-3)] sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold text-indigo-200">Month close</p>
            <h2 className="text-lg font-extrabold tracking-tight">{monthLabel(year, month)}</h2>
            <p className="mt-0.5 text-[11px] text-indigo-100">
              {loggedDays} of {total} days recorded
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowStatement((value) => !value)}
              className="btn bg-white/15 px-3.5 py-2 text-xs text-white hover:bg-white/25"
            >
              {showStatement ? "Hide summary" : "Summary sheet"}
            </button>
            <div className="relative" ref={sheetMenuRef}>
              <button
                type="button"
                onClick={() => setSheetMenu((open) => !open)}
                aria-haspopup="menu"
                aria-expanded={sheetMenu}
                disabled={pdfBusy}
                className="btn bg-white px-3.5 py-2 text-xs text-[#4338ca] hover:bg-indigo-50 disabled:opacity-70"
              >
                {pdfBusy ? (
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                ) : (
                  <IconSheet className="h-3.5 w-3.5" />
                )}
                {pdfBusy ? "Preparing PDF" : "Service sheet"}
                <IconChevronDown className="h-3 w-3" />
              </button>

              {sheetMenu ? (
                <div
                  role="menu"
                  aria-label="Service sheet"
                  className="absolute right-0 z-30 mt-1.5 w-64 overflow-hidden rounded-sm border border-[var(--color-rule)] bg-white py-1 text-[var(--color-ink)] shadow-[var(--shadow-m3-2)]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setSheetMenu(false);
                      onPrintBill();
                    }}
                    className="flex w-full items-start gap-2.5 px-3 py-2 text-left text-xs hover:bg-[var(--color-inset)]"
                  >
                    <IconPrint className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4338ca]" />
                    <span>
                      <span className="block font-semibold">Print bill</span>
                      <span className="block text-[11px] text-ink-faint">Send the sheet to a printer.</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setSheetMenu(false);
                      onDownloadPdf(true);
                    }}
                    className="flex w-full items-start gap-2.5 px-3 py-2 text-left text-xs hover:bg-[var(--color-inset)]"
                  >
                    <IconDownload className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4338ca]" />
                    <span>
                      <span className="block font-semibold">PDF · with amounts</span>
                      <span className="block text-[11px] text-ink-faint">Rates, totals and plate charges.</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setSheetMenu(false);
                      onDownloadPdf(false);
                    }}
                    className="flex w-full items-start gap-2.5 px-3 py-2 text-left text-xs hover:bg-[var(--color-inset)]"
                  >
                    <IconDownload className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4338ca]" />
                    <span>
                      <span className="block font-semibold">PDF · without amounts</span>
                      <span className="block text-[11px] text-ink-faint">Plate counts only, no rupee figures.</span>
                    </span>
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {[
            { label: "Mess charges", value: formatINR(stats.grandTotal), tint: "bg-white/12 text-white" },
            { label: "Kitchen costs", value: formatINR(spent), tint: "bg-amber-300/20 text-amber-50" },
            {
              label: surplus >= 0 ? "Retained" : "Overspent",
              value: formatINR(Math.abs(surplus)),
              tint: surplus >= 0 ? "bg-emerald-300/20 text-emerald-50" : "bg-rose-400/25 text-rose-50",
            },
            { label: "Cost / plate", value: stats.totalPlates ? formatINR(spent / stats.totalPlates) : "—", tint: "bg-white/12 text-white" },
          ].map((item) => (
            <div key={item.label} className={`rounded-sm px-3 py-2.5 ${item.tint}`}>
              <p className="text-[10px] font-semibold uppercase tracking-wide opacity-80">{item.label}</p>
              <p className="tnum mt-0.5 text-lg font-extrabold">{item.value}</p>
            </div>
          ))}
        </div>

        {showStatement ? (
          <div className="mt-4 rounded-sm bg-white/95 p-3.5 text-ink">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--color-rule)]">
                  <th scope="col" className="rule-label py-1.5 text-left">
                    Sitting
                  </th>
                  <th scope="col" className="rule-label py-1.5 text-right">
                    Plates
                  </th>
                  <th scope="col" className="rule-label py-1.5 text-right">
                    Rate
                  </th>
                  <th scope="col" className="rule-label py-1.5 text-right">
                    Amount
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-rule)]">
                {MEALS.map((meal) => (
                  <tr key={meal.key}>
                    <td className="py-1.5 text-xs font-medium">{meal.label}</td>
                    <td className="tnum py-1.5 text-right text-xs">{formatNumberIN(stats.mealTotals[meal.key])}</td>
                    <td className="tnum py-1.5 text-right text-xs text-ink-faint">₹{data.settings.rates[meal.key]}</td>
                    <td className="tnum py-1.5 text-right text-xs font-bold">
                      {formatINR(stats.mealTotals[meal.key] * data.settings.rates[meal.key])}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3} className="pt-2 text-right text-xs font-semibold">
                    Subtotal
                  </td>
                  <td className="tnum pt-2 text-right text-xs font-bold">{formatINR(stats.subtotal)}</td>
                </tr>
                {stats.gstPercent > 0 ? (
                  <tr>
                    <td colSpan={3} className="py-1 text-right text-xs text-ink-soft">
                      GST {stats.gstPercent}%
                    </td>
                    <td className="tnum py-1 text-right text-xs">{formatINR(stats.gstAmount)}</td>
                  </tr>
                ) : null}
                <tr>
                  <td colSpan={3} className="border-t border-ink pt-2 text-right text-xs font-extrabold">
                    Payable
                  </td>
                  <td className="tnum border-t border-ink pt-2 text-right text-base font-extrabold text-[var(--color-moss)]">
                    {formatINR(stats.grandTotal)}
                  </td>
                </tr>
              </tfoot>
            </table>

            {totals.length > 0 ? (
              <div className="mt-4">
                <p className="rule-label mb-2">Costs by category</p>
                <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
                  {totals.map(([name, value]) => (
                    <li key={name} className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs text-ink-soft">{name}</span>
                      <span className="tnum text-xs font-bold">{formatINR(value)}</span>
                      <span className="tnum w-9 text-right text-[11px] text-ink-faint">
                        {spent ? Math.round((value / spent) * 100) : 0}%
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* service register */}
      <section className="overflow-hidden rounded-lg bg-white shadow-[var(--shadow-m3-2)]">
        <div className="flex flex-col gap-2 px-4 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-bold">Service register</h2>
            <p className="mt-0.5 text-[11px] text-ink-faint">Select a row to edit that day</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label="Filter register"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "All days" },
                { value: "partial", label: "Partial" },
                { value: "vacation", label: "Vacations" },
              ]}
            />
          </div>
        </div>

        <div className="relative mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="bg-[var(--color-inset)]/70">
                <th scope="col" className="rule-label px-4 py-2">
                  Date
                </th>
                <th scope="col" className="rule-label px-3 py-2">
                  Status
                </th>
                {MEALS.map((meal) => (
                  <th key={meal.key} scope="col" className="rule-label px-2 py-2 text-right">
                    {meal.short}
                  </th>
                ))}
                <th scope="col" className="rule-label hidden px-3 py-2 md:table-cell">
                  Note
                </th>
                <th scope="col" className="rule-label px-4 py-2 text-right">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-rule)]">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <EmptyState
                      title={filter === "all" ? "No days recorded yet" : "Nothing matches this filter"}
                      hint={
                        filter === "all" ? "Open the meal register to log the first day of service." : "Try the All days filter."
                      }
                    />
                  </td>
                </tr>
              ) : (
                rows.map(({ key, type }) => {
                  const log = data.logs[key];
                  const active = key === selectedDate;
                  return (
                    <tr
                      key={key}
                      className={`cursor-pointer transition-colors ${
                        active ? "bg-[var(--color-moss-soft)]/70" : "hover:bg-[var(--color-inset)]/60"
                      }`}
                      onClick={() => onSelectDate(key)}
                    >
                      <td className="tnum whitespace-nowrap px-4 py-2 text-xs font-semibold">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            onSelectDate(key);
                          }}
                          className="text-left hover:underline"
                        >
                          {formatShortDate(key)}
                        </button>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <StatusTag
                          type={type}
                          label={type === "full" ? "Full" : type === "partial" ? "Partial" : type === "vacation" ? "Off" : "Unlogged"}
                        />
                      </td>
                      {MEALS.map((meal) => {
                        const count = log?.status === "vacation" ? 0 : (log?.meals[meal.key] ?? 0);
                        return (
                          <td key={meal.key} className="tnum px-2 py-2 text-right text-xs">
                            {type === "vacation" ? (
                              <span className="text-ink-faint">—</span>
                            ) : count === 0 ? (
                              <span className="rounded-full bg-[var(--color-brass-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[#8a4a0b]">
                                skip
                              </span>
                            ) : (
                              formatNumberIN(count)
                            )}
                          </td>
                        );
                      })}
                      <td className="hidden max-w-[18rem] px-3 py-2 text-xs text-ink-soft md:table-cell">
                        <span className="line-clamp-1" title={log?.note}>
                          {log?.note || <span className="text-ink-faint">—</span>}
                        </span>
                      </td>
                      <td className="tnum whitespace-nowrap px-4 py-2 text-right text-xs font-bold">
                        {formatINR(dayAmount(log, data.settings))}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            <tfoot>
              <tr className="bg-[var(--color-moss-soft)]/60">
                <td colSpan={6} className="px-4 py-2.5 text-xs font-extrabold">
                  {monthLabel(year, month)} total
                </td>
                <td className="hidden px-3 py-2.5 text-[11px] font-semibold text-ink-soft md:table-cell">
                  {formatNumberIN(stats.totalPlates)} plates
                </td>
                <td className="tnum px-4 py-2.5 text-right text-sm font-extrabold text-[var(--color-moss)]">
                  {formatINR(stats.grandTotal)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onExportCsv} className="btn btn-ghost px-3 py-1.5 text-xs">
              <IconDownload className="h-3.5 w-3.5" /> Meals CSV
            </button>
            <button type="button" onClick={onExportExpensesCsv} className="btn btn-ghost px-3 py-1.5 text-xs">
              <IconDownload className="h-3.5 w-3.5" /> Costs CSV
            </button>
            <button type="button" onClick={onPrintPnl} className="btn btn-ghost px-3 py-1.5 text-xs">
              <IconPrint className="h-3.5 w-3.5" /> P&amp;L
            </button>
          </div>
          <button type="button" onClick={onExportBackup} className="btn btn-quiet px-3 py-1.5 text-xs">
            <IconDownload className="h-3.5 w-3.5" /> Backup
          </button>
        </div>
      </section>
    </div>
  );
}
