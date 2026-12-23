import { expect, newChatButton, test } from "./fixtures";
import type { Page } from "@playwright/test";

// T-231: once a turn has ended, the history list must not show the chat as running, in any way a turn can end.
// "Running" shows as the star dot (`.history-dot.running`) and as that dot's tooltip + accessible name. The tooltip layer
// moves `title` into `data-tip` (and `aria-label`), so those are the attributes to look at.
const runningDot = (win: Page) => win.locator(".history-list .history-dot.running");
const runningTip = (win: Page) => win.locator('.history-list [data-tip="Running"], .history-list [aria-label="Running"]');

async function expectIdle(win: Page) {
  await expect(runningDot(win)).toHaveCount(0, { timeout: 10_000 });
  await expect(runningTip(win)).toHaveCount(0);
}

test("a plain turn ends: the history list stops showing Running", async ({ studio }) => {
  const { win } = studio;
  await studio.send("hello history");
  await expect(win.getByText("Fake reply: hello history")).toBeVisible();
  await expectIdle(win);
});

test("a chat that ends while another chat is open stops showing Running", async ({ studio }) => {
  const { win } = studio;
  await studio.send("later");
  await expect(runningDot(win)).toHaveCount(1);
  await newChatButton(win).click();
  await expect(win.getByRole("main").getByRole("tab")).toHaveCount(2);
  // The first chat is still running in the background, then ends on its own.
  await expect(runningDot(win)).toHaveCount(1);
  await expectIdle(win);
  await win.locator(".history-list .history-open").filter({ hasText: /later/i }).first().click();
  await expect(win.getByText("Fake reply after a pause.")).toBeVisible();
  await expectIdle(win);
});

test("answering an approval card, then the turn ends: no Running left", async ({ studio }) => {
  const { win } = studio;
  await studio.send("ask");
  await expect(win.getByText("Moving to its own worktree first.", { exact: true })).toBeVisible({ timeout: 20_000 });
  await win.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(win.getByText("Fake reply: installed.", { exact: true })).toBeVisible();
  await expectIdle(win);
});

test("Stop ends the turn: no Running left", async ({ studio }) => {
  const { win } = studio;
  await studio.send("slow");
  await expect(runningDot(win)).toHaveCount(1);
  await win.getByRole("button", { name: "Stop" }).click();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible({ timeout: 10_000 });
  await expectIdle(win);
});

test("a chat that split into its own worktree ends: the other chat's list shows no Running either", async ({ studio }) => {
  const { win } = studio;
  await studio.send("ask");
  await expect(win.getByText("Moving to its own worktree first.", { exact: true })).toBeVisible({ timeout: 20_000 });
  await win.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(win.getByText("Fake reply: installed.", { exact: true })).toBeVisible();
  await newChatButton(win).click();
  await expect(win.getByRole("main").getByRole("tab")).toHaveCount(2);
  await expectIdle(win);
});

test("a tip that is on screen when the turn ends goes away on its own", async ({ studio }) => {
  const { win } = studio;
  await studio.send("later");
  // One chat only: the row cannot move, so the pointer stays on the dot and only the label can take the tip away.
  await expect(runningDot(win)).toHaveCount(1);
  await runningDot(win).hover();
  await expect(win.locator(".app-tip")).toHaveText(/Running/, { timeout: 5_000 });
  await expect(win.getByText("Fake reply after a pause.")).toBeVisible({ timeout: 10_000 });
  // Only that tip: the row may move under the pointer when the chat gets its title, and then the title's own tip shows.
  await expect(win.locator(".app-tip", { hasText: "Running" })).toHaveCount(0);
  await expectIdle(win);
});
