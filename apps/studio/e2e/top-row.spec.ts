// T-372.5: one row on top, whatever columns are open. Nothing in it is covered or cut, and there is always room to move the window by.
import type { ElectronApplication, Page } from "@playwright/test";
import { expect, newChatButton, test } from "./fixtures";

const HEAD = 44;
const size = (app: ElectronApplication, w: number, h: number) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]!.setSize(s[0]!, s[1]!), [w, h]);

/** Buttons where a click moves the window instead. What Windows makes of it: the areas count in the order of the page, whatever lies on top. An area may be drawn by `::before` / `::after`. */
const dead = (win: Page, selector: string) =>
  win.evaluate((sel) => {
    const seen = (e: Element) => e.checkVisibility({ visibilityProperty: true });
    const areas = [...document.querySelectorAll("*")].filter(seen).flatMap((e) => {
      const box = e.getBoundingClientRect();
      return [undefined, "::before", "::after"].flatMap((part) => {
        const css = getComputedStyle(e, part);
        const v = css.getPropertyValue("-webkit-app-region");
        if ((v !== "drag" && v !== "no-drag") || (part && (css.content === "none" || css.position !== "absolute"))) return [];
        const left = box.left + parseFloat(css.left);
        const top = box.top + parseFloat(css.top);
        return [{ v, r: part ? new DOMRect(left, top, parseFloat(css.width), parseFloat(css.height)) : box }];
      });
    });
    return [...document.querySelectorAll<HTMLElement>(sel)].filter(seen).flatMap((b) => {
      const r = b.getBoundingClientRect();
      const moves = [r.left + 1, r.left + r.width / 2, r.right - 1].some((x) =>
        [r.top + 1, r.top + r.height / 2, r.bottom - 1].some((y) => areas.filter((a) => a.r.left <= x && x < a.r.right && a.r.top <= y && y < a.r.bottom).pop()?.v === "drag"),
      );
      return moves ? [`a click moves the window: ${b.getAttribute("aria-label") || b.getAttribute("data-tip") || b.textContent!.trim()}`] : [];
    });
  }, selector);

/** Faults of the top row: buttons that something else covers or that leave the window, two rows, too little room to move the window by. */
const faults = async (win: Page) => [
  ...(await dead(win, ".col-head button, .corner button, .undo-toast button, .column-grip")),
  ...(await win.evaluate((head) => {
    const out: string[] = [];
    const seen = (e: Element) => e.checkVisibility({ visibilityProperty: true });
    const name = (e: Element) => e.getAttribute("aria-label") || e.getAttribute("data-tip") || e.textContent!.trim();
    const buttons = [...document.querySelectorAll<HTMLElement>(".col-head button, .corner button")].filter(seen);
    for (const b of buttons) {
      const r = b.getBoundingClientRect();
      if (r.left < 0 || r.right > innerWidth + 0.5 || r.bottom > head + 0.5) out.push(`outside: ${name(b)}`);
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!top || !(b.contains(top) || top.contains(b))) out.push(`covered: ${name(b)}`);
      if (getComputedStyle(b).getPropertyValue("-webkit-app-region") !== "no-drag") out.push(`moves the window: ${name(b)}`);
    }
    const heads = [...document.querySelectorAll(".col-head")].filter(seen).map((e) => e.getBoundingClientRect());
    if (heads.some((r) => r.top !== 0 || Math.round(r.height) !== head)) out.push("more than one row");
    // The longest stretch of the row without a button or a name.
    let free = 0;
    let run = 0;
    for (let x = 1; x < innerWidth; x += 2) {
      const at = document.elementFromPoint(x, head / 2);
      const open = at && !at.closest("button, h1, .column-grip, .win-btns") && at.closest(".col-head");
      run = open ? run + 2 : 0;
      free = Math.max(free, run);
    }
    if (free < 48) out.push(`only ${free}px to move the window by`);
    return out;
  }, HEAD)),
];

