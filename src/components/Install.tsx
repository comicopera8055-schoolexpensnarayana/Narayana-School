import { useEffect, useState } from "react";
import { applyUpdate, promptInstall, subscribe, type PwaState } from "../lib/pwa";
import { IconDownload, IconUpload } from "./icons";
import { store } from "../lib/safe-storage";

/* Install + update surfaces.
 *
 * Chrome/Android can be offered the native prompt. iOS Safari has no such
 * API, so it gets the exact Share -> Add to Home Screen steps instead. Both
 * are dismissible and remembered: nagging is worse than not installing.
 */

const DISMISS_KEY = "mess_tracker_install_dismissed";
const DISMISS_DAYS = 21;

function recentlyDismissed(): boolean {
  try {
    const raw = store.getItem(DISMISS_KEY);
    if (!raw) return false;
    return Date.now() - Number(raw) < DISMISS_DAYS * 86_400_000;
  } catch {
    return false;
  }
}

export function InstallBanner() {
  const [pwa, setPwa] = useState<PwaState | null>(null);
  const [hidden, setHidden] = useState(true);
  const [showSteps, setShowSteps] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const unsubscribe = subscribe((next) => {
      setPwa(next);
      const eligible = !next.installed && (next.canPrompt || next.needsManualInstall);
      setHidden(!eligible || recentlyDismissed());
    });
    return unsubscribe;
  }, []);

  if (!pwa || hidden) return null;

  const dismiss = () => {
    try {
      store.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* private mode: dismiss for this session only */
    }
    setHidden(true);
  };

  const install = async () => {
    if (pwa.canPrompt) {
      setBusy(true);
      const accepted = await promptInstall();
      setBusy(false);
      // Remember either answer: accepting means the browser tab should stop
      // offering it, declining should not be asked again for a few weeks.
      dismiss();
      if (accepted) setHidden(true);
      return;
    }
    setShowSteps((value) => !value);
  };

  return (
    <div className="no-print border-b border-[#d8d3ff] bg-[linear-gradient(135deg,#ece9ff,#f6f3ff)] px-4 py-3">
      <div className="mx-auto flex max-w-3xl items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-[linear-gradient(135deg,#6d63f5,#4338ca)] text-white shadow-[0_3px_10px_rgba(79,70,229,0.35)]">
          <IconDownload className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-bold leading-snug">Install this app</p>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-ink-soft">
            Add it to your home screen — it opens full screen and keeps working without internet.
          </p>

          {showSteps || pwa.needsManualInstall ? (
            <ol className="mt-2 space-y-1 text-[11.5px] leading-relaxed text-ink-soft">
              <li>
                <span className="font-bold">1.</span> Tap the Share button{" "}
                <span aria-hidden className="font-bold">
                  ⎋
                </span>{" "}
                in Safari’s toolbar.
              </li>
              <li>
                <span className="font-bold">2.</span> Scroll and tap <span className="font-bold">Add to Home Screen</span>.
              </li>
              <li>
                <span className="font-bold">3.</span> Tap <span className="font-bold">Add</span> — the icon appears with your other apps.
              </li>
            </ol>
          ) : null}

          <div className="mt-2 flex flex-wrap items-center gap-2">
            {pwa.canPrompt ? (
              <button
                type="button"
                onClick={install}
                disabled={busy}
                className="rounded-full bg-[linear-gradient(135deg,#5b52f0,#4338ca)] px-3.5 py-1.5 text-[12px] font-bold text-white shadow-sm transition active:scale-[0.97] disabled:opacity-60"
              >
                {busy ? "Opening…" : "Install"}
              </button>
            ) : null}
            {pwa.needsManualInstall ? (
              <button
                type="button"
                onClick={() => setShowSteps((value) => !value)}
                className="rounded-full bg-white px-3.5 py-1.5 text-[12px] font-bold text-[#3f35c9] shadow-sm transition active:scale-[0.97]"
              >
                {showSteps ? "Hide steps" : "How to install"}
              </button>
            ) : null}
            <button
              type="button"
              onClick={dismiss}
              className="rounded-full px-3 py-1.5 text-[12px] font-semibold text-ink-faint transition hover:bg-white/70"
            >
              Not now
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Shown once a newer build has been downloaded and is waiting. */
export function UpdateBanner() {
  const [ready, setReady] = useState(false);

  useEffect(() => subscribe((next) => setReady(next.updateReady)), []);

  if (!ready) return null;

  return (
    <div className="no-print flex flex-wrap items-center justify-center gap-2 border-b border-[#c9c4ff] bg-[var(--color-moss-soft)] px-4 py-2 text-xs">
      <span className="font-semibold text-[#3f35c9]">A new version is ready.</span>
      <button
        type="button"
        onClick={() => {
          applyUpdate();
          setReady(false);
        }}
        className="inline-flex items-center gap-1 rounded-full bg-[var(--color-moss)] px-3 py-1 text-[11px] font-bold text-white transition active:scale-[0.97]"
      >
        <IconUpload className="h-3 w-3" /> Refresh
      </button>
    </div>
  );
}
