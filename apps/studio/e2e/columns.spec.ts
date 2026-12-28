// T-372.1: three columns, each with one job: chats on the left, the conversation, details of the open chat on the right.
// The file tree is closed until asked for, also for a user whose profile was saved before.
import type { Page } from "@playwright/test";
import { expect, newChatButton, test } from "./fixtures";

const chats = (win: Page) => win.getByRole("complementary", { name: "Chats" });
const details = (win: Page) => win.getByRole("complementary", { name: "Chat details" });
const files = (win: Page) => win.getByRole("complementary", { name: "Explorer" });
const width = async (l: ReturnType<Page["locator"]>) => Math.round((await l.boundingBox())!.width);
const fits = (win: Page) => win.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".chat-col, .history-list, .chat-overview")].every((e) => e.scrollWidth <= e.clientWidth + 1));

test("chats left, details right once the chat has a message; the pane takes the details' place", async ({ studio }, info) => {
  const { win, app } = studio;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1366, 728));
  await expect(chats(win)).toBeVisible();
  expect((await chats(win).boundingBox())!.x).toBe(0);
  await expect(files(win)).toHaveCount(0);
  await expect(details(win)).toHaveCount(0);
  await expect(win.getByRole("button", { name: "Show chat details" })).toBeDisabled();

  await studio.send("hello columns");
  await expect(win.getByText("Fake reply: hello columns", { exact: true })).toBeVisible();
  await expect(details(win)).toContainText("Environment");
  const main = win.getByRole("main");
  const inner = await win.evaluate(() => innerWidth);
  expect(await width(main)).toBeGreaterThanOrEqual(inner - 502);
  expect(await width(main)).toBeGreaterThan(840);
  expect(await fits(win)).toBe(true);
  await win.screenshot({ path: info.outputPath("columns.png") });

  // The pane takes its place and gives it back; the button brings the details back at once.
  await win.keyboard.press("Control+J");
  await expect(win.getByRole("tab", { name: "Terminal", exact: true })).toBeVisible();
  await expect(details(win)).toHaveCount(0);
  await win.keyboard.press("Control+J");
  await expect(details(win)).toBeVisible();
  await win.keyboard.press("Control+J");
  await win.getByRole("button", { name: "Show chat details" }).click();
  await expect(details(win)).toBeVisible();
  await expect(win.getByRole("tab", { name: "Terminal", exact: true })).toBeHidden();

  // A pane that fills the window leaves the chat list; a click there shows the conversation again.
  await win.keyboard.press("Control+J");
  await win.getByRole("button", { name: "Maximize panel" }).click();
  await expect(main).toBeHidden();
  await chats(win).locator(".history-open").first().click();
  await expect(main).toBeVisible();
  await win.keyboard.press("Control+J");

  // A chat without a message has none.
  await newChatButton(win).click();
  await expect(details(win)).toHaveCount(0);
});

test("the smallest window: nothing sticks out, and the file tree gives way to the details when asked", async ({ studio }) => {
  const { win, app } = studio;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1100, 720));
  await studio.send("hello small");
  await expect(details(win)).toBeVisible();
  await expect(win.getByRole("button", { name: "AI, model and effort" })).toBeVisible();
  expect(await fits(win)).toBe(true);
  await win.keyboard.press("Control+Shift+F");
  await expect(files(win)).toBeVisible();
  await expect(details(win)).toHaveCount(0);
  await win.keyboard.press("Control+Alt+U");
  await expect(details(win)).toBeVisible();
  await expect(files(win)).toHaveCount(0);

  // The pane and the file tree folded the chat list: one press closes both and shows the details.
  await win.keyboard.press("Control+Shift+F");
  await win.keyboard.press("Control+J");
  await expect(chats(win)).toHaveCount(0);
  await win.getByRole("button", { name: "Show chat details" }).click();
  await expect(details(win)).toBeVisible();
  await expect(chats(win)).toBeVisible();
  await expect(files(win)).toHaveCount(0);

  // One column takes another's place with the focus in it: the focus is not lost either.
  await details(win).getByRole("button", { name: "Environment" }).focus();
  await win.keyboard.press("Control+Shift+F");
  await expect(details(win)).toHaveCount(0);
  await expect(win.locator(".composer textarea")).toBeFocused();

  // Columns saved wide in a large window leave the chat its room in this one.
  await win.evaluate(() => {
    localStorage.setItem("silence.shell.chatsWidth", "420");
    localStorage.setItem("silence.shell.explorerWidth", "480");
  });
  await win.reload();
  await expect(files(win)).toBeVisible({ timeout: 30_000 });
  expect(await width(win.getByRole("main"))).toBeGreaterThanOrEqual(419);

  // Hidden with the focus in it: the focus goes to the message box, where Esc denies nothing.
  await chats(win).getByPlaceholder("Search").focus();
  await win.keyboard.press("Control+B");
  await expect(chats(win)).toHaveCount(0);
  await expect(win.locator(".composer textarea")).toBeFocused();
});

