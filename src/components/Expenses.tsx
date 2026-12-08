import { useMemo, useState, type FormEvent } from "react";
import { EXPENSE_CATEGORIES, PAYMENT_MODES, type AppData, type Expense, type MonthStats } from "../lib/types";
import {
  CATEGORY_COLORS,
  categoryTotals,
  formatINR,
  formatShortDate,
  monthExpenses,
  monthLabel,
  sumAmounts,
} from "../lib/mess";
import { EmptyState } from "./ui";
import { IconSearch, IconTrash } from "./icons";

interface Props {
  data: AppData;
  year: number;
  month: number;
  stats: MonthStats;
  initialDate: string;
  onAdd: (expense: Omit<Expense, "id">) => void;
  onDelete: (id: string) => void;
  onPrint: () => void;
  onExportCsv: () => void;
  /** How many campuses are open. More than one means the costs are shared. */
  campusCount: number;
}

type Filter = "all" | string;

export default function Expenses({
  data,
  year,
  month,
  stats,
  initialDate,
  onAdd,
  onDelete,
  onPrint,
  onExportCsv,
  campusCount,
}: Props) {
  const [date, setDate] = useState(initialDate);
  const [category, setCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
  const [item, setItem] = useState("");
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<string>(PAYMENT_MODES[0]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState<string | null>(null);

  const monthList = useMemo(() => monthExpenses(data, year, month), [data, year, month]);
  const spent = sumAmounts(monthList);
  const totals = useMemo(() => categoryTotals(monthList), [monthList]);
  const top = totals[0];

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return monthList.filter((expense) => {
      if (filter !== "all" && expense.category !== filter) return false;
      if (!needle) return true;
      return `${expense.item} ${expense.category} ${expense.paymentMode}`.toLowerCase().includes(needle);
    });
  }, [monthList, filter, query]);
  const visibleTotal = sumAmounts(visible);

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = Number(amount);
    if (!date) return setError("Choose a date.");
    if (!item.trim()) return setError("Describe what was bought.");
    if (!Number.isFinite(parsed) || parsed <= 0) return setError("Enter an amount greater than zero.");
    setError(null);
    onAdd({ date, category, item: item.trim(), amount: Math.round(parsed), paymentMode: mode });
    setItem("");
    setAmount("");
  }

  return (
    <div className="space-y-4">
      <div className="grid items-start gap-4 lg:grid-cols-[21rem_1fr]">
        {/* ------------- entry form ------------- */}
        <section className="overflow-hidden rounded-md bg-gradient-to-br from-[#0f766e] to-[#0d9488] p-0.5 shadow-[var(--shadow-m3-2)]">
          <div className="rounded-[18px] bg-white p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">Book an expense</h2>
              <span className="grid h-7 w-7 place-items-center rounded-full bg-[var(--color-teal-soft)] text-sm font-extrabold text-[var(--color-teal)]">
                ₹
              </span>
            </div>
            <form onSubmit={submit} className="mt-3 space-y-2.5" noValidate>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="exp-date" className="rule-label mb-1 block">
                    Date
                  </label>
                  <input
                    id="exp-date"
                    type="date"
                    required
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                    className="field"
                  />
                </div>
                <div>
                  <label htmlFor="exp-amount" className="rule-label mb-1 block">
                    Amount ₹
                  </label>
                  <input
                    id="exp-amount"
                    type="number"
                    min={1}
                    inputMode="numeric"
                    placeholder="2500"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    className="field tnum font-bold"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="exp-category" className="rule-label mb-1 block">
                  Category
                </label>
                <select id="exp-category" value={category} onChange={(event) => setCategory(event.target.value)} className="field">
                  {EXPENSE_CATEGORIES.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="exp-item" className="rule-label mb-1 block">
                  Item or vendor
                </label>
                <input
                  id="exp-item"
                  type="text"
                  placeholder="50 kg rice, fresh vegetables, 2 LPG"
                  value={item}
                  onChange={(event) => setItem(event.target.value)}
                  className="field"
                />
              </div>

              <div>
                <label htmlFor="exp-mode" className="rule-label mb-1 block">
                  Paid by
                </label>
                <select id="exp-mode" value={mode} onChange={(event) => setMode(event.target.value)} className="field">
                  {PAYMENT_MODES.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>

              {error ? (
                <p role="alert" className="rounded-xs bg-[var(--color-brick-soft)] px-3 py-2 text-xs font-medium text-[var(--color-brick)]">
                  {error}
                </p>
              ) : null}

              <button type="submit" className="btn w-full bg-[var(--color-teal)] py-2.5 text-white shadow-[0_3px_10px_rgba(15,118,110,0.3)] hover:bg-[#0b655e]">
                Save expense
              </button>
            </form>
          </div>
        </section>

        {/* ------------- distribution ------------- */}
        <section className="overflow-hidden rounded-lg bg-white shadow-[var(--shadow-m3-2)]">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
            <div>
              <h2 className="text-sm font-bold">Where the money went</h2>
              <p className="mt-0.5 text-[11px] text-ink-faint">{monthLabel(year, month)}</p>
            </div>
            <p className="tnum text-xl font-extrabold text-[var(--color-brick)]">{formatINR(spent)}</p>
          </div>

          {campusCount > 1 ? (
            <div className="mx-4 mt-3 rounded-lg bg-[var(--color-moss-soft)]/70 px-3 py-2">
              <p className="text-[11px] font-semibold leading-relaxed text-[#3f35c9]">
                One kitchen, one ledger — shared by all {campusCount} campuses. A sack of rice booked once is counted
                once, and every campus shows the same total.
              </p>
            </div>
          ) : null}

          {totals.length === 0 ? (
            <EmptyState title="No kitchen entries yet" hint="Book an expense on the left and it will show here." />
          ) : (
            <div className="px-4 py-3">
              <div className="mb-3 flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-[var(--color-inset)]" aria-hidden>
                {totals.map(([name, value]) => (
                  <span
                    key={name}
                    className={`${CATEGORY_COLORS[name] ?? "bg-slate-500"} h-full`}
                    style={{ width: `${(value / spent) * 100}%` }}
                  />
                ))}
              </div>
              <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                {totals.map(([name, value]) => (
                  <li key={name} className="flex items-center gap-2">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${CATEGORY_COLORS[name] ?? "bg-slate-500"}`} />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink-soft">{name}</span>
                    <span className="tnum shrink-0 text-xs font-bold">{formatINR(value)}</span>
                    <span className="tnum w-9 shrink-0 text-right text-[11px] text-ink-faint">
                      {Math.round((value / spent) * 100)}%
                    </span>
                  </li>
                ))}
              </ul>

              <div className="mt-4 grid grid-cols-3 gap-2">
                {[
                  ["Entries", String(monthList.length), "bg-[var(--color-moss-soft)]"],
                  ["Largest", top ? formatINR(top[1]) : "—", "bg-[var(--color-brass-soft)]"],
                  ["Spend / plate", stats.totalPlates > 0 ? formatINR(spent / stats.totalPlates) : "—", "bg-[var(--color-sky-soft)]"],
                ].map(([label, value, tint]) => (
                  <div key={label} className={`rounded-sm px-2 py-2 text-center ${tint}`}>
                    <p className="text-[10px] font-semibold text-ink-soft">{label}</p>
                    <p className="tnum truncate text-sm font-extrabold">{value}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* ------------- ledger table ------------- */}
      <section className="overflow-hidden rounded-lg bg-white shadow-[var(--shadow-m3-2)]">
        <div className="flex flex-col gap-2.5 px-4 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-baseline gap-2">
            <h2 className="text-sm font-bold">Expense ledger</h2>
            <span className="tnum rounded-full bg-[var(--color-inset)] px-2 py-0.5 text-[11px] font-semibold text-ink-soft">
              {visible.length} of {monthList.length}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <span className="sr-only">Search expenses</span>
              <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search"
                className="field w-36 rounded-full py-1.5 pl-8 text-xs sm:w-44"
              />
            </label>
            <button type="button" onClick={onExportCsv} className="btn btn-ghost px-3 py-1.5 text-xs">
              CSV
            </button>
            <button type="button" onClick={onPrint} className="btn btn-primary px-3.5 py-1.5 text-xs">
              Print P&amp;L
            </button>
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
                  Category
                </th>
                <th scope="col" className="rule-label px-3 py-2">
                  Item
                </th>
                <th scope="col" className="rule-label hidden px-3 py-2 sm:table-cell">
                  Paid by
                </th>
                <th scope="col" className="rule-label px-4 py-2 text-right">
                  Amount
                </th>
                <th scope="col" className="px-2 py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-rule)]">
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <EmptyState
                      title={monthList.length === 0 ? "Nothing booked this month" : "No entries match your filters"}
                      hint={monthList.length === 0 ? "Use the form above to record the first purchase." : undefined}
                    />
                  </td>
                </tr>
              ) : (
                visible.map((expense) => (
                  <tr key={expense.id} className="transition hover:bg-[var(--color-inset)]/50">
                    <td className="tnum whitespace-nowrap px-4 py-2 text-xs text-ink-soft">{formatShortDate(expense.date)}</td>
                    <td className="px-3 py-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium">
                        <span className={`h-2 w-2 rounded-full ${CATEGORY_COLORS[expense.category] ?? "bg-slate-500"}`} />
                        {expense.category}
                      </span>
                    </td>
                    <td className="max-w-[16rem] px-3 py-2 text-xs">
                      <span className="line-clamp-1">{expense.item}</span>
                    </td>
                    <td className="hidden px-3 py-2 text-xs text-ink-faint sm:table-cell">{expense.paymentMode}</td>
                    <td className="tnum whitespace-nowrap px-4 py-2 text-right text-xs font-bold text-[var(--color-brick)]">
                      {formatINR(expense.amount)}
                    </td>
                    <td className="px-2 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => onDelete(expense.id)}
                        className="grid h-7 w-7 place-items-center rounded-full text-ink-faint transition hover:bg-[var(--color-brick-soft)] hover:text-[var(--color-brick)]"
                        aria-label={`Delete ${expense.item}`}
                      >
                        <IconTrash className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {visible.length > 0 ? (
              <tfoot>
                <tr className="bg-[var(--color-moss-soft)]/60">
                  <td colSpan={4} className="px-4 py-2.5 text-xs font-bold">
                    {filter === "all" && !query ? "Month total" : "Filtered total"}
                  </td>
                  <td className="tnum px-4 py-2.5 text-right text-sm font-extrabold">{formatINR(visibleTotal)}</td>
                  <td />
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>

        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <select
            aria-label="Filter by category"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            className="field w-auto rounded-full py-1.5 text-xs"
          >
            <option value="all">Every category</option>
            {EXPENSE_CATEGORIES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          {filter !== "all" || query ? (
            <button
              type="button"
              onClick={() => {
                setFilter("all");
                setQuery("");
              }}
              className="btn btn-quiet px-3 py-1 text-xs"
            >
              Clear filters
            </button>
          ) : null}
          <span className="tnum ml-auto text-[11px] font-medium text-ink-faint">Showing {visible.length} entries</span>
        </div>
      </section>
    </div>
  );
}
