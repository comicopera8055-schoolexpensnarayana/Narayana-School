/**
 * `localStorage`, but it can never throw.
 *
 * Touching `localStorage` throws a SecurityError in a sandboxed iframe without
 * `allow-same-origin` — which is exactly how the workspace preview panel embeds
 * this app — and `setItem` throws in Safari private mode and when the quota is
 * full. An unguarded read at module load turned the whole page blank, so every
 * access goes through here and falls back to an in-memory store for the life of
 * the tab. Data is simply not persisted in that case; the app still works.
 */
const memory = new Map<string, string>();
let resolved = false;
let storage: Storage | null = null;

function backend(): Storage | null {
  if (resolved) return storage;
  resolved = true;
  try {
    const probe = "__mess_probe__";
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
    storage = window.localStorage;
  } catch {
    storage = null;
  }
  return storage;
}

/** True when writes actually persist (i.e. not an in-memory fallback). */
export function storagePersists(): boolean {
  return backend() !== null;
}

export const store = {
  getItem(key: string): string | null {
    const local = backend();
    if (!local) return memory.get(key) ?? null;
    try {
      return local.getItem(key);
    } catch {
      return memory.get(key) ?? null;
    }
  },
  setItem(key: string, value: string): void {
    // Keep the fallback copy current as well: a later read after storage
    // becomes unavailable still sees the last written value.
    memory.set(key, value);
    const local = backend();
    if (!local) return;
    try {
      local.setItem(key, value);
    } catch {
      /* quota or private mode: the in-memory copy stands in */
    }
  },
  removeItem(key: string): void {
    memory.delete(key);
    const local = backend();
    if (!local) return;
    try {
      local.removeItem(key);
    } catch {
      /* nothing to do */
    }
  },
};
