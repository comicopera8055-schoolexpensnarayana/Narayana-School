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
    return localStorage.getItem(SUBSCRIBED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeSubscribedFlag(value: boolean) {
  try {
    if (value) localStorage.setItem(SUBSCRIBED_KEY, "1");
    else localStorage.removeItem(SUBSCRIBED_KEY);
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
  await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  // ready resolves once an active worker controls the page, which is what
  // pushManager needs.
  return navigator.serviceWorker.ready;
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
    const existing = await reg.pushManager.getSubscription();
    const subscription =
      existing ??
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToBytes(key).slice().buffer,
      }));

    const payload = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
    const response = await fetch("/api/sync/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint: payload.endpoint,
        keys: payload.keys,
        label: describeLabel(),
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
    const reg = await navigator.serviceWorker.getRegistration();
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
    const reg = await navigator.serviceWorker.getRegistration();
    const subscription = await reg?.pushManager.getSubscription();
    return Boolean(subscription) && readSubscribedFlag();
  } catch {
    return false;
  }
}

/** Sends one test notification through the server. */
export async function sendTestPush(): Promise<{ ok: boolean; message: string }> {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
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
