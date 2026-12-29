// Merging a chat's own worktree from the chat details (T-372.6). Git is real; the fake AI really resolves the conflict.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, ownWorktree, test } from "./fixtures";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

test("a conflict is handed to the AI, then the chat merges; how it went stays in the chat with the details hidden", async ({ studio }, info) => {
  test.setTimeout(180_000);
  const { win, app, repo } = studio;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1366, 768));
  const shot = (name: string) => win.screenshot({ path: info.outputPath(`${name}.png`) });
  const main = win.getByRole("main");
  const own = win.getByRole("group", { name: "Worktree changes" });
  // CI has no git identity, and here the test, the core and the fake AI all commit.
  git(repo, "config", "user.name", "e2e");
  git(repo, "config", "user.email", "e2e@example.com");
  const worktree = await ownWorktree(win, repo);
  writeFileSync(path.join(worktree, "README.md"), "# from the chat\n");
  await studio.send("hello");
  await expect(main.getByText("Fake reply: hello")).toBeVisible();
  const merge = own.getByRole("button", { name: "Merge into main" });
  await expect(merge).toBeEnabled();
  await own.getByRole("button", { name: "1 file" }).click();
  await expect(own.locator(".wt-files")).toContainText("README.md");
  await shot("ready");

  writeFileSync(path.join(repo, "README.md"), "# from main\n");
  git(repo, "commit", "-q", "-am", "main edit");
  const head = git(repo, "rev-parse", "HEAD");
  await merge.click();
  await expect(own.getByRole("alert")).toContainText("README.md");
  expect(git(repo, "rev-parse", "HEAD")).toBe(head);
  expect(git(repo, "status", "--porcelain")).toBe("");
  await expect(main.getByText(/^Merge into main stopped: conflicts in 1 file\./)).toBeVisible();
  await shot("conflict");
  // A small window, in the light theme: nothing in the column is cut off.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1000, 700));
  await win.evaluate(() => (document.documentElement.dataset.theme = "light"));
  await expect(own).toBeVisible();
  expect(await own.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await shot("conflict-small-light");

  // The page is loaded again, with a merge left half done in the worktree: the block is still there, and says so.
  expect(() => execFileSync("git", ["merge", "main"], { cwd: worktree, stdio: "ignore" })).toThrow();
  await win.reload();
  await expect(own.getByRole("alert")).toContainText("A merge is not finished here", { timeout: 30_000 });

  // A draft is not touched by the button.
  const box = win.getByRole("textbox", { name: /for skills, @ for context/ });
  await box.fill("my draft");
  await own.getByRole("button", { name: "Ask the AI to fix it" }).click();
  await expect(main.getByText("Fake reply: conflict resolved.")).toBeVisible({ timeout: 30_000 });
  await expect(box).toHaveValue("my draft");
  await expect(own.getByRole("alert")).toHaveCount(0);
  await merge.click();
  await expect(own.getByRole("status")).toContainText(/Merged 1 file into main \(/);
  expect(readFileSync(path.join(repo, "README.md"), "utf8").replace(/\r/g, "")).toBe("# from the chat\n# from main\n");
  await shot("merged");

  await win.keyboard.press("Control+Alt+U");
  await expect(own).toHaveCount(0);
  await expect(main.getByText(/^Merged 1 file into main \(/)).toBeVisible();
});

test("Discard asks first, then the chat goes on in the main folder", async ({ studio }) => {
  const { win, repo } = studio;
  const worktree = await ownWorktree(win, repo);
  writeFileSync(path.join(worktree, "new.txt"), "x\n");
  await studio.send("hello");
  await expect(win.getByRole("main").getByText("Fake reply: hello")).toBeVisible();
  await win.getByRole("button", { name: "Worktree actions" }).click();
  await win.getByRole("menuitem", { name: "Discard…" }).click();
  await win.getByRole("alertdialog", { name: "Discard this worktree?" }).getByRole("button", { name: "Discard" }).click();
  await expect(win.getByRole("main").getByText(/^Worktree discarded\./)).toBeVisible({ timeout: 20_000 });
  expect(git(repo, "worktree", "list").split("\n")).toHaveLength(1);
  await expect(win.getByRole("textbox", { name: /for skills, @ for context/ })).toBeFocused();
});
