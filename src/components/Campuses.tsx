/* Campus switching and management.
 *
 * A campus is a separate meal register, not a filter. Choosing a tab changes
 * which register is loaded and synced, so one branch's days can never appear in
 * another branch's statement. Rates, student strength and the expense ledger
 * stay shared, which is why nothing here touches them.
 */
import { useState } from "react";
import type { Campus } from "../lib/types";
import { IconCheck, IconPlus, IconSettings } from "./icons";

export function CampusTabs({
  campuses,
  active,
  onSelect,
  onManage,
  variant = "bar",
}: {
  campuses: Campus[];
  active: string;
  onSelect: (id: string) => void;
  onManage: () => void;
  variant?: "bar" | "rail";
}) {
  const open = campuses.filter((campus) => !campus.archived);
  if (open.length === 0) return null;

  if (variant === "rail") {
    return (
      <div className="no-print mb-4">
        <div className="mb-1.5 flex items-center justify-between px-1">
          <p className="rule-label">Campus</p>
          <button
            type="button"
            onClick={onManage}
            className="text-[11px] font-bold text-[var(--color-moss)] hover:underline"
          >
            Manage
          </button>
        </div>
        <div className="space-y-0.5" role="tablist" aria-label="Campuses">
          {open.map((campus) => {
            const selected = campus.id === active;
            return (
              <button
                key={campus.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onSelect(campus.id)}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-semibold transition ${
                  selected
                    ? "bg-[var(--color-moss-soft)] text-[#3f35c9]"
                    : "text-ink-soft hover:bg-white hover:text-ink"
                }`}
              >
                <span
                  className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border ${
                    selected ? "border-[var(--color-moss)] bg-[var(--color-moss)] text-white" : "border-[var(--color-rule)]"
                  }`}
                >
                  {selected ? <IconCheck className="h-2.5 w-2.5" /> : null}
                </span>
                <span className="truncate">{campus.name}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="no-print flex items-center gap-1.5 border-t border-white/60 px-3 pb-2 pt-1 sm:px-5">
      <div role="tablist" aria-label="Campuses" className="-mx-1 flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto px-1 py-0.5">
        {open.map((campus) => {
          const selected = campus.id === active;
          return (
            <button
              key={campus.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onSelect(campus.id)}
              className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-bold transition ${
                selected
                  ? "bg-[var(--color-moss)] text-white shadow-sm"
                  : "bg-[var(--color-inset)] text-ink-soft hover:text-ink"
              }`}
            >
              {campus.name}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        onClick={onManage}
        aria-label="Manage campuses"
        className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--color-inset)] text-ink-soft transition hover:text-[var(--color-moss)]"
      >
        <IconSettings className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function ManageCampuses({
  campuses,
  active,
  busy,
  onAdd,
  onRename,
  onArchive,
  onOpen,
}: {
  campuses: Campus[];
  active: string;
  busy: boolean;
  onAdd: (name: string) => void;
  onRename: (id: string, name: string) => void;
  onArchive: (id: string, archived: boolean) => void;
  onOpen: (id: string) => void;
}) {
  const [name, setName] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const open = campuses.filter((campus) => !campus.archived);
  const archived = campuses.filter((campus) => campus.archived);

  function draftOf(campus: Campus): string {
    return drafts[campus.id] ?? campus.name;
  }

  return (
    <div className="space-y-5">
      <p className="text-sm leading-relaxed text-ink-soft">
        Each campus keeps its own meal register and its own statement. Rates, student strength and the expense
        ledger stay shared, so there is still one place for money.
      </p>

      <div>
        <p className="rule-label mb-1.5">Campuses</p>
        <ul className="space-y-2">
          {open.map((campus) => {
            const draft = draftOf(campus);
            const changed = draft.trim() && draft.trim() !== campus.name;
            const isLastOpen = open.length <= 1;
            return (
              <li key={campus.id} className="rounded-lg bg-[var(--color-inset)] p-2.5">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    className="field flex-1 py-1.5 text-sm"
                    value={draft}
                    aria-label={`Name for ${campus.name}`}
                    onChange={(event) => setDrafts((prev) => ({ ...prev, [campus.id]: event.target.value }))}
                  />
                  <button
                    type="button"
                    className="btn btn-ghost shrink-0 px-2.5 py-1.5 text-xs"
                    disabled={busy || !changed}
                    onClick={() => {
                      onRename(campus.id, draft.trim());
                      setDrafts((prev) => {
                        const next = { ...prev };
                        delete next[campus.id];
                        return next;
                      });
                    }}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet shrink-0 px-2 py-1.5 text-xs"
                    disabled={busy || isLastOpen}
                    title={isLastOpen ? "Keep at least one campus open" : undefined}
                    onClick={() => onArchive(campus.id, true)}
                  >
                    Archive
                  </button>
                </div>
                <div className="mt-1 flex items-center gap-2">
                  {campus.id === active ? (
                    <span className="text-[11px] font-bold text-[var(--color-moss)]">Open now</span>
                  ) : (
                    <button
                      type="button"
                      className="text-[11px] font-bold text-[var(--color-moss)] hover:underline"
                      onClick={() => onOpen(campus.id)}
                    >
                      Open this register
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="rounded-lg border border-dashed border-[var(--color-rule)] p-2.5">
        <label htmlFor="new-campus" className="rule-label mb-1 block">
          Add a campus
        </label>
        <div className="flex gap-2">
          <input
            id="new-campus"
            type="text"
            className="field flex-1 py-1.5 text-sm"
            placeholder="e.g. Narayana Campus B"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <button
            type="button"
            className="btn btn-primary shrink-0 px-3 py-1.5 text-xs"
            disabled={busy || !name.trim()}
            onClick={() => {
              onAdd(name.trim());
              setName("");
            }}
          >
            <IconPlus className="h-3.5 w-3.5" /> Add
          </button>
        </div>
      </div>

      {archived.length > 0 ? (
        <div>
          <p className="rule-label mb-1.5">Archived</p>
          <ul className="space-y-1.5">
            {archived.map((campus) => (
              <li key={campus.id} className="flex items-center justify-between rounded-lg bg-[var(--color-inset)] px-2.5 py-2">
                <span className="truncate text-sm text-ink-soft">{campus.name}</span>
                <button
                  type="button"
                  className="text-[11px] font-bold text-[var(--color-moss)] hover:underline"
                  disabled={busy}
                  onClick={() => onArchive(campus.id, false)}
                >
                  Restore
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-[11px] text-ink-faint">Archived campuses keep their days and can be restored.</p>
        </div>
      ) : null}
    </div>
  );
}
