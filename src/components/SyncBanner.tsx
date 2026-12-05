/* Tells the operator whether this edit has reached the other phones.
 *
 * Deliberately quiet when everything is fine — a mess register is used while
 * cooking, so a permanent "synced" chip would just be noise. It only takes
 * space when something needs attention or is still in flight.
 */
import type { SyncStatus } from "../lib/sync";

const DOT: Record<SyncStatus["state"], string> = {
  live: "bg-[#12a150]",
  connecting: "bg-[#d98a00]",
  offline: "bg-[#d98a00]",
  error: "bg-[var(--color-brick)]",
};

export default function SyncBanner({ status }: { status: SyncStatus }) {
  const { state, pending } = status;

  if (state === "live" && pending === 0) {
    return (
      <div
        className="flex items-center justify-center gap-1.5 bg-[var(--color-teal-soft)]/60 px-3 py-1 text-[11px] font-semibold text-[#0b5c58]"
      >
        <span className={`h-1.5 w-1.5 rounded-full ${DOT.live}`} aria-hidden />
        Saved on every device
      </div>
    );
  }

  if (state === "live" && pending > 0) {
    return (
      <div
        className="flex items-center justify-center gap-1.5 bg-[var(--color-brass-soft)]/70 px-3 py-1 text-[11px] font-semibold text-[#8a4a0b]"
      >
        <span className={`h-1.5 w-1.5 animate-pulse rounded-full ${DOT.connecting}`} aria-hidden />
        Sending {pending} change{pending === 1 ? "" : "s"}…
      </div>
    );
  }

  if (state === "offline") {
    return (
      <div
        className="flex items-center justify-center gap-1.5 bg-[var(--color-brass-soft)]/70 px-3 py-1 text-[11px] font-semibold text-[#8a4a0b]"
      >
        <span className={`h-1.5 w-1.5 rounded-full ${DOT.offline}`} aria-hidden />
        Offline — {pending > 0 ? `${pending} change${pending === 1 ? "" : "s"} saved here, ` : ""}syncing when the
        connection returns
      </div>
    );
  }

  if (state === "error") {
    return (
      <div
        className="flex items-center justify-center gap-1.5 bg-[var(--color-brick-soft)] px-3 py-1 text-[11px] font-semibold text-[var(--color-brick)]"
      >
        <span className={`h-1.5 w-1.5 rounded-full ${DOT.error}`} aria-hidden />
        {pending > 0
          ? `${pending} change${pending === 1 ? "" : "s"} waiting — retrying automatically`
          : "Can’t reach the shared register — retrying automatically"}
      </div>
    );
  }

  return (
    <div
      className="flex items-center justify-center gap-1.5 bg-[var(--color-inset)] px-3 py-1 text-[11px] font-semibold text-ink-faint"
    >
      <span className={`h-1.5 w-1.5 animate-pulse rounded-full ${DOT.connecting}`} aria-hidden />
      {pending > 0 ? `Sending ${pending} change${pending === 1 ? "" : "s"}…` : "Connecting to your other devices…"}
    </div>
  );
}
