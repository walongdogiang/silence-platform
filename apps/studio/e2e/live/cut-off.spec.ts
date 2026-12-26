// Real Claude CLI (a little quota, on Haiku), run by hand after changing how an interrupted chat goes on (T-359): Studio is
// killed in the middle of a command, and after Continue Claude finishes the work in the same conversation.
// Run: `pnpm --filter @silence/studio exec playwright test --project=live e2e/live/cut-off.spec.ts` after a build.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { killStudio, launchStudio, openNewChat, startAgain, type Studio } from "../fixtures";

let studio: Studio | undefined;
test.afterEach(async () => {
  await studio?.dispose();
  studio = undefined;
});

/** Every `name` under the run's folder: the chat may have moved into its own worktree. PowerShell writes UTF-16. */
const found = (root: string, name: string): string[] =>
  readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((f) => path.basename(f) === name && !f.includes(".git"))
    .map((f) => readFileSync(path.join(root, f), "utf8").replace(/[^\x20-\x7e\n]/g, ""));

/** Until `done`, allowing what the core asks about: it all happens in this run's throwaway repo. */
const until = (page: Page, done: () => void, timeout: number) =>
  expect(async () => {
    const allow = page.getByRole("button", { name: /^Allow\b/ }).first();
    if (await allow.isVisible()) await allow.click();
    done();
  }).toPass({ timeout, intervals: [1_000] });

test("real Claude: killed during a command, then Continue finishes the work", async () => {
  test.setTimeout(360_000);
  studio = await launchStudio({ fakeAi: false });
  const { win } = studio;
  const root = path.dirname(studio.dataDir);
  await openNewChat(win);
  await expect(async () => {
    await win.keyboard.press("Escape");
    await win.getByRole("button", { name: "AI, model and effort" }).click();
    await win.getByRole("menuitem", { name: /Haiku/ }).first().click({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await studio.send("The secret word is papaya. Run exactly this with the Bash tool: `echo started >> log.txt && sleep 45 && echo finished >> log.txt`. After it, write the secret word into word.txt.");
  await until(win, () => expect(found(root, "log.txt").join()).toContain("started"), 150_000);
  await win.waitForTimeout(7_000);
  await killStudio(studio);
  expect(found(root, "word.txt")).toEqual([]);

  const app = await startAgain(studio);
  try {
    const page = await app.firstWindow();
    await page.locator(".history-item", { hasText: "Interrupted" }).locator(".history-open").click({ timeout: 60_000 });
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await until(page, () => expect(found(root, "word.txt").join().trim()).toBe("papaya"), 180_000);
    await until(page, () => expect(found(root, "log.txt").join()).toContain("finished"), 60_000);
    await expect(page.getByRole("button", { name: "Stop" })).toBeHidden({ timeout: 60_000 });
    console.log("log.txt:", JSON.stringify(found(root, "log.txt")));
    console.log((await page.getByRole("main").innerText()).slice(-1500));
  } finally {
    await app.close().catch(() => {});
  }
});