test("one row in every state, at both sizes and in both themes", async ({ studio }, info) => {
  test.setTimeout(180_000);
  const { win, app } = studio;
  await studio.send("question");
  await expect(win.getByRole("dialog", { name: "Claude is asking you" })).toBeVisible();
  await newChatButton(win).click();
  await studio.send("a chat with a name that is much too long for the head of the conversation when every column is open at once");
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible({ timeout: 20_000 });

  const look = async (name: string) => {
    for (const [w, h] of [[1366, 728], [1100, 720]] as const) {
      await size(app, w, h);
      await win.mouse.move(700, 500);
      await win.waitForTimeout(200);
      expect.soft(await faults(win), `${name} ${w}`).toEqual([]);
      // Another chat waits: seen in every state.
      const count = win.getByRole("button", { name: "1 waiting" });
      const show = win.getByRole("button", { name: "Show chats: 1 waiting for you" });
      await expect.soft(count.or(show), `${name} ${w}: who waits`).toBeVisible();
      for (const theme of ["dark", "light"]) {
        await win.evaluate((t) => void (document.documentElement.dataset.theme = t), theme);
        await win.screenshot({ path: info.outputPath(`${name}-${w}-${theme}.png`), animations: "disabled" });
      }
      await win.evaluate(() => void (document.documentElement.dataset.theme = "dark"));
    }
  };
  await look("details");
  await win.keyboard.press("Control+Alt+U");
  await look("chat");
  for (const key of ["Control+Shift+D", "Control+Shift+F", "Control+`", "Control+Shift+B"]) await win.keyboard.press(key);
  await look("tools");
  await win.getByRole("button", { name: "Fill the window" }).click();
  await look("tools-full");
  await win.keyboard.press("Control+B");
  await look("tools-full-no-list");
  await win.getByRole("button", { name: "Back to normal size" }).click();
  await look("tools-no-list");
  await win.keyboard.press("Control+J");
  await look("no-list");
});

test("the head names the chat: rename in place, and its menu does what the list's does", async ({ studio }) => {
  const { win } = studio;
  await studio.send("alpha");
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  const head = win.locator(".chat-head");
  await head.getByRole("heading", { name: "Alpha" }).dblclick();
  await win.keyboard.type("Login page");
  await win.keyboard.press("Enter");
  await expect(head.getByRole("heading")).toHaveText("Login page");
  await expect(win.locator(".history-list .history-open")).toHaveText("Login page");
  await expect(win.locator(".composer textarea")).toBeFocused();
  // Esc leaves the name as it was.
  await head.getByRole("heading").dblclick();
  await win.keyboard.type("Other");
  await win.keyboard.press("Escape");
  await expect(head.getByRole("heading")).toHaveText("Login page");

  // Away from the list the project's name stands before it.
  await win.keyboard.press("Control+B");
  await expect(head).toContainText("repo /");
  await head.getByRole("button", { name: "Chat actions" }).click();
  await win.getByRole("menuitem", { name: /^Delete/ }).click();
  await win.locator(".delete-chat-confirm").click();
  await expect(win.getByText("What should the AI do in")).toBeVisible();
  await win.getByRole("button", { name: /^Undo/ }).click();
  await expect(head.getByRole("heading")).toHaveText("Login page");
});

test("the notice after a deletion can be clicked where it lies on the head of the tools", async ({ studio }) => {
  const { win, app } = studio;
  await studio.send("a chat with a name that is long enough for the notice to reach the head of the tools");
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible({ timeout: 20_000 });
  await size(app, 1100, 720);
  await newChatButton(win).click();
  await win.keyboard.press("Control+Shift+D");
  const row = win.locator("aside.history-panel [data-chat]");
  await row.hover();
  await row.locator(".history-more").click();
  await win.getByRole("menuitem", { name: /^Delete/ }).click();
  await win.locator(".delete-chat-confirm").click();
  const toast = win.locator(".undo-toast");
  await expect(toast).toBeVisible();
  const right = await toast.evaluate((e) => e.getBoundingClientRect().right);
  expect(right).toBeGreaterThan(await win.locator(".col-head").last().evaluate((e) => e.getBoundingClientRect().left));
  expect(await dead(win, ".undo-toast button")).toEqual([]);
});

test("the image viewer and the image editor, drawn in a column, can be clicked where they lie on the other heads", async ({ studio }) => {
  const { win, app } = studio;
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
  await win.locator('input[type="file"]').first().setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await studio.send("look");
  await expect(win.getByText("Fake reply: look")).toBeVisible();
  await size(app, 1100, 720);
  await win.keyboard.press("Control+Shift+D");
  await win.locator(".msg-images img").click();
  await expect(win.locator(".lightbox")).toBeVisible();
  expect(await dead(win, ".lightbox button")).toEqual([]);
  await win.locator(".lightbox").getByRole("button", { name: "Edit" }).click();
  await expect(win.locator(".ie-top button").first()).toBeVisible();
  expect(await dead(win, ".ie button")).toEqual([]);
  // Closed, the row moves the window again.
  await win.keyboard.press("Escape");
  await expect(win.locator(".ie")).toHaveCount(0);
  expect(await win.locator(".col-head").evaluateAll((xs) => xs.map((x) => getComputedStyle(x).getPropertyValue("-webkit-app-region")))).not.toContain("no-drag");
});
