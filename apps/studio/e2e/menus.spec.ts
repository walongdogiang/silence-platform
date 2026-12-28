// T-217, T-372.5: no menus. Every command has a button, a place in More, or is found by name in Ctrl+K; the keys act on the chat list
// and the tools; nothing of it leaves the focus on nothing, where Esc would deny a waiting approval card.
import type { Page } from "@playwright/test";
import { blankChat, chatName, expect, more, newChatButton, test } from "./fixtures";

const pane = (win: Page) => win.getByRole("region", { name: "Panel", exact: true });
const say = async (win: Page, text: string) => {
  await win.getByRole("textbox", { name: /for skills, @ for context/ }).fill(text);
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect(win.getByRole("main").getByText(`Fake reply: ${text}`, { exact: true })).toBeVisible();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
};

test("More holds what is seldom used; Ctrl+K finds every other command by its name", async ({ studio }) => {
  const { win } = studio;
  await expect(win.getByRole("menubar")).toHaveCount(0);
  await win.getByRole("button", { name: "More", exact: true }).click();
  const menu = win.getByRole("menu", { name: "More" });
  await expect(menu.getByRole("menuitem")).toHaveText([/^Open folder…/, "Use from your phone", "Usage by project", "Keyboard shortcuts", "Show log", "Open data folder", "Quit 5ilence"]);
  // The whole menu is on screen beside the narrowest list too.
  expect((await menu.boundingBox())!.x).toBeGreaterThanOrEqual(8);
  await win.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  await more(win, "Keyboard shortcuts");
  const settings = win.getByRole("dialog", { name: "Settings" });
  await expect(settings).toContainText("Next chat that needs you");
  await win.keyboard.press("Escape");
  await more(win, "Usage by project");
  const usage = win.getByRole("region", { name: "Usage by project" });
  await usage.getByRole("button", { name: "Close" }).click();
  await expect(usage).toHaveCount(0);

  await win.keyboard.press("Control+K");
  await win.keyboard.type("plan");
  await win.keyboard.press("Enter");
  await expect(win.getByRole("button", { name: "Plan", exact: true })).toBeVisible();
  await win.keyboard.press("Control+K");
  await win.keyboard.type("about");
  await win.keyboard.press("Enter");
  await expect(settings).toBeVisible();
});

