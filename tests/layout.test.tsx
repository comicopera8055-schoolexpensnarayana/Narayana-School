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
