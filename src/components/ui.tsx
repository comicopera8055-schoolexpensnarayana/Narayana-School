import { useEffect, useRef, useState, type ReactNode } from "react";

/* ------------------------------------------------------------------ */
/* Modal built on <dialog> so Escape, focus trapping and inert        */
/* background come from the platform instead of hand-rolled JS.       */
/* ------------------------------------------------------------------ */
interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
}

const SIZES = { sm: "28rem", md: "32rem", lg: "40rem" } as const;

export function Modal({ open, onClose, title, description, children, footer, size = "md" }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useIdSafe();
  const descId = `${titleId}-desc`;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      style={{ width: `min(100% - 1.75rem, ${SIZES[size]})` }}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <header className="flex items-start justify-between gap-4 px-5 pb-1 pt-5">
          <div>
            <h2 id={titleId} className="text-lg font-extrabold tracking-tight text-ink">
              {title}
            </h2>
            {description ? (
              <p id={descId} className="mt-1 text-xs leading-relaxed text-ink-faint">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--color-inset)] text-ink-soft transition hover:bg-[var(--color-rule)]"
            aria-label="Close"
          >
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <footer className="flex justify-end gap-2 px-5 pb-5 pt-1">{footer}</footer> : null}
      </div>
    </dialog>
  );
}

let idCounter = 0;
function useIdSafe(): string {
  const [id] = useState(() => `m3-${++idCounter}`);
  return id;
}

/* ------------------------------------------------------------------ */
/* Snackbar: Material 3 style, optional undo action.                  */
/* ------------------------------------------------------------------ */
export interface ToastMessage {
  id: number;
  text: string;
  tone?: "default" | "error";
  action?: { label: string; run: () => void };
}

export function Toast({ message, onDismiss }: { message: ToastMessage | null; onDismiss: () => void }) {
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(onDismiss, message.action ? 6000 : 3200);
    return () => window.clearTimeout(timer);
  }, [message, onDismiss]);

  if (!message) return null;
  return (
    <div className="no-print pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex justify-center px-4 md:bottom-6 md:left-72 md:right-6 md:justify-start">
      <div
        role="status"
        aria-live="polite"
        className={`pointer-events-auto flex max-w-md items-center gap-3 rounded-sm px-4 py-3 text-sm shadow-[var(--shadow-m3-2)] ${
          message.tone === "error" ? "bg-[#8c1d18] text-[#ffe9e6]" : "bg-[#2f2f45] text-[#f3f4fb]"
        }`}
      >
        <span className="min-w-0 flex-1 font-medium">{message.text}</span>
        {message.action ? (
          <button
            type="button"
            onClick={() => {
              message.action?.run();
              onDismiss();
            }}
            className="shrink-0 rounded-full bg-white/10 px-2.5 py-1 text-xs font-bold text-[#c9c4ff] transition hover:bg-white/20"
          >
            {message.action.label}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"
        >
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M4 4l8 8M12 4l-8 8" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-full bg-[var(--color-inset)] p-1">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`rounded-full px-3 py-1.5 text-xs font-bold transition-colors ${
              active ? "bg-white text-[var(--color-moss)] shadow-sm" : "text-ink-faint hover:text-ink"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

const TAGS = {
  full: "bg-[var(--color-teal-soft)] text-[#0b5c58]",
  partial: "bg-[var(--color-brass-soft)] text-[#8a4a0b]",
  vacation: "bg-[var(--color-brick-soft)] text-[var(--color-brick)]",
  unlogged: "bg-[var(--color-inset)] text-ink-faint",
} as const;

const TAG_DOT = {
  full: "bg-[#0d9488]",
  partial: "bg-[#f59e0b]",
  vacation: "bg-[var(--color-brick)]",
  unlogged: "bg-[var(--color-rule-strong)]",
} as const;

export function StatusTag({ type, label }: { type: keyof typeof TAGS; label?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold capitalize leading-none ${TAGS[type]}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${TAG_DOT[type]}`} />
      {label ?? type}
    </span>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="px-4 py-10 text-center">
      <p className="text-sm font-bold text-ink-soft">{title}</p>
      {hint ? <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-ink-faint">{hint}</p> : null}
    </div>
  );
}
