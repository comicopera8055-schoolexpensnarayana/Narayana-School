import { useEffect, useState } from "react";
import type { ReminderSettings } from "../lib/types";
import { DEFAULT_REMINDERS } from "../lib/types";
import {
  detectSupport,
  disablePush,
  enablePush,
  isSubscribed,
  sendTestPush,
  shownOnThisPhone,
  workerVersion,
} from "../lib/push";

/* Reminder card inside Mess settings.
 *
 * Permission, subscription and the two times are deliberately separate: the
 * times are saved like any other setting (shared across phones), while the
 * push subscription belongs to this device alone. That way turning reminders
 * on here does not need the other phone to do anything.
 */

const ZONES: Array<{ value: string; label: string }> = [
  { value: "Asia/Kolkata", label: "India (IST)" },
  { value: "Asia/Dubai", label: "Gulf (GST)" },
  { value: "Asia/Kathmandu", label: "Nepal (NPT)" },
  { value: "Asia/Colombo", label: "Sri Lanka" },
  { value: "Asia/Singapore", label: "Singapore" },
  { value: "Europe/London", label: "London" },
];

function timeValue(raw: string): string {
  return /^\d{2}:\d{2}$/.test(raw) ? raw : "09:30";
}

export default function RemindersCard({
  value,
  onChange,
  notify,
}: {
  value: ReminderSettings;
  onChange: (next: ReminderSettings) => void;
  notify: (message: string) => void;
}) {
  const [support, setSupport] = useState(() => detectSupport());
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState<string | null>(null);
  const [shown, setShown] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    void isSubscribed().then((active) => {
      if (alive) setSubscribed(active);
    });
    void workerVersion().then((v) => {
      if (alive) setVersion(v);
    });
    return () => {
      alive = false;
    };
  }, []);

  const permissionState = support === "ready" || support === "needs-permission";
  const onThisDevice = subscribed && (permissionState || support === "denied");

  async function toggleDevice() {
    setBusy(true);
    try {
      const result = onThisDevice ? await disablePush() : await enablePush();
      notify(result.message);
      setSupport(detectSupport());
      setSubscribed(await isSubscribed());
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    try {
      const result = await sendTestPush();
      notify(result.message);
      // Give the push a moment to be delivered, then ask this phone whether it
      // actually has the notification. "Accepted" is not "displayed".
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const count = await shownOnThisPhone();
        if (count > 0) {
          setShown(count);
          return;
        }
      }
      setShown(0);
    } finally {
      setBusy(false);
    }
  }

  function set<K extends keyof ReminderSettings>(key: K, next: ReminderSettings[K]) {
    onChange({ ...value, [key]: next });
  }

  const hint =
    support === "needs-install"
      ? "On iPhone, first add this app to the Home Screen (Share → Add to Home Screen). Notifications only work from the installed app."
      : support === "insecure"
        ? "Notifications need the secure (https) site."
        : support === "unsupported"
          ? "This browser cannot receive notifications. On iPhone use iOS 16.4 or newer."
          : support === "denied"
            ? "Notifications are blocked for this app. Allow them in your browser or phone settings, then reload."
            : support === "needs-permission"
              ? "Turning this on will ask for notification permission."
              : "This device is ready to receive reminders.";

  return (
    <div className="rounded-sm bg-[var(--color-brass-soft)]/70 px-3.5 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-[#8a4a0b]">Twice-daily reminders</p>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">
            A nudge to log the meal fix, morning and evening — even with the app closed and the screen off.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={value.enabled}
          aria-label="Reminders enabled"
          onClick={() => set("enabled", !value.enabled)}
          className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full transition ${
            value.enabled ? "bg-[var(--color-moss)]" : "bg-[var(--color-rule-strong)]"
          }`}
        >
          <span
            className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow-sm transition-all ${
              value.enabled ? "left-[1.375rem]" : "left-0.5"
            }`}
          />
        </button>
      </div>

      {value.enabled ? (
        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="rem-morning" className="mb-1 block text-xs font-medium text-ink-soft">
                Morning reminder
              </label>
              <input
                id="rem-morning"
                type="time"
                className="field tnum"
                value={timeValue(value.morning)}
                onChange={(event) => set("morning", event.target.value || DEFAULT_REMINDERS.morning)}
              />
            </div>
            <div>
              <label htmlFor="rem-evening" className="mb-1 block text-xs font-medium text-ink-soft">
                Evening reminder
              </label>
              <input
                id="rem-evening"
                type="time"
                className="field tnum"
                value={timeValue(value.evening)}
                onChange={(event) => set("evening", event.target.value || DEFAULT_REMINDERS.evening)}
              />
            </div>
          </div>

          <div>
            <label htmlFor="rem-zone" className="mb-1 block text-xs font-medium text-ink-soft">
              Mess time zone
            </label>
            <select
              id="rem-zone"
              className="field"
              value={ZONES.some((zone) => zone.value === value.timeZone) ? value.timeZone : "Asia/Kolkata"}
              onChange={(event) => set("timeZone", event.target.value)}
            >
              {ZONES.map((zone) => (
                <option key={zone.value} value={zone.value}>
                  {zone.label}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-xs bg-white/70 px-3 py-2.5">
            <p className="text-xs font-semibold text-ink-soft">Notifications on this device</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-ink-faint">{hint}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className={`btn text-xs ${onThisDevice ? "btn-ghost" : "btn-primary"}`}
                onClick={toggleDevice}
                disabled={busy || support === "needs-install" || support === "unsupported" || support === "insecure"}
              >
                {onThisDevice ? "Turn off on this device" : "Allow on this device"}
              </button>
              {onThisDevice ? (
                <button type="button" className="btn btn-ghost text-xs" onClick={test} disabled={busy}>
                  Send a test
                </button>
              ) : null}
            </div>
            {onThisDevice ? (
              <p className="mt-1.5 text-[11px] font-semibold text-[var(--color-moss)]">
                This device will get both reminders.
              </p>
            ) : null}

            {/* Honest, on-device delivery check: the server cannot see whether
                a notification was displayed. */}
            {shown === 0 ? (
              <p className="mt-1.5 rounded-xs bg-[var(--color-brick-soft)] px-2.5 py-2 text-[11px] leading-relaxed text-[var(--color-brick)]">
                The message reached Apple/Google, but this phone did not display it. Check that notifications are
                allowed for Mess Tracker in your phone&apos;s settings, then try again.
              </p>
            ) : shown !== null ? (
              <p className="mt-1.5 rounded-xs bg-[var(--color-teal-soft)] px-2.5 py-2 text-[11px] font-semibold text-[#0b5c58]">
                Confirmed: this phone received the test notification.
              </p>
            ) : null}

            <p className="mt-1.5 text-[10px] text-ink-faint">
              App engine {version ?? "unknown"} (needs v6 for notifications).
            </p>
          </div>

          <p className="text-[11px] leading-relaxed text-ink-faint">
            Reminders are skipped for days already logged and for vacation days. Each phone needs “Allow on this
            device” once.
          </p>
        </div>
      ) : null}
    </div>
  );
}
