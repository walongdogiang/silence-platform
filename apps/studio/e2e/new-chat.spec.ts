// T-372.5: a new chat takes a moment to be made in the core. What the user does meanwhile must land where they see it.
import type { ElectronApplication } from "@playwright/test";
import { expect, newChatButton, test } from "./fixtures";

/** The core takes its time to make a session. */
const slowSessions = (app: ElectronApplication, ms: number) =>
  app.evaluate(({ ipcMain }, wait) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const rpc = handlers.get("silence-rpc")!;
    handlers.set("silence-rpc", async (e, method, params) => {
      if (method === "session.create") await new Promise((r) => setTimeout(r, wait));
      return rpc(e, method, params);
    });
  }, ms);

// T-370
test("a message written right after New chat never goes to the chat that was open; it stays in the box until it can be sent", async ({ studio }) => {
  const { win, app } = studio;
  await studio.send("alpha");
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await slowSessions(app, 2500);

  const box = win.getByRole("textbox", { name: /for skills, @ for context/ });
  await newChatButton(win).click();
  await box.fill("bravo");
  await win.keyboard.press("Enter");
  // The old chat is off the screen at once.
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toHaveCount(0, { timeout: 1500 });
  await expect(box).toHaveValue("bravo");
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeDisabled();

  await win.getByRole("button", { name: "Send", exact: true }).click({ timeout: 10_000 });
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toBeVisible({ timeout: 20_000 });
  const list = win.getByRole("complementary", { name: "Chats" });
  await list.getByText("Alpha", { exact: true }).click();
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  await expect(win.getByRole("main").getByText("bravo", { exact: true })).toHaveCount(0);
});

// T-369
test("Undo of the only chat, deleted while open: it is open again, and no blank chat comes in front of it", async ({ studio }) => {
  const { win, app } = studio;
  await studio.send("alpha");
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await slowSessions(app, 2500);

  const row = win.locator("aside.history-panel [data-chat]");
  await row.hover();
  await row.locator(".history-more").click();
  await win.getByRole("menuitem", { name: /^Delete/ }).click();
  await win.locator(".delete-chat-confirm").click();
  await win.getByRole("button", { name: /^Undo/ }).click();
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  // Longer than the core needs: the blank chat asked for by the deletion is not wanted any more.
  await win.waitForTimeout(4000);
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  await expect(row).toHaveCount(1);
  await studio.send("again");
  await expect(win.getByText("Fake reply: again", { exact: true })).toBeVisible();
});
