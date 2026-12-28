// Discard on a worktree another chat works in (T-196): a fork shares its parent's copy, so the
// merge card refuses, says which chat still uses it, and deletes nothing.
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chatName, expect, test } from "./fixtures";

test("Discard refuses while a forked chat works in the same worktree", async ({ studio }) => {
  const { win, repo } = studio;

  await win.getByRole("button", { name: /^Worktree:/ }).click();
  await win.getByRole("menuitemradio", { name: "Worktree: always" }).click();
  await expect(win.locator(".wt-banner")).toBeVisible({ timeout: 20_000 });
  // Git names the copy: the second entry, after the opened folder.
  const worktree = execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: repo, encoding: "utf8" })
    .split("\n")
    .filter((l) => l.startsWith("worktree "))[1]!
    .slice("worktree ".length);
  const work = path.join(worktree, "work-in-progress.txt");
  writeFileSync(work, "not committed\n");
  await studio.send("work in the copy");
  await expect(win.getByText("Fake reply: work in the copy")).toBeVisible();

  const main = win.getByRole("main");
  // The answer's actions show on hover.
  await win.getByText("Fake reply: work in the copy").hover();
  await main.getByRole("button", { name: "Fork chat" }).click();
  await expect(chatName(win)).toHaveText(/^Fork · /, { timeout: 30_000 });
  await win.locator("aside.history-panel .history-open").first().click();
  await expect(chatName(win)).toHaveText("Work in the copy");

  const card = win.getByRole("region", { name: "Worktree changes" });
  await card.getByRole("button", { name: "Discard" }).click();
  await win.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();

  await expect(card.getByRole("alert")).toContainText(/Another chat \(“work in the copy”\) also works in this worktree\. Nothing was deleted\./i);
  expect(existsSync(work)).toBe(true);
});
