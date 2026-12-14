// T-217: the title bar menus only hold things that work, show their keys, and the new shortcuts act
// on the current chat. Ctrl+W closes the chat tab; it no longer hides the whole window to the tray.
import { expect, test } from "./fixtures";

const MENUS = ["File", "View", "Go", "Chat", "Help"];

test("every title bar menu holds working items with their keys", async ({ studio }) => {
  const { win } = studio;
  const bar = win.getByRole("menubar");
  await expect(bar.getByRole("button")).toHaveText(MENUS);
  for (const name of MENUS) {
    await bar.getByRole("button", { name, exact: true }).click();
    const menu = win.getByRole("menu", { name });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem").or(menu.getByRole("menuitemcheckbox")).first()).toBeVisible();
    await expect(menu).not.toContainText("Not wired");
    await win.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  }
  await bar.getByRole("button", { name: "File", exact: true }).click();
  await expect(win.getByRole("menuitem", { name: /Close Chat Tab/ })).toContainText("Ctrl+W");
  await win.keyboard.press("Escape");

  // View → Terminal opens the pane on the Terminal tab.
  await bar.getByRole("button", { name: "View", exact: true }).click();
  await win.getByRole("menuitem", { name: /^Terminal/ }).click();
  await expect(win.getByRole("tab", { name: "Terminal", exact: true })).toHaveAttribute("aria-selected", "true");

  // Help → Keyboard Shortcuts opens Settings on the shortcut list, built from the same table.
  await bar.getByRole("button", { name: "Help", exact: true }).click();
  await win.getByRole("menuitem", { name: "Keyboard Shortcuts" }).click();
  const settings = win.getByRole("dialog");
  await expect(settings.getByRole("heading", { name: "Menus" })).toBeVisible();
  await expect(settings).toContainText("Next Chat Needing You");
});

test("Ctrl+N, Ctrl+Tab and Ctrl+W act on the chat tabs; the window stays", async ({ studio }) => {
  const { win, app } = studio;
  const tabs = win.getByRole("main").getByRole("tab");
  // An empty chat is reused by New Chat, so the first one needs a message.
  await studio.send("hello menus");
  await expect(win.getByText("Fake reply: hello menus")).toBeVisible();

  await win.keyboard.press("Control+N");
  await expect(tabs).toHaveCount(2);
  const selected = () => tabs.evaluateAll((els) => els.findIndex((e) => e.getAttribute("aria-selected") === "true"));
  const first = await selected();
  await win.keyboard.press("Control+Tab");
  await expect.poll(selected).toBe((first + 1) % 2);
  await win.keyboard.press("Control+Shift+Tab");
  await expect.poll(selected).toBe(first);

  await win.keyboard.press("Control+W");
  await expect(tabs).toHaveCount(1);
  await win.keyboard.press("Control+W");
  await expect(tabs).toHaveCount(0);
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
