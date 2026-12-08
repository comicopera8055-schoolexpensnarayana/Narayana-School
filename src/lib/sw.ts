/**
 * The service worker container, or `null` where one cannot be used.
 *
 * `"serviceWorker" in navigator` is *true* inside a sandboxed iframe, but
 * merely reading `navigator.serviceWorker` there throws a SecurityError —
 * which is how the workspace preview embeds the app (`sandbox="allow-scripts"`
 * without `allow-same-origin`). That throw escaped at startup and left the
 * frame blank. Every service-worker access goes through here instead.
 */
export function swContainer(): ServiceWorkerContainer | null {
  try {
    const container = navigator.serviceWorker;
    return container ?? null;
  } catch {
    return null;
  }
}

/** Whether service workers are actually usable in this context. */
export function swAvailable(): boolean {
  return swContainer() !== null;
}
