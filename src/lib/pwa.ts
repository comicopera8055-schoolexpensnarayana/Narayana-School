/* Service worker registration and install prompts.
 *
 * Deliberately dependency-free and defensive: if a browser does not support
 * service workers or the beforeinstallprompt event (Safari), every function
 * here is a no-op and the UI falls back to written instructions.
 */
import { store } from "./safe-storage";
import { swContainer } from "./sw";

export interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

type Listener = (state: PwaState) => void;

export interface PwaState {
  /** Chrome/Edge/Android: the real install prompt is available. */
  canPrompt: boolean;
  /** Already launched from the home screen / installed window. */
  installed: boolean;
  /** iOS Safari, which has no prompt API. */
  needsManualInstall: boolean;
  /** A newer service worker is waiting to take over. */
  updateReady: boolean;
}

let deferredPrompt: InstallPromptEvent | null = null;
const listeners = new Set<Listener>();

const state: PwaState = {
  canPrompt: false,
  installed: false,
  needsManualInstall: false,
  updateReady: false,
};

function emit() {
  for (const listener of listeners) listener({ ...state });
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  listener({ ...state });
  return () => listeners.delete(listener);
}

export function getPwaState(): PwaState {
  return { ...state };
}

const isStandalone = () =>
  window.matchMedia?.("(display-mode: standalone)").matches ||
  window.matchMedia?.("(display-mode: fullscreen)").matches ||
  // iOS Safari reports installed apps through a non-standard flag.
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** Set once the app has been installed, so a browser tab stops offering it. */
function readInstalledFlag(): boolean {
  try {
    return store.getItem("mess_tracker_installed") === "1";
  } catch {
    return false;
  }
}

export function initPwa() {
  state.installed = isStandalone() || readInstalledFlag();
  state.needsManualInstall = isIos() && !state.installed;

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event as InstallPromptEvent;
    state.canPrompt = true;
    emit();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    state.canPrompt = false;
    state.installed = true;
    state.needsManualInstall = false;
    // Mark the device as installed so the banner never returns in a browser tab.
    try {
      store.setItem("mess_tracker_installed", "1");
    } catch {
      /* storage blocked: session-only */
    }
    emit();
  });

  window.matchMedia?.("(display-mode: standalone)").addEventListener?.("change", () => {
    state.installed = isStandalone();
    emit();
  });

  const container = swContainer();
  if (!container) return;

  const hadController = Boolean(container.controller);

  container.addEventListener("controllerchange", () => {
    // A new worker took over. Reload once so the page runs the new build;
    // skip the very first install, where there was no controller before.
    if (hadController) window.location.reload();
  });

  window.addEventListener("load", () => {
    container
      .register("/sw.js", { scope: "/" })
      .then((registration) => {
        const track = (worker: ServiceWorker | null) => {
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            if (worker.state === "installed" && container.controller) {
              state.updateReady = true;
              emit();
            }
          });
        };
        track(registration.waiting);
        track(registration.installing);
        registration.addEventListener("updatefound", () => track(registration.installing));
        // Check for a new deploy when the app is reopened.
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") registration.update().catch(() => {});
        });
      })
      .catch((error) => console.warn("Service worker registration failed", error));
  });
}

/** Applies a waiting service worker; the page reloads via controllerchange. */
export function applyUpdate() {
  swContainer()
    ?.getRegistration()
    .then((registration) => {
      registration?.waiting?.postMessage("SKIP_WAITING");
    })
    .catch(() => {});
}

/** Shows the native install prompt where supported. Resolves to true if accepted. */
export async function promptInstall(): Promise<boolean> {
  if (!deferredPrompt) return false;
  await deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  deferredPrompt = null;
  state.canPrompt = false;
  emit();
  return outcome === "accepted";
}
