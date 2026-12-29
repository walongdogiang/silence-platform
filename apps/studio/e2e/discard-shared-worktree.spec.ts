// Discard on a worktree another chat works in (T-196): a fork shares its parent's copy, so the
// chat details say which chat still uses it instead of asking, and nothing is deleted.
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chatName, expect, ownWorktree, test } from "./fixtures";

test("Discard refuses while a forked chat works in the same worktree", async ({ studio }) => {
  const { win, repo } = studio;

  const worktree = await ownWorktree(win, repo);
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

  // Said before anything is asked (T-198), and there is nothing to confirm.
  await win.getByRole("button", { name: "Worktree actions" }).click();
  await win.getByRole("menuitem", { name: "Discard…" }).click();
  const dialog = win.getByRole("alertdialog", { name: "Another chat works in this worktree" });
  await expect(dialog).toContainText(/“work in the copy” uses the same folder/i);
  await expect(dialog.getByRole("button")).toHaveText(["Close"]);
  await dialog.getByRole("button", { name: "Close" }).click();
  expect(existsSync(work)).toBe(true);
});