test("a long chat list: the whole column scrolls, and its bar covers no row", async ({ studio }, info) => {
  const { win, app } = studio;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1100, 720));
  await studio.send("hello scroll");
  await expect(win.getByText("Fake reply: hello scroll", { exact: true })).toBeVisible();
  // More rows than fit, without a turn for each.
  await win.evaluate(() => {
    const list = document.querySelector(".history-list .history-chats")!;
    const row = list.querySelector(".history-item")!;
    for (let i = 0; i < 30; i++) row.after(row.cloneNode(true));
  });
  const rail = win.locator(".history-list .soft-scroll-thumb");
  await expect(rail).toBeVisible();
  const bar = (await rail.boundingBox())!;
  const column = (await chats(win).boundingBox())!;
  const row = (await chats(win).locator(".history-item").first().boundingBox())!;
  expect(bar.y - column.y).toBeLessThanOrEqual(3);
  expect(row.x + row.width).toBeLessThanOrEqual(bar.x);
  expect(await fits(win)).toBe(true);
  await win.screenshot({ path: info.outputPath("list-top.png") });

  await expect(newChatButton(win)).toBeInViewport();
  await win.mouse.move(row.x + 40, row.y + 10);
  await win.mouse.wheel(0, 400);
  await expect(newChatButton(win)).not.toBeInViewport();
  await win.screenshot({ path: info.outputPath("list-scrolled.png") });

  // The bar can be dragged back to the top, and the column's grip beside it still works.
  const now = (await rail.boundingBox())!;
  await win.mouse.move(now.x + 2, now.y + 20);
  await win.mouse.down();
  await win.mouse.move(now.x + 2, 0, { steps: 5 });
  await win.mouse.up();
  await expect(newChatButton(win)).toBeInViewport();
  await win.getByRole("separator", { name: "Resize the chat list" }).dblclick();
  await expect.poll(() => width(chats(win))).toBe(220);
});

test("widths and choices are kept; a profile from before opens with the new columns", async ({ studio }) => {
  const { win } = studio;
  await studio.send("hello widths");
  await expect(details(win)).toBeVisible();
  const drag = async (name: string, by: number) => {
    const grip = win.getByRole("separator", { name });
    const b = (await grip.boundingBox())!;
    await win.mouse.move(b.x + 3, b.y + 300);
    await win.mouse.down();
    await win.mouse.move(b.x + 3 + by, b.y + 300, { steps: 5 });
    await win.mouse.up();
  };
  await drag("Resize the chat list", 60);
  await drag("Resize chat details", -30);
  await expect.poll(() => width(chats(win))).toBeGreaterThan(270);
  await expect.poll(() => width(details(win))).toBeGreaterThan(300);
  const [left, right] = [await width(chats(win)), await width(details(win))];
  await expect.poll(() => win.evaluate(() => localStorage.getItem("silence.shell.chatsWidth"))).toBe(String(left));
  // What Studio wrote before T-372 for everybody: file tree open, and here a hidden chat list.
  await win.evaluate(() => {
    localStorage.setItem("silence.shell.explorer", "1");
    localStorage.setItem("silence.shell.history", "1");
  });
  await win.reload();
  await expect(details(win)).toBeVisible({ timeout: 30_000 });
  expect([await width(chats(win)), await width(details(win))]).toEqual([left, right]);
  await expect(files(win)).toHaveCount(0);
  expect(await win.evaluate(() => localStorage.getItem("silence.shell.explorer"))).toBeNull();

  await win.getByRole("separator", { name: "Resize the chat list" }).dblclick();
  await expect.poll(() => width(chats(win))).toBe(220);
});

// T-372.2: the pane is only hidden when it closes, so the focus falls to the page a moment later than with the other columns.
test("the pane closed with the focus in it: the message box gets it, and Esc denies nothing", async ({ studio }) => {
  const { win } = studio;
  await studio.send("ask");
  const allow = win.getByRole("button", { name: "Allow", exact: true });
  await expect(allow).toBeVisible({ timeout: 30_000 });
  await win.keyboard.press("Control+J");
  const tab = win.getByRole("tab", { name: "Terminal", exact: true });
  await tab.focus();
  await win.keyboard.press("Control+J");
  await expect(tab).toBeHidden();
  await expect(win.locator(".composer textarea")).toBeFocused();
  await win.keyboard.press("Escape");
  await win.waitForTimeout(500);
  await expect(allow).toBeVisible();
});

test("no room for the details even alone (page zoomed in): the button is off and nothing closes", async ({ studio }) => {
  const { win, app } = studio;
  await studio.send("hello zoom");
  await expect(details(win)).toBeVisible();
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    w.setSize(1100, 720);
    w.webContents.setZoomFactor(1.4);
  });
  await expect(details(win)).toHaveCount(0);
  await win.keyboard.press("Control+J");
  await win.locator(".composer textarea").focus();
  const pane = win.locator(".side-panel");
  await expect(pane).toBeVisible();
  await win.keyboard.press("Control+Alt+U");
  await win.waitForTimeout(300);
  await expect(pane).toBeVisible();
  await expect(win.getByRole("button", { name: "Show chat details" })).toBeDisabled();
  await win.getByRole("menubar").getByRole("button", { name: "View" }).click();
  await expect(win.getByRole("menuitemcheckbox", { name: /Details/ })).toBeDisabled();
});
