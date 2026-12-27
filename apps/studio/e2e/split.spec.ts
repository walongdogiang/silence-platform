import { existsSync } from "node:fs";
import path from "node:path";
import { expect, showFiles, test } from "./fixtures";

// T-228: an Auto chat reads in the opened repo; the AI's first change moves it into its own worktree in the
// same turn. The fake AI's "ask" script runs `npm install` (soft-stopped in the repo, asked again there).
test("the AI's first change moves an Auto chat into its own worktree, and the turn goes on there", async ({ studio }) => {
  const { win } = studio;
  await studio.send("ask");
  await expect(win.getByText("Moving to its own worktree first.", { exact: true })).toBeVisible({ timeout: 20_000 });
  const banner = win.getByRole("note").filter({ hasText: "Own worktree" });
  await expect(banner).toContainText("because the AI started changing files");
  // The Explorer now shows the chat's own copy, not the opened folder.
  await showFiles(win);
  const copy = win.getByRole("img", { name: /^This chat's own copy \(worktree\): / });
  await expect(copy).toBeVisible();
  const where = ((await copy.getAttribute("aria-label")) ?? (await copy.getAttribute("title")) ?? "").replace(/^This chat's own copy \(worktree\): /, "");
  expect(existsSync(path.join(where, "README.md"))).toBe(true);
  expect(where.split(path.sep)).toContain("worktrees"); // outside the opened repo
  // The approval card shows in the worktree, and the same turn finishes there.
  await win.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(win.getByText("Fake reply: installed.", { exact: true })).toBeVisible();
  await expect(win.getByRole("button", { name: "Send" })).toBeVisible();

  // T-229: nothing was run in the chat's terminal, so it moved with the chat: the shell is in the worktree.
  await win.keyboard.press("Control+J");
  const terminalTab = win.getByRole("tab", { name: "Terminal", exact: true });
  if (await terminalTab.isVisible()) await terminalTab.click();
  const rows = win.locator(".xterm-rows");
  await win.locator(".xterm").click();
  await win.keyboard.type("echo $PWD");
  await win.keyboard.press("Enter");
  // The worktree folder's own name (the typed line has no such text); a full path may wrap in the pane.
  await expect(rows).toContainText(path.basename(where), { timeout: 20_000 });
});

// T-229: a terminal that already ran a command may be running something (a dev server): it stays in the old
// folder, and one line gives the `cd` to follow.
test("a terminal that ran a command stays put when the chat moves, with a cd line to follow", async ({ studio }) => {
  const { win } = studio;
  await studio.send("hello terminal");
  await expect(win.getByText("Fake reply: hello terminal")).toBeVisible();
  await win.keyboard.press("Control+J");
  const terminalTab = win.getByRole("tab", { name: "Terminal", exact: true });
  if (await terminalTab.isVisible()) await terminalTab.click();
  const rows = win.locator(".xterm-rows");
  await win.locator(".xterm").click();
  await win.keyboard.type("echo used-$((6*7))ok");
  await win.keyboard.press("Enter");
  await expect(rows).toContainText("used-42ok", { timeout: 20_000 });

  await studio.send("ask");
  await expect(win.getByText("Moving to its own worktree first.", { exact: true })).toBeVisible({ timeout: 20_000 });
  await showFiles(win);
  const copy = win.getByRole("img", { name: /^This chat's own copy \(worktree\): / });
  await expect(copy).toBeVisible();
  const where = ((await copy.getAttribute("aria-label")) ?? (await copy.getAttribute("title")) ?? "").replace(/^This chat's own copy \(worktree\): /, "");
  await expect(rows).toContainText("This terminal is still in the old folder", { timeout: 20_000 });
  await expect(rows).toContainText(path.basename(where));
  await win.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(win.getByText("Fake reply: installed.", { exact: true })).toBeVisible();
});
