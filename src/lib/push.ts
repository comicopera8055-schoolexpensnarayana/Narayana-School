/* Turning the phone's push channel on and off.
 *
 * The browser hands us a subscription bound to its push service (APNs through
 * Safari, FCM through Chrome). We only store the endpoint and its two keys on
 * the server; the server then pushes through that service, so a reminder
 * arrives with the app closed and the screen off.
 *
 * iOS specifics: push only exists for a home-screen installed app (16.4+), so
 * the UI explains that instead of pretending it works in a Safari tab.
 */
import { store } from "./safe-storage";
import { swContainer } from "./sw";

export type PushSupport =
  | "ready"
  | "needs-install"
  | "unsupported"
  | "insecure"
  | "needs-permission"
  | "denied";

export interface PushState {
  support: PushSupport;
  subscribed: boolean;
  /** Server reachable and VAPID configured. */
  serverReady: boolean;
}

const SUBSCRIBED_KEY = "mess_tracker_push_subscribed";

export function readSubscribedFlag(): boolean {
  try {
    return store.getItem(SUBSCRIBED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeSubscribedFlag(value: boolean) {
  try {
    if (value) store.setItem(SUBSCRIBED_KEY, "1");
    else store.removeItem(SUBSCRIBED_KEY);
  } catch {
    /* storage blocked: the server copy is still authoritative */
  }
}

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const isStandalone = () =>
  window.matchMedia?.("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** What this browser can do right now, without prompting anyone. */
export function detectSupport(): PushSupport {
  if (!window.isSecureContext) return "insecure";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return "unsupported";
  }
  // Safari on iOS exposes PushManager inside a tab but rejects the subscribe
  // call; requiring the installed app gives an accurate message instead.
  if (isIos() && !isStandalone()) return "needs-install";
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission === "default") return "needs-permission";
  return "ready";
}

/** VAPID keys are base64url; PushManager wants raw bytes. */
function urlBase64ToBytes(value: string): Uint8Array {
  const normalised = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalised + "=".repeat((4 - (normalised.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** base64url without padding, matching how the server sends keys. */
function b64urlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The server derives its public key from the private one; we ask for it. */
async function serverPublicKey(): Promise<{ key: string | null; ready: boolean }> {
  try {
    const response = await fetch("/api/sync/push/key", { headers: { Accept: "application/json" } });
    if (!response.ok) return { key: null, ready: false };
    const body = (await response.json()) as { key?: string | null; ready?: boolean };
    return { key: body.key ?? null, ready: body.ready === true };
  } catch {
    return { key: null, ready: false };
  }
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const container = swContainer();
  // A sandboxed frame has no service worker; the caller reports that rather
  // than letting a SecurityError escape.
  if (!container) throw new Error("Service workers are unavailable in this context");
  const reg = await container.register("/sw.js", { scope: "/" });
  /* Push is handled by the service worker, and a worker installed before this
   * feature existed has no "push" handler: the push service still answers 201
   * but the phone silently shows nothing. A waiting worker is newer, so let it
   * take over before subscribing, otherwise the subscription would be bound to
   * the outdated worker. */
  if (reg.waiting) {
    reg.waiting.postMessage("SKIP_WAITING");
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 3000);
      container.addEventListener(
        "controllerchange",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
  }
  // ready resolves once an active worker controls the page, which is what
  // pushManager needs.
  return container.ready;
}

/** Asks the service worker which cache/engine version it is running. */
export async function workerVersion(): Promise<string | null> {
  try {
    const container = swContainer();
    if (!container) return null;
    const reg = await container.getRegistration();
    const worker = reg?.active;
    if (!worker) return null;
    return await new Promise((resolve) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => resolve(null), 1500);
      channel.port1.onmessage = (event) => {
        clearTimeout(timer);
        resolve(typeof event.data?.version === "string" ? event.data.version : null);
      };
      worker.postMessage({ type: "version" }, [channel.port2]);
    });
  } catch {
    return null;
  }
}

/**
 * Did this phone actually display the notification? The push service accepts a
 * message without knowing whether the device can render it, so the only honest
 * confirmation comes from the service worker's own notification list.
 */
export async function shownOnThisPhone(tagPrefix = "mess-"): Promise<number> {
  try {
    const reg = await swContainer()?.getRegistration();
    if (!reg?.getNotifications) return -1;
    const list = await reg.getNotifications();
    return list.filter((item) => (item.tag || "").startsWith(tagPrefix)).length;
  } catch {
    return -1;
  }
}

function describeLabel(): string {
  if (isIos()) return "iPhone / iPad";
  if (/android/i.test(navigator.userAgent)) return "Android phone";
  return "This device";
}

/**
 * Asks for permission if needed, subscribes, and registers with the server.
 * Returns a message suitable for a toast on failure.
 */
export async function enablePush(): Promise<{ ok: boolean; message: string }> {
  const support = detectSupport();
  if (support === "needs-install") {
    return { ok: false, message: "On iPhone, add this app to the Home Screen first, then turn reminders on." };
  }
  if (support === "unsupported" || support === "insecure") {
    return { ok: false, message: "This browser cannot receive push notifications." };
  }
  if (support === "denied") {
    return { ok: false, message: "Notifications are blocked for this app. Enable them in browser settings." };
  }

  const { key, ready } = await serverPublicKey();
  if (!ready || !key) {
    return { ok: false, message: "Notifications are not set up on the server yet." };
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return { ok: false, message: "Permission was not granted, so reminders stay off." };
  }

  try {
    const reg = await registration();
    /* A push subscription is bound to the applicationServerKey it was created
     * with. Keeping an old subscription after the server's key changes looks
     * successful — the push service still answers 201 — but the phone cannot
     * decrypt it, so no notification ever appears. Comparing the key we
     * subscribed with against the server's current key makes that state
     * detectable, and resubscribing repairs it. */
    let subscription = await reg.pushManager.getSubscription();
    const existingKey = subscription?.options?.applicationServerKey
      ? b64urlEncode(new Uint8Array(subscription.options.applicationServerKey))
      : "";
    if (subscription && existingKey !== key) {
      await subscription.unsubscribe().catch(() => {});
      subscription = null;
    }
    subscription ??= await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToBytes(key).slice().buffer,
    });

    const payload = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
    const response = await fetch("/api/sync/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint: payload.endpoint,
        keys: payload.keys,
        label: describeLabel(),
        // Stored so the server can flag subscriptions tied to an old key.
        vapid: key,
      }),
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      return { ok: false, message: body.error ?? "The server rejected the subscription." };
    }
    writeSubscribedFlag(true);
    return { ok: true, message: "Reminders are on for this device" };
  } catch (error) {
    console.warn("push subscribe failed", error);
    return { ok: false, message: "Could not reach the notification service. Try again in a moment." };
  }
}

