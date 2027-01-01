// T-372.15: a start, New chat and coming back from the tray show a new chat with what happened since; never in place of what the user or
// the AI is in the middle of. The ring under the chat list says what the AI last reported.
import type { ElectronApplication, Page } from "@playwright/test";
import { blankChat, chatName, expect, newChatButton, startAgain, test, type Studio } from "./fixtures";

const since = (win: Page) => win.getByRole("region", { name: "Since you were last here" });
const rows = (win: Page) => since(win).getByRole("button");
const box = (win: Page) => win.locator(".composer textarea");
const sendable = (win: Page) => expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible({ timeout: 20_000 });
const newChat = async (win: Page) => {
  await newChatButton(win).click();
  await expect(blankChat(win)).toBeVisible();
  await expect(win.getByRole("button", { name: /^Worktree:/ })).toBeVisible();
};
const hide = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
/** Open it from the tray; for the window `minutes` have gone by. */
const showAfter = (app: ElectronApplication, minutes: number) =>
  app.evaluate(({ app: a }, ms) => {
    const now = Date.now;
    Date.now = () => now() + ms;
    a.emit("second-instance");
    setTimeout(() => (Date.now = now), 500);
  }, minutes * 60_000);
const say = async (studio: Studio, text: string) => {
  await studio.send(text);
  await expect(studio.win.getByText(`Fake reply: ${text}`, { exact: true })).toBeVisible();
  await sendable(studio.win);
};

test("a new chat lists what waits, failed or is done, and nothing else; a click opens it", async ({ studio }, info) => {
  test.setTimeout(120_000);
  const { win } = studio;
  // Nothing happened yet.
  await expect(blankChat(win)).toHaveText("What should the AI do in repo?");
  await expect(since(win)).toHaveCount(0);
  await say(studio, "seen already");
  await newChat(win);
  await studio.send("question");
  await expect(win.getByRole("dialog", { name: "Claude is asking you" })).toBeVisible();
  await newChat(win);
  const at = await box(win).boundingBox();
  await expect(rows(win)).toHaveCount(1);
  await studio.send("later");
  await newChat(win);
  // The one that runs is not listed until it is done; the box stays where it is.
  await expect(rows(win)).toHaveText([/Question.*Waiting for your answer/, /Later.*Done, not opened yet/]);
  expect(await box(win).boundingBox()).toEqual(at);
  for (const [w, h] of [[1366, 728], [1100, 720]] as const) {
    await studio.app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]!.setSize(s[0]!, s[1]!), [w, h]);
    for (const theme of ["dark", "light"]) {
      await win.evaluate((t) => void (document.documentElement.dataset.theme = t), theme);
      await win.waitForTimeout(250);
      await win.screenshot({ path: info.outputPath(`start-${w}-${theme}.png`), animations: "disabled" });
    }
  }
  // Its menus have room below.
  const triggers = win.locator('.composer-stack button[aria-haspopup="menu"]');
  expect(await triggers.count()).toBe(5);
  for (let i = 0; i < 5; i++) {
    await triggers.nth(i).click();
    const menu = win.locator(".mode-menu").first();
    await expect(menu).toBeVisible();
    await win.screenshot({ path: info.outputPath(`menu-${i}.png`), animations: "disabled" });
    const r = (await menu.boundingBox())!;
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.y + r.height).toBeLessThanOrEqual(await win.evaluate(() => innerHeight));
    await win.keyboard.press("Escape");
    if (await menu.isVisible()) await triggers.nth(i).click();
    await expect(menu).toBeHidden();
  }
  await rows(win).filter({ hasText: "Later" }).click();
  await expect(chatName(win)).toHaveText("Later");
  await expect(since(win)).toHaveCount(0);
  await newChat(win);
  await expect(rows(win)).toHaveCount(1);
});

