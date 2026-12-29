// The Explorer and the code view show the open chat's own folder (T-082): a chat split into a
// worktree reads that copy, a chat in the opened folder reads the folder, also after a window reload.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, newChatButton, ownWorktree, showFiles } from "./fixtures";

test("the Explorer follows the folder of the open chat", async ({ studio }) => {
  const { win, repo } = studio;
  const explorer = await showFiles(win);
  const inChat = explorer.getByRole("treeitem", { name: "only-in-chat.txt" });
  const inMain = explorer.getByRole("treeitem", { name: "only-in-main.txt" });

  const worktree = await ownWorktree(win, repo);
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
  await expect(win.getByText("What should the AI do in")).toBeVisible();
  await showFiles(win); // each chat has its own tabs
  await expect(inMain).toBeVisible();
  await expect(inChat).toHaveCount(0);
  await expect(copyMark).toHaveCount(0);
  await expect(win.getByText("FROM_THE_WORKTREE")).toHaveCount(0);

  // Back to the first chat, then reload the window: the app must ask the core again.
  await win.getByRole("complementary", { name: "Chats" }).getByText("Work in the copy", { exact: true }).click();
  await expect(inChat).toBeVisible();
  await win.reload();
  // The window comes back on that chat, with its Files tab.
  await expect(inChat).toBeVisible({ timeout: 30_000 });
  await expect(inMain).toHaveCount(0);
});
