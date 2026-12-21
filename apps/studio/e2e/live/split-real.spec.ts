import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { launchStudio, openNewChat, type Studio } from "../fixtures";

// T-228 by hand, real Claude (Haiku, a few short turns): two questions do not split; the third asks for a change
// and the chat moves to its own worktree in the same turn, where the file is changed. The chat's terminal
// (opened before, nothing run in it) follows into the worktree (T-229).
let studio: Studio | undefined;
test.afterEach(async () => {
  await studio?.dispose();
  studio = undefined;
});

test("real Claude: questions stay in the repo, the first change moves the chat to a worktree", async () => {
  test.setTimeout(420_000);
  studio = await launchStudio({ fakeAi: false });
  const { win } = studio;
  const composer = await openNewChat(win);
  await expect(async () => {
    await win.keyboard.press("Escape");
    await win.getByRole("button", { name: "AI, model and effort" }).click();
    await win.getByRole("menuitem", { name: /Haiku/ }).first().click({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await win.keyboard.press("Escape");
  const banner = win.getByRole("note").filter({ hasText: "Own worktree" });
  const idle = win.getByRole("button", { name: "Send" });

  await composer.fill("Without changing anything: what is the first line of README.md? Use only the Read tool, no shell commands. Answer in one short sentence.");
  await composer.press("Enter");
  await expect(idle).toBeVisible({ timeout: 120_000 });
  await composer.fill("Without changing anything: how many lines does README.md have? Use only the Read tool, no shell commands. Answer in one short sentence.");
  await composer.press("Enter");
  await expect(idle).toBeVisible({ timeout: 120_000 });
  await expect(banner).toHaveCount(0);

  // T-229: open the chat's terminal while it still reads in the repo; nothing is run in it.
  await win.keyboard.press("Control+J");
  const terminalTab = win.getByRole("tab", { name: "Terminal", exact: true });
  if (await terminalTab.isVisible()) await terminalTab.click();
  const rows = win.locator(".xterm-rows");
  await expect(rows).toContainText("PS ", { timeout: 30_000 });

  await composer.fill("Now append the line 'hello from the split test' to the end of README.md.");
  await composer.press("Enter");
  // Auto-mode may ask before the edit: allow it.
  const allow = win.getByRole("button", { name: "Allow", exact: true });
  await expect(banner).toBeVisible({ timeout: 180_000 });
  await expect(banner).toContainText("because the AI started changing files");
  for (let i = 0; i < 40 && !(await idle.isVisible()); i++) {
    if (await allow.isVisible().catch(() => false)) await allow.click().catch(() => undefined);
    await win.waitForTimeout(3_000);
  }
  await expect(idle).toBeVisible({ timeout: 60_000 });
  const copy = win.getByRole("img", { name: /^This chat's own copy \(worktree\): / });
  const label = (await copy.getAttribute("aria-label")) ?? "";
  const where = label.replace(/^This chat's own copy \(worktree\): /, "");
  expect(where.split(path.sep)).toContain("worktrees");
  expect(readFileSync(path.join(where, "README.md"), "utf8")).toContain("hello from the split test");
  expect(existsSync(where)).toBe(true);

  // T-229: the unused terminal moved with the chat: its shell is now in the worktree.
  await win.locator(".xterm").click();
  await win.keyboard.type("echo $PWD");
  await win.keyboard.press("Enter");
  await expect(rows).toContainText(path.basename(where), { timeout: 30_000 });
});
