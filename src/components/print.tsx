import type { AppData, MonthStats } from "../lib/types";
import { MEALS } from "../lib/types";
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

const cell = "border border-[#bbb] px-1.5 py-1 align-top";
const head = "border border-[#bbb] bg-[#eceae0] px-1.5 py-1 text-left font-semibold";

function Letterhead({ title, subtitle, settings }: { title: string; subtitle: string; settings: AppData["settings"] }) {
  return (
    <header className="mb-4 flex items-start justify-between border-b-2 border-[#15231c] pb-3">
      <div>
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#555]">{title}</p>
        <h1 className="mt-0.5 text-[20px] font-semibold leading-tight">{settings.clientName}</h1>
        <p className="mt-0.5 text-[11px] text-[#444]">{subtitle}</p>
      </div>
      <div className="text-right text-[10px] leading-relaxed text-[#555]">
        <p>Printed {new Date().toLocaleDateString("en-IN")}</p>
        <p>Strength {settings.defaultStudents} students</p>
        <p>Daily rate {formatINR(MEALS.reduce((s, m) => s + settings.rates[m.key], 0))}</p>
      </div>
    </header>
  );
}

export function BillSheet({ data, year, month, stats }: { data: AppData; year: number; month: number; stats: MonthStats }) {
  const total = daysInMonth(year, month);
  const rows = [];
  for (let day = 1; day <= total; day++) {
    const key = toDateKey(year, month, day);
    const log = data.logs[key];
    if (!log) continue;
    rows.push({ key, log, type: dayType(log) });
  }

  return (
    <div className="print-sheet p-2">
      <Letterhead title="Monthly food service statement" subtitle={`Billing period · ${monthLabel(year, month)}`} settings={data.settings} />

      <div className="mb-4 grid grid-cols-4 gap-2 text-center">
        {[
          ["Active days", String(stats.activeDays)],
          ["Vacation", String(stats.vacationDays)],
          ["Skipped sittings", String(stats.skippedSessions)],
          ["Plates served", formatNumberIN(stats.totalPlates)],
        ].map(([label, value]) => (
          <div key={label} className="border border-[#bbb] px-1 py-1.5">
            <p className="text-[9px] uppercase tracking-wide text-[#555]">{label}</p>
            <p className="tnum text-[15px] font-semibold">{value}</p>
          </div>
        ))}
      </div>

      <h2 className="mb-1 text-[11px] font-bold uppercase tracking-[0.1em]">Meal-wise summary</h2>
      <table className="mb-4 w-full border-collapse text-[11px]">
        <thead>
          <tr>
            <th className={head}>Sitting</th>
            <th className={`${head} text-right`}>Plates</th>
            <th className={`${head} text-right`}>Rate</th>
            <th className={`${head} text-right`}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {MEALS.map((meal) => (
            <tr key={meal.key}>
              <td className={cell}>{meal.label}</td>
              <td className={`${cell} tnum text-right`}>{formatNumberIN(stats.mealTotals[meal.key])}</td>
              <td className={`${cell} tnum text-right`}>{formatINR(data.settings.rates[meal.key])}</td>
              <td className={`${cell} tnum text-right`}>{formatINR(stats.mealTotals[meal.key] * data.settings.rates[meal.key])}</td>
            </tr>
          ))}
          <tr>
            <td className={`${cell} text-right font-semibold`} colSpan={3}>
              Subtotal
            </td>
            <td className={`${cell} tnum text-right font-semibold`}>{formatINR(stats.subtotal)}</td>
          </tr>
          {stats.gstPercent > 0 ? (
            <tr>
              <td className={`${cell} text-right`} colSpan={3}>
                GST {stats.gstPercent}%
              </td>
              <td className={`${cell} tnum text-right`}>{formatINR(stats.gstAmount)}</td>
            </tr>
          ) : null}
          <tr>
            <td className={`${cell} text-right font-bold`} colSpan={3}>
              Total payable
            </td>
            <td className={`${cell} tnum text-right text-[13px] font-bold`}>{formatINR(stats.grandTotal)}</td>
          </tr>
        </tbody>
      </table>

      <h2 className="mb-1 text-[11px] font-bold uppercase tracking-[0.1em]">Date-wise service breakdown</h2>
      <table className="w-full border-collapse text-[10px]">
        <thead>
          <tr>
            <th className={head}>Date</th>
            <th className={head}>Status</th>
            {MEALS.map((meal) => (
              <th key={meal.key} className={`${head} text-right`}>
                {meal.short}
              </th>
            ))}
            <th className={head}>Notes</th>
            <th className={`${head} text-right`}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td className={`${cell} text-center`} colSpan={8}>
                No logged days for this month.
              </td>
            </tr>
          ) : (
            rows.map(({ key, log, type }) => (
              <tr key={key}>
                <td className={`${cell} whitespace-nowrap`}>{formatShortDate(key)}</td>
                <td className={`${cell} capitalize`}>{type}</td>
                {MEALS.map((meal) => (
                  <td key={meal.key} className={`${cell} tnum text-right`}>
                    {type === "vacation" ? "—" : formatNumberIN(log.meals[meal.key] || 0)}
                  </td>
                ))}
                <td className={cell}>{log.note || ""}</td>
                <td className={`${cell} tnum whitespace-nowrap text-right`}>{formatINR(dayAmount(log, data.settings))}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      <div className="mt-10 flex justify-between gap-8 text-[10px]">
        <div>
          <p className="font-semibold">Prepared by (food service provider)</p>
          <p className="mt-10 w-44 border-t border-[#666] pt-1">Authorised signature</p>
        </div>
        <div className="text-right">
          <p className="font-semibold">Verified by ({data.settings.clientName})</p>
          <p className="ml-auto mt-10 w-44 border-t border-[#666] pt-1">Warden / principal signature</p>
        </div>
      </div>
    </div>
  );
}

export function PnlSheet({ data, year, month, stats }: { data: AppData; year: number; month: number; stats: MonthStats }) {
  const expenses = monthExpenses(data, year, month);
  const spent = sumAmounts(expenses);
  const surplus = stats.grandTotal - spent;
  const margin = stats.grandTotal > 0 ? (surplus / stats.grandTotal) * 100 : 0;
  const totals = categoryTotals(expenses);

  return (
    <div className="print-sheet p-2">
      <Letterhead
        title="Internal expense & surplus statement"
        subtitle={`Period · ${monthLabel(year, month)} · ${stats.activeDays} service days`}
        settings={data.settings}
      />

      <div className="mb-4 grid grid-cols-3 gap-2 text-center">
        <div className="border border-[#bbb] px-1 py-1.5">
          <p className="text-[9px] uppercase tracking-wide text-[#555]">Mess charges</p>
          <p className="tnum text-[15px] font-semibold">{formatINR(stats.grandTotal)}</p>
        </div>
        <div className="border border-[#bbb] px-1 py-1.5">
          <p className="text-[9px] uppercase tracking-wide text-[#555]">Kitchen costs</p>
          <p className="tnum text-[15px] font-semibold">{formatINR(spent)}</p>
        </div>
        <div className="border border-[#bbb] px-1 py-1.5">
          <p className="text-[9px] uppercase tracking-wide text-[#555]">
            {surplus >= 0 ? "Retained" : "Overspent"} · {margin.toFixed(1)}%
          </p>
          <p className="tnum text-[15px] font-semibold">
            {surplus < 0 ? "−" : ""}
            {formatINR(Math.abs(surplus))}
          </p>
        </div>
      </div>

      <h2 className="mb-1 text-[11px] font-bold uppercase tracking-[0.1em]">Costs by category</h2>
      <table className="mb-4 w-full border-collapse text-[11px]">
        <thead>
          <tr>
            <th className={head}>Category</th>
            <th className={`${head} text-right`}>Amount</th>
            <th className={`${head} text-right`}>Share</th>
          </tr>
        </thead>
        <tbody>
          {totals.length === 0 ? (
            <tr>
              <td className={`${cell} text-center`} colSpan={3}>
                No expenses logged.
              </td>
            </tr>
          ) : (
            totals.map(([name, value]) => (
              <tr key={name}>
                <td className={cell}>{name}</td>
                <td className={`${cell} tnum text-right`}>{formatINR(value)}</td>
                <td className={`${cell} tnum text-right`}>{spent ? Math.round((value / spent) * 100) : 0}%</td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      <h2 className="mb-1 text-[11px] font-bold uppercase tracking-[0.1em]">Expense ledger</h2>
      <table className="w-full border-collapse text-[10px]">
        <thead>
          <tr>
            <th className={head}>Date</th>
            <th className={head}>Category</th>
            <th className={head}>Description</th>
            <th className={head}>Mode</th>
            <th className={`${head} text-right`}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {expenses.length === 0 ? (
            <tr>
              <td className={`${cell} text-center`} colSpan={5}>
                No expenses for this month.
              </td>
            </tr>
          ) : (
            expenses.map((expense) => (
              <tr key={expense.id}>
                <td className={`${cell} whitespace-nowrap`}>{formatShortDate(expense.date)}</td>
                <td className={cell}>{expense.category}</td>
                <td className={cell}>{expense.item}</td>
                <td className={cell}>{expense.paymentMode}</td>
                <td className={`${cell} tnum text-right`}>{formatINR(expense.amount)}</td>
              </tr>
            ))
          )}
          <tr>
            <td className={`${cell} text-right font-semibold`} colSpan={4}>
              Total kitchen costs
            </td>
            <td className={`${cell} tnum text-right font-semibold`}>{formatINR(spent)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