test("at most five; a start shows them, unless Settings say to open the last chat", async ({ studio }) => {
  test.setTimeout(150_000);
  const { win } = studio;
  await say(studio, "alpha");
  // More of them than fit, without a turn for each.
  await expect.poll(() => win.evaluate(() => localStorage.getItem("silence.chat.history") ?? "")).toContain("Fake reply: alpha");
  await win.evaluate(() => {
    const key = "silence.chat.history";
    const xs = JSON.parse(localStorage.getItem(key)!) as { id: string }[];
    const one = xs.find((x) => (x as { started?: boolean }).started)!;
    const more = Array.from({ length: 7 }, (_, i) => ({ ...one, id: `c${i}`, sessionId: `s${i}`, title: `Copy ${i}`, titleSource: "user", unread: true, updatedAt: Date.now() - i * 1000 }));
    addEventListener("beforeunload", () => localStorage.setItem(key, JSON.stringify([...xs, ...more])));
  });
  await win.reload();
  // A reload goes back to the chat.
  await expect(chatName(win)).toHaveText("Alpha");
  await win.waitForTimeout(1_000);
  await studio.app.close();
  let app = await startAgain(studio);
  try {
    let w = await app.firstWindow();
    await expect(blankChat(w)).toBeVisible({ timeout: 30_000 });
    await expect(w.getByText("Open a project folder to start")).toHaveCount(0);
    await expect(rows(w)).toHaveCount(5);
    await expect(rows(w).first()).toContainText("Copy 0");
    await w.getByRole("button", { name: "Settings", exact: true }).click();
    await w.getByRole("switch", { name: "Open the last chat when 5ilence starts" }).click();
    await w.keyboard.press("Escape");
    await rows(w).filter({ hasText: "Copy 1" }).click();
    await expect(chatName(w)).toHaveText("Copy 1");
    await w.waitForTimeout(1_000);
    await app.close();
    app = await startAgain(studio);
    w = await app.firstWindow();
    await expect(chatName(w)).toHaveText("Copy 1", { timeout: 30_000 });
    await expect(blankChat(w)).toHaveCount(0);
  } finally {
    await app.close().catch(() => {});
  }
});

test("back from the tray after more than 30 minutes: a new chat, and the chat that ended meanwhile is listed", async ({ studio }) => {
  test.setTimeout(150_000);
  const { win, app } = studio;
  await say(studio, "alpha");
  await hide(app);
  await showAfter(app, 29);
  await win.waitForTimeout(1_000);
  await expect(chatName(win)).toHaveText("Alpha");

  await studio.send("later");
  await hide(app);
  await expect(win.getByText("Fake reply after a pause.")).toHaveCount(1);
  await expect(win.locator(".history-item .history-dot.done")).toHaveCount(1);
  await showAfter(app, 31);
  await expect(blankChat(win)).toBeVisible();
  await expect(rows(win)).toHaveText([/Alpha.*Done, not opened yet/]);

  // Seen again soon: it stays, and is read.
  await rows(win).click();
  await studio.send("later");
  await hide(app);
  await expect(win.locator(".history-item .history-dot.done")).toHaveCount(1);
  await showAfter(app, 1);
  await expect(win.locator(".history-item .history-dot.done")).toHaveCount(0);
  await expect(chatName(win)).toHaveText("Alpha");
});

test("back from the tray it does not take the place of a chat that waits or runs, nor of what is being typed", async ({ studio }) => {
  test.setTimeout(150_000);
  const { win, app } = studio;
  const stays = async (name: string) => {
    await hide(app);
    await showAfter(app, 60);
    await win.waitForTimeout(1_000);
    await expect(chatName(win)).toHaveText(name);
  };
  await say(studio, "alpha");
  await box(win).fill("half a thou");
  await stays("Alpha");
  await expect(box(win)).toHaveValue("half a thou");
  await box(win).fill("");
  await newChat(win);
  await studio.send("question");
  await expect(win.getByRole("dialog", { name: "Claude is asking you" })).toBeVisible();
  await stays("Question");
  await newChat(win);
  await studio.send("slow");
  await expect(win.getByText("Running a slow command.")).toBeVisible();
  await stays("Slow");
});

