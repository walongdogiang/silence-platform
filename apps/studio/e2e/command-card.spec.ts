// Commands of an answer with a Run button (T-394). The fake gives the commands; they run for real, in the chat's folder.
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { TestInfo } from "@playwright/test";
import { expect, openNewChat, test } from "./fixtures";
import { camera, faintTexts, openPhone, rpc, withPhoneStudio } from "./phoneApp";

const TURN = { timeout: 90_000 };
/** A shell with the user's profile takes seconds to start on a busy computer. */
const RUN = { timeout: 45_000 };
const PORT = 47704;

test("Studio: a command runs from its card, answers, stops, asks first and is still there after a reload", async ({ studio }, info: TestInfo) => {
  test.setTimeout(300_000);
  const { win, app, repo } = studio;
  writeFileSync(path.join(repo, "ask.js"), "console.log('Your name?');\nprocess.stdin.once('data', (d) => console.log('Hello ' + String(d).trim()));\nsetInterval(() => {}, 1000);\n");
  const card = (command: string) => win.locator(".cmd-card", { hasText: command });
  const run = (command: string) => card(command).getByRole("button", { name: /^Run in / });
  const pictures = async (name: string) => {
    for (const theme of ["dark", "light"]) {
      await win.evaluate((v) => (document.documentElement.dataset.theme = v), theme);
      await win.screenshot({ path: info.outputPath(`${name}-${theme}.png`), animations: "disabled" });
    }
    await win.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  };

  await studio.send("give-commands");
  await expect(win.locator(".cmd-card")).toHaveCount(6, TURN);
  // Nothing to click where the user has to fill something in.
  await expect(card("git switch").getByRole("button")).toHaveCount(1);
  expect(await win.locator(".cmd-card").first().evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("1px");
  await pictures("idle");

  await run("git status").click();
  await expect(card("git status")).toContainText(/Done in \d+s/, RUN);
  await expect(card("git status")).toContainText("ask.js");
  await run("git show").click();
  await expect(card("git show")).toContainText(/Failed after \d+s \(exit code 128\)/, RUN);
  await expect(card("git show").locator(".cmd-out")).toContainText("no-such-commit");

  // Not known: asked once, then it runs and waits for an answer typed into the terminal.
  await run("node ask.js").click();
  await expect(card("node ask.js")).toContainText("First time in this project.");
  await card("node ask.js").getByRole("button", { name: "Run", exact: true }).click();
  await expect(card("node ask.js")).toContainText("Your name?", RUN);
  await run("git reset").click();
  await expect(card("git reset").getByRole("button", { name: "Run anyway" })).toBeVisible();
  await run("rm -rf").click();
  await expect(card("rm -rf")).toContainText("5ilence does not run this.");
  await pictures("states");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(700, 720));
  await pictures("states-narrow");
  expect(await win.locator(".cmd-card").evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth))).toBe(true);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1280, 800));
  await card("git reset").getByRole("button", { name: "Cancel" }).click();
  await expect(card("git reset").locator(".cmd-body")).toHaveCount(0);

  await card("node ask.js").getByRole("button", { name: "Show terminal" }).click();
  await expect(win.locator(".term-runs button[aria-pressed='true']")).toHaveText("node ask.js");
  await expect(win.locator(".xterm")).toBeVisible();
  await win.waitForTimeout(300);
  await win.keyboard.type("Mai");
  await win.keyboard.press("Enter");
  await expect(card("node ask.js")).toContainText("Hello Mai", RUN);
  await pictures("terminal");

  await win.reload();
  await expect(card("node ask.js")).toContainText("Running", TURN);
  await expect(card("node ask.js")).toContainText("Hello Mai");
  await expect(card("git show")).toContainText("exit code 128");
  const at = Date.now();
  await card("node ask.js").getByRole("button", { name: "Stop" }).click();
  await expect(card("node ask.js")).toContainText("Stopped after", { timeout: 10_000 });
  expect(Date.now() - at).toBeLessThan(5000);
  await run("node ask.js").click(); // known by now
  await expect(card("node ask.js")).toContainText("Your name?", RUN);
  await card("node ask.js").getByRole("button", { name: "Stop" }).click();
  await expect(card("node ask.js")).toContainText("Stopped after", { timeout: 10_000 });

  await card("git show").getByRole("button", { name: "Ask the AI to fix it" }).click();
  await expect(win.locator(".composer textarea")).toHaveValue(/This command failed \(exit code 128\)[\s\S]*git show no-such-commit[\s\S]*fatal/);
});

test("phone: Run asks the AI to run it; the phone itself cannot", async ({}, info) => {
  test.setTimeout(240_000);
  await withPhoneStudio(PORT, async (studio) => {
    const { win, repo } = studio;
    await openNewChat(win);
    await studio.send("give-commands");
    await expect(win.locator(".cmd-card")).toHaveCount(6, TURN);
    await rpc(win, "phone.set", { allow: repo });
    const { page, calls } = await openPhone(studio, PORT);
    const shot = camera(page, info);
    await page.locator(".line .go").first().click();
    const card = page.locator(".cmd", { hasText: "git status --short" });
    await expect(card).toBeVisible(TURN);
    await expect(page.locator(".cmd", { hasText: "git switch" }).getByRole("button", { name: "Let the AI run it" })).toHaveCount(0);
    await card.getByRole("button", { name: "Let the AI run it" }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    for (const look of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: look });
      await shot(`command-${look}`);
      expect(await faintTexts(page)).toEqual([]);
    }
    await card.locator(".primary").click();
    await expect(page.getByText("Fake reply: Run this command and tell me how it went: `git status --short`").or(page.locator(".md", { hasText: "Fake reply: Run this command" }))).toBeVisible(TURN);
    expect(calls.map((c) => c.method).filter((m) => m.startsWith("terminal."))).toEqual([]);
  });
});
