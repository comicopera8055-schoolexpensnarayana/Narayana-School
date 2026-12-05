import { expect, test, beforeEach } from "vite-plus/test";
import { render, screen, cleanup, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import App from "../src/App";

beforeEach(() => {
  cleanup();
  localStorage.clear();
  window.innerWidth = 412;
});

test("mobile shell exposes the four tabs and a quick-add FAB", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: /Load a sample month/i }));
  const nav = screen.getAllByRole("navigation", { name: "Main" }).at(-1)!;
  expect(within(nav).getAllByRole("button")).toHaveLength(4);
  expect(screen.getByRole("button", { name: "Quick add" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Quick add" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("Book an expense")).toBeTruthy();
  await user.click(within(dialog).getByText("Mark vacation"));
  expect(await screen.findByRole("heading", { name: /Mark a vacation range/i })).toBeTruthy();
});

test("the FAB sits above the tab bar on a notched iPhone", async () => {
  // Regression: the FAB used a fixed 76px offset while the bar grows by
  // env(safe-area-inset-bottom) on iPhones with a home indicator. The bar
  // reached ~94px, so the FAB overlapped it and covered the Billing tab.
  // Geometry cannot be measured in happy-dom, so pin the shared variable.
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: /Load a sample month/i }));

  const nav = screen.getAllByRole("navigation", { name: "Main" }).at(-1)!;
  const fab = screen.getByRole("button", { name: "Quick add" });

  // Both offset from the same measured height, so they cannot drift apart.
  expect(nav.classList.contains("bottom-nav")).toBe(true);
  expect(fab.style.bottom).toBe("calc(var(--nav-h) + 0.75rem)");
});