test("the ring says what the AI last reported, and nothing it does not know", async ({ studio }, info) => {
  const { win, app } = studio;
  const report = (claude: object, codex: object = {}) => app.evaluate(({ BrowserWindow }, limits) => BrowserWindow.getAllWindows()[0]!.webContents.send("silence-event", { ai_limits: { limits } }), { claude, codex });
  const ring = win.locator("aside.history-panel button.quota-ring");
  await expect(ring).toHaveAccessibleName("Claude: No recent report");
  await expect(ring).toHaveText("");
  const resets_at = Date.now() + 3600_000;
  await report({ use: { at: Date.now(), used: 0.42, resets_at } });
  await expect(ring).toHaveText("42%");
  await expect(ring).toHaveAccessibleName(/^Claude: 42% used · resets \d/);
  await report({ use: { at: Date.now(), used: 0.86, resets_at } });
  await expect(ring).toHaveClass(/warn/);
  // Not out: nothing over the message box.
  await expect(win.locator(".quota-bar")).toHaveCount(0);
  await ring.click();
  const list = win.getByRole("dialog", { name: "Usage limits" });
  await expect(list).toContainText("Codex");
  await win.screenshot({ path: info.outputPath("ring.png"), animations: "disabled" });
  await win.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  // Past the reset nobody knows.
  await report({ use: { at: Date.now(), used: 0.9, resets_at: Date.now() + 1_500 } });
  await expect(ring).toHaveText("90%");
  await expect(ring).toHaveText("", { timeout: 10_000 });
  await expect(ring).toHaveAccessibleName("Claude: No recent report");
  // Two that reset one after the other: both numbers go, with nothing else happening.
  const at = Date.now();
  await report({ use: { at, used: 0.3, resets_at: at + 1_500 } }, { use: { at, used: 0.4, resets_at: at + 4_000 } });
  await ring.click();
  await expect(list).toContainText("40% used");
  await expect(ring).toHaveText("", { timeout: 10_000 });
  await expect(list).not.toContainText("% used", { timeout: 10_000 });
});

test("what is written at a start, before the core is up, stays in the box: also when the last run left an unused chat", async ({ studio }) => {
  test.setTimeout(90_000);
  await say(studio, "alpha");
  await newChat(studio.win);
  await studio.win.waitForTimeout(1_000);
  await studio.app.close();
  studio.env.SILENCE_E2E_CORE_DELAY_MS = "4000";
  const app = await startAgain(studio);
  try {
    const win = await app.firstWindow();
    await box(win).fill("written early");
    await expect(win.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    await expect(win.getByRole("button", { name: /^Worktree:/ })).toBeVisible({ timeout: 30_000 });
    await expect(box(win)).toHaveValue("written early");
    await win.getByRole("button", { name: "Send", exact: true }).click();
    await expect(win.getByText("Fake reply: written early", { exact: true })).toBeVisible();
    await expect(win.locator(".history-item")).toHaveCount(2);
  } finally {
    await app.close().catch(() => {});
  }
});

test("a tool opened at a start, before the core is up, stays open", async ({ studio }) => {
  test.setTimeout(90_000);
  await say(studio, "alpha");
  await studio.app.close();
  studio.env.SILENCE_E2E_CORE_DELAY_MS = "4000";
  const app = await startAgain(studio);
  try {
    const win = await app.firstWindow();
    await expect(blankChat(win)).toBeVisible();
    await win.keyboard.press("Control+Shift+B");
    const preview = win.getByRole("tab", { name: "Preview", exact: true });
    await expect(preview).toBeVisible();
    await expect(win.getByRole("button", { name: /^Worktree:/ })).toBeVisible({ timeout: 30_000 });
    await expect(preview).toBeVisible();
  } finally {
    await app.close().catch(() => {});
  }
});
