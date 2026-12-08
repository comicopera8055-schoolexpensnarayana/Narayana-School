import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vite-plus/test";

/**
 * The workspace preview embeds the app in a sandboxed, cross-origin iframe.
 * Three separate things had to be true for that frame to show anything, and
 * each one failed on its own:
 *
 *   1. `X-Frame-Options: SAMEORIGIN` refused the frame outright (blank panel).
 *   2. The sandboxed page has an opaque origin, so the hashed script and
 *      stylesheet were rejected by CORS unless the assets allow any origin.
 *   3. Reading `navigator.serviceWorker` throws inside such a frame, which
 *      crashed the app before it could render.
 *
 * These tests lock all three in.
 */
const headers = readFileSync(resolve(import.meta.dirname, "../public/_headers"), "utf8");

test("framing is allowed for the preview host without opening the app to anyone", () => {
  // X-Frame-Options cannot express an allow-list, so it must not be present;
  // frame-ancestors does the same job while permitting Freecode's hosts.
  // (Only header lines count — the file explains the change in a comment.)
  expect(headers).not.toMatch(/^\s*X-Frame-Options:/im);
  expect(headers).toMatch(/Content-Security-Policy:\s*frame-ancestors 'self'/);
  expect(headers).toMatch(/https:\/\/\*\.freecode\.build/);
  expect(headers).toMatch(/https:\/\/\*\.freecode\.page/);
});

test("hashed assets are readable from an opaque origin", () => {
  const block = headers.split(/\n(?=\S)/).find((section) => section.startsWith("/assets/*"));
  expect(block, "an /assets/* header rule must exist").toBeTruthy();
  expect(block).toMatch(/Access-Control-Allow-Origin: \*/);
  // Caching stays aggressive: these filenames are fingerprinted.
  expect(block).toMatch(/immutable/);
});

test("the service worker container is probed without throwing", async () => {
  const original = Object.getOwnPropertyDescriptor(Navigator.prototype, "serviceWorker");
  Object.defineProperty(Navigator.prototype, "serviceWorker", {
    configurable: true,
    get() {
      // This is what a sandboxed iframe really does.
      throw new Error("SecurityError: the context is sandboxed");
    },
  });
  try {
    const { swAvailable, swContainer } = await import("../src/lib/sw");
    expect(swContainer()).toBeNull();
    expect(swAvailable()).toBe(false);
  } finally {
    if (original) Object.defineProperty(Navigator.prototype, "serviceWorker", original);
    else delete (Navigator.prototype as unknown as Record<string, unknown>).serviceWorker;
  }
});

test("storage falls back to memory instead of throwing", async () => {
  const { store } = await import("../src/lib/safe-storage");
  const original = Object.getOwnPropertyDescriptor(Window.prototype, "localStorage");
  Object.defineProperty(Window.prototype, "localStorage", {
    configurable: true,
    get() {
      throw new Error("SecurityError: storage is not available");
    },
  });
  try {
    expect(() => store.setItem("probe", "1")).not.toThrow();
    expect(() => store.getItem("probe")).not.toThrow();
    expect(() => store.removeItem("probe")).not.toThrow();
  } finally {
    if (original) Object.defineProperty(Window.prototype, "localStorage", original);
    else delete (Window.prototype as unknown as Record<string, unknown>).localStorage;
  }
});