test("Ctrl+Tab goes down the chat list and round again; Ctrl+W closes a tool, never the window or a chat", async ({ studio }) => {
  const { win, app } = studio;
  await say(win, "alpha");
  for (const text of ["bravo", "charlie"]) {
    await newChatButton(win).click();
    await expect(blankChat(win)).toBeVisible();
    await say(win, text);
  }
  const names = await win.locator(".history-list .history-open strong").allTextContents();
  expect(names).toEqual(["Charlie", "Bravo", "Alpha"]);
  for (const next of ["Bravo", "Alpha", "Charlie"]) {
    await win.keyboard.press("Control+Tab");
    await expect(chatName(win)).toHaveText(next);
  }
  // The menu of a chat goes with it: a letter typed next is text, not Delete of the chat that came.
  await win.locator(".chat-head").getByRole("button", { name: "Chat actions" }).click();
  await expect(win.getByRole("menuitem", { name: /^Delete/ })).toBeVisible();
  await win.keyboard.press("Control+Tab");
  await expect(chatName(win)).toHaveText("Bravo");
  await expect(win.getByRole("menuitem")).toHaveCount(0);
  // The box has the focus with the next frame, sooner than anybody types, but not than this test under load.
  await expect(win.locator(".composer textarea")).toBeFocused();
  await win.keyboard.type("da");
  await expect(win.locator(".composer textarea")).toHaveValue("da");
  await expect(win.locator(".delete-chat-confirm")).toHaveCount(0);
  await win.keyboard.press("Control+Shift+Tab");
  await expect(chatName(win)).toHaveText("Charlie");
  // So does the name box: back on the chat, what is typed is a message.
  await chatName(win).dblclick();
  await expect(win.locator(".chat-head input")).toBeFocused();
  await win.keyboard.press("Control+Tab");
  await expect(chatName(win)).toHaveText("Bravo");
  await win.keyboard.press("Control+Shift+Tab");
  await expect(chatName(win)).toHaveText("Charlie");
  await expect(win.locator(".composer textarea")).toBeFocused();
  // Also when both keys come before the page has settled: the box must not flash up again, take the focus and go away with it.
  await chatName(win).dblclick();
  await expect(win.locator(".chat-head input")).toBeFocused();
  await win.evaluate(async () => {
    const tab = (shiftKey: boolean) =>
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", code: "Tab", ctrlKey: true, shiftKey, bubbles: true, cancelable: true }));
    tab(false);
    // Microtasks only: React shows the other chat in one, and gets no further.
    for (let i = 0; i < 20; i++) await Promise.resolve();
    tab(true);
  });
  await expect(chatName(win)).toHaveText("Charlie");
  await expect(win.locator(".composer textarea")).toBeFocused();

  // The same with the list away.
  await win.keyboard.press("Control+B");
  await win.keyboard.press("Control+Shift+Tab");
  await expect(chatName(win)).toHaveText("Alpha");
  await win.keyboard.press("Control+B");
  // From a new chat, which the list does not show.
  await win.keyboard.press("Control+N");
  await expect(blankChat(win)).toBeVisible();
  await win.keyboard.press("Control+Tab");
  await expect(chatName(win)).toHaveText("Charlie");

  await win.keyboard.press("Control+Shift+D");
  await win.keyboard.press("Control+Shift+F");
  await expect(pane(win).getByRole("tab")).toHaveCount(2);
  await win.locator(".composer textarea").focus();
  await win.keyboard.press("Control+W");
  await expect(pane(win).getByRole("tab")).toHaveCount(1);
  await win.keyboard.press("Control+W");
  await expect(pane(win).getByRole("tab")).toHaveCount(0);
  await win.keyboard.press("Control+W");
  await win.keyboard.press("Control+J");
  await win.keyboard.press("Control+W");
  await expect(chatName(win)).toHaveText("Charlie");
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible())).toBe(true);

  // The hidden app menu keeps the native keys but has no Ctrl+W (close window) item.
  const accels = await app.evaluate(({ Menu }) => {
    const out: string[] = [];
    const walk = (items: Electron.MenuItem[]) => {
      for (const i of items) {
        out.push(`${i.role ?? ""}:${i.accelerator ?? ""}`);
        if (i.submenu) walk(i.submenu.items);
      }
    };
    walk(Menu.getApplicationMenu()?.items ?? []);
    return out;
  });
  expect(accels.some((a) => /^close:|^minimize:/i.test(a))).toBe(false);
  expect(accels.some((a) => /^reload:/i.test(a))).toBe(true);
});

test("a waiting approval card outlives every command and column that goes away under the focus", async ({ studio }) => {
  const { win, app } = studio;
  await app.evaluate(({ dialog, shell }) => {
    dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as typeof dialog.showOpenDialog;
    shell.openPath = async () => "";
  });
  await studio.send("ask");
  const allow = win.getByRole("button", { name: "Allow", exact: true });
  await expect(allow).toBeVisible({ timeout: 30_000 });
  const esc = async () => {
    await win.waitForTimeout(150);
    await win.keyboard.press("Escape");
    await win.waitForTimeout(400);
    await expect(allow).toBeVisible();
  };
  for (const cmd of ["plan mode", "agent mode", "open data", "open folder…", "chat list", "chat list"]) {
    await win.keyboard.press("Control+K");
    await win.keyboard.type(cmd);
    await win.keyboard.press("Enter");
    await esc();
  }
  await more(win, "Open data folder");
  await esc();
  // Buttons that go away with the click: the list's own, the one that brings it back, the one that opens the tools.
  await win.getByRole("button", { name: "Hide chats", exact: true }).click();
  await esc();
  await win.getByRole("button", { name: /^Show chats/ }).click();
  await esc();
  await win.getByRole("button", { name: /^Tools:/ }).click();
  await esc();
  // And after the page was loaded again.
  await win.reload();
  await expect(allow).toBeVisible({ timeout: 30_000 });
});

test("a profile that had the chat area hidden, and tabs, opens on the chat", async ({ studio }) => {
  const { win } = studio;
  await say(win, "alpha");
  await win.evaluate(() => {
    const id = localStorage.getItem("silence.shell.openChat")!;
    localStorage.removeItem("silence.shell.openChat");
    localStorage.setItem("silence.shell.view", "hidden");
    localStorage.setItem("silence.shell.openTabs", JSON.stringify([id]));
    // What the page writes on its way out is of the build before.
    window.addEventListener("pagehide", () => localStorage.removeItem("silence.shell.openChat"));
  });
  await win.reload();
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(chatName(win)).toHaveText("Alpha");
  expect(await win.evaluate(() => [localStorage.getItem("silence.shell.view"), localStorage.getItem("silence.shell.openTabs")])).toEqual([null, null]);
});
