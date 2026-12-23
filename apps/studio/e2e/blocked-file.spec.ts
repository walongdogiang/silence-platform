import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "./fixtures";

// T-218: a write the core refuses outright (the fake's "locked-file" script writes
// `.claude/settings.local.json`) leaves a notice under the turn naming the file. The "Open in VS Code"
// button itself is not checked here: it only shows when `code` is on PATH (not on CI).
test("a refused file write shows which file the agent couldn't edit", async ({ studio }) => {
  const { win } = studio;
  await studio.send("locked-file");
  await expect(win.getByText("Fake reply: I may not edit that file.", { exact: true })).toBeVisible();
  const notice = win.getByRole("region", { name: "File the agent couldn't edit" });
  await expect(notice).toBeVisible();
  await expect(notice.getByText(".claude/settings.local.json", { exact: true })).toBeVisible();
  await expect(notice.getByText("blocked by a safety rule", { exact: false })).toBeVisible();
});

// T-274: the user edits the file in their own editor while its card waits, then clicks Allow: their version
// stays, and the chat says why nothing was written. The fake never writes; "not edited" is the core's answer.
test("Allow after the file changed writes nothing and says why", async ({ studio }) => {
  const { win, repo } = studio;
  await win.getByRole("button", { name: "Permission mode: Auto" }).click();
  await win.getByRole("menuitemradio", { name: /^Manual/ }).click();
  await studio.send("edit-files");
  const card = win.getByRole("alertdialog", { name: "Needs your approval" });
  await expect(card).toContainText("Allow editing README.md?");
  // The first edit moved the chat into its own worktree (T-228): the card's file is the one there.
  const list = execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: repo, encoding: "utf8" });
  const dir = [...list.matchAll(/^worktree (.+)$/gm)].map((m) => m[1]!).at(-1)!;
  const file = path.join(dir, "README.md");
  writeFileSync(file, "# mine\n");
  await card.getByRole("button", { name: /^Allow/ }).click();
  const notice = win.getByRole("region", { name: "File the agent couldn't edit" });
  await expect(notice).toContainText("README.md changed while you were deciding. That edit was not applied; the agent was told to read the file again.");
  expect(readFileSync(file, "utf8")).toBe("# mine\n");

  // The next card's file did not change: Allow works as always, and the notice is still there.
  await expect(card).toContainText("Allow creating new-note.md?");
  await card.getByRole("button", { name: /^Allow/ }).click();
  await expect(win.getByText("Fake reply: README.md not edited, new-note.md created.", { exact: true })).toBeVisible();
  await expect(notice).toHaveCount(1);
});