/** Removes the subscription both here and on the server. */
export async function disablePush(): Promise<{ ok: boolean; message: string }> {
  try {
    const reg = await swContainer()?.getRegistration();
    const subscription = await reg?.pushManager.getSubscription();
    if (subscription) {
      const endpoint = subscription.endpoint;
      await fetch("/api/sync/push/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint }),
      }).catch(() => {});
      await subscription.unsubscribe().catch(() => {});
    }
    writeSubscribedFlag(false);
    return { ok: true, message: "Reminders are off for this device" };
  } catch (error) {
    console.warn("push unsubscribe failed", error);
    return { ok: false, message: "Could not turn reminders off. Try again." };
  }
}

/** True when this device currently holds a live subscription. */
export async function isSubscribed(): Promise<boolean> {
  try {
    const reg = await swContainer()?.getRegistration();
    const subscription = await reg?.pushManager.getSubscription();
    return Boolean(subscription) && readSubscribedFlag();
  } catch {
    return false;
  }
}

/** Sends one test notification through the server. */
export async function sendTestPush(): Promise<{ ok: boolean; message: string }> {
  try {
    const reg = await swContainer()?.getRegistration();
    const subscription = await reg?.pushManager.getSubscription();
    if (!subscription) return { ok: false, message: "Allow notifications on this device first." };
    const response = await fetch("/api/sync/push/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Target this device only, so a test never disturbs the other phone.
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    });
    if (response.status === 503) return { ok: false, message: "Notifications are not set up on the server yet." };
    if (response.status === 429) return { ok: false, message: "Just sent one — try again in a moment." };
    const body = (await response.json()) as { ok?: boolean; sent?: number };
    return body.sent && body.sent > 0
      ? { ok: true, message: "Test sent — it should appear in a second" }
      : { ok: false, message: "No device is subscribed yet." };
  } catch {
    return { ok: false, message: "Could not send the test. Check your connection." };
  }
}

/**
 * Called on every app open when reminders are enabled. Silent and guarded:
 * it does nothing without permission, so it can never nag. If this phone's
 * subscription was made with a different server key, it is replaced so future
 * reminders actually decrypt.
 */
export async function refreshPushIfNeeded(): Promise<"ok" | "repaired" | "skipped"> {
  try {
    if (detectSupport() !== "ready") return "skipped";
    const reg = await swContainer()?.getRegistration();
    if (!reg) return "skipped";
    const subscription = await reg.pushManager.getSubscription();
    if (!subscription) return "skipped";

    const { key, ready } = await serverPublicKey();
    if (!ready || !key) return "skipped";

    const existingKey = subscription.options?.applicationServerKey
      ? b64urlEncode(new Uint8Array(subscription.options.applicationServerKey))
      : "";
    if (existingKey === key) return "ok";

    const result = await enablePush();
    return result.ok ? "repaired" : "skipped";
  } catch {
    return "skipped";
  }
}
