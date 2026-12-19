import { existsSync } from "node:fs";
import path from "node:path";
import { expect, test } from "./fixtures";

// T-228: an Auto chat reads in the opened repo; the AI's first change moves it into its own worktree in the
// same turn. The fake AI's "ask" script runs `npm install` (soft-stopped in the repo, asked again there).
test("the AI's first change moves an Auto chat into its own worktree, and the turn goes on there", async ({ studio }) => {
  const { win } = studio;
  await studio.send("ask");
  await expect(win.getByText("Moving to its own worktree first.", { exact: true })).toBeVisible({ timeout: 20_000 });
  const banner = win.getByRole("note").filter({ hasText: "Own worktree" });
  await expect(banner).toContainText("because the AI started changing files");
  // The Explorer now shows the chat's own copy, not the opened folder.
  const copy = win.getByRole("img", { name: /^This chat's own copy \(worktree\): / });
  await expect(copy).toBeVisible();
  const where = ((await copy.getAttribute("aria-label")) ?? (await copy.getAttribute("title")) ?? "").replace(/^This chat's own copy \(worktree\): /, "");
  expect(existsSync(path.join(where, "README.md"))).toBe(true);
  expect(where.split(path.sep)).toContain("worktrees"); // outside the opened repo
  // The approval card shows in the worktree, and the same turn finishes there.
  await win.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(win.getByText("Fake reply: installed.", { exact: true })).toBeVisible();
  await expect(win.getByRole("button", { name: "Send" })).toBeVisible();
});
