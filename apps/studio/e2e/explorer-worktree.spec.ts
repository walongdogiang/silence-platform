// The Explorer and the code view show the open chat's own folder (T-082): a chat split into a
// worktree reads that copy, a chat in the opened folder reads the folder, also after a window reload.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, newChatButton, showFiles } from "./fixtures";

test("the Explorer follows the folder of the open chat", async ({ studio }) => {
  const { win, repo } = studio;
  const explorer = await showFiles(win);
  const inChat = explorer.getByRole("treeitem", { name: "only-in-chat.txt" });
  const inMain = explorer.getByRole("treeitem", { name: "only-in-main.txt" });

  await win.getByRole("button", { name: /^Worktree:/ }).click();
  await win.getByRole("menuitemradio", { name: "Worktree: always" }).click();
  const banner = win.locator(".wt-banner");
  await expect(banner).toBeVisible({ timeout: 20_000 });
  // Git names the copy: the second entry, after the opened folder.
  const worktree = execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: repo, encoding: "utf8" })
    .split("\n")
    .filter((l) => l.startsWith("worktree "))[1]!
    .slice("worktree ".length);
  await studio.send("work in the copy");
  await expect(win.getByText("Fake reply: work in the copy")).toBeVisible();

  writeFileSync(path.join(worktree, "only-in-chat.txt"), "FROM_THE_WORKTREE\n");
  writeFileSync(path.join(repo, "only-in-main.txt"), "FROM_THE_MAIN_FOLDER\n");
  await expect(inChat).toBeVisible();
  await expect(inMain).toHaveCount(0);
  const copyMark = explorer.getByRole("img", { name: /own copy/ });
  await expect(copyMark).toBeVisible();
  await inChat.click();
  await expect(win.getByText("FROM_THE_WORKTREE")).toBeVisible();

  // A second chat runs in the opened folder: tree and open file go back to it.
  await newChatButton(win).click();
  await expect(win.getByText("How do you want to start?")).toBeVisible();
  await showFiles(win); // each chat has its own tabs
  await expect(inMain).toBeVisible();
  await expect(inChat).toHaveCount(0);
  await expect(copyMark).toHaveCount(0);
  await expect(win.getByText("FROM_THE_WORKTREE")).toHaveCount(0);

  // Back to the first chat, then reload the window: the app must ask the core again.
  await win.getByRole("main").getByRole("button", { name: "Work in the copy", exact: true }).click();
  await expect(inChat).toBeVisible();
  await win.reload();
  // The window comes back on the newest tab: the plain chat, in the opened folder, with its Files tab.
  await expect(inMain).toBeVisible({ timeout: 30_000 });
  await win.getByRole("main").getByRole("button", { name: "Work in the copy", exact: true }).click();
  await expect(inChat).toBeVisible();
  await expect(inMain).toHaveCount(0);
});
