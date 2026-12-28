// T-372.5: a new chat takes a moment to be made in the core. What the user does meanwhile must land where they see it.
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { ElectronApplication } from "@playwright/test";
import { expect, newChatButton, openNewChat, test } from "./fixtures";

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

test("what is chosen and typed while the chat is made is the new chat's, also when the first try fails", async ({ studio }) => {
  const { win, app } = studio;
  await studio.send("alpha");
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await slowSessions(app, 2500);
  const model = win.getByRole("button", { name: "AI, model and effort" });
  const usual = await model.textContent();
  await newChatButton(win).click();
  await model.click();
  await win.locator(".model-list .model-row:not(.model-auto):not(.off):not(.active)").first().click();
  await win.keyboard.press("Escape");
  const picked = await model.textContent();
  expect(picked).not.toBe(usual);
  await win.waitForTimeout(3500);
  await expect(model).toHaveText(picked!);

  // The core refuses once: the text is still there for the next try.
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const rpc = handlers.get("silence-rpc")!;
    let refused = false;
    handlers.set("silence-rpc", async (e, method, params) => {
      if (method === "session.create" && !refused) {
        refused = true;
        await new Promise((r) => setTimeout(r, 1500));
        throw new Error("no room");
      }
      return rpc(e, method, params);
    });
  });
  await studio.send("bravo");
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toBeVisible();
  await newChatButton(win).click();
  const box = win.getByRole("textbox", { name: /for skills, @ for context/ });
  await box.fill("a long message");
  await win.getByRole("button", { name: "Try again" }).click();
  await expect(box).toHaveValue("a long message");
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect(win.getByText("Fake reply: a long message", { exact: true })).toBeVisible({ timeout: 20_000 });
});

test("a chat that goes on while the folder dialog is open keeps what came in; what was chosen for a new chat that was left is dropped", async ({ studio }) => {
  const { win, app, repo } = studio;
  await studio.send("alpha");
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  const other = path.join(path.dirname(repo), "site");
  mkdirSync(other);
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (() =>
      new Promise((done) => {
        (globalThis as { pickNow?: () => void }).pickNow = () => done({ canceled: false, filePaths: [dir] });
      })) as unknown as typeof dialog.showOpenDialog;
  }, other);
  await win.keyboard.press("Control+O");
  await expect.poll(() => app.evaluate(() => typeof (globalThis as { pickNow?: () => void }).pickNow)).toBe("function");
  await studio.send("bravo");
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toBeVisible();
  await app.evaluate(() => (globalThis as { pickNow?: () => void }).pickNow!());
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toHaveCount(0);
  await openNewChat(win);
  const list = win.getByRole("complementary", { name: "Chats" });
  const alpha = list.getByText("Alpha", { exact: true });
  await alpha.click();
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toBeVisible();

  await slowSessions(app, 2500);
  const model = win.getByRole("button", { name: "AI, model and effort" });
  const usual = await model.textContent();
  await newChatButton(win).click();
  await model.click();
  await win.locator(".model-list .model-row:not(.model-auto):not(.off):not(.active)").first().click();
  await win.keyboard.press("Escape");
  await expect(model).not.toHaveText(usual!);
  await alpha.click();
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toBeVisible();
  await newChatButton(win).click();
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toHaveCount(0);
  await expect(model).toHaveText(usual!);

  // Also once that chat is there: left without a message, it is used again as a new one.
  await openNewChat(win);
  await model.click();
  await win.locator(".model-list .model-row:not(.model-auto):not(.off):not(.active)").first().click();
  await win.keyboard.press("Escape");
  await expect(model).not.toHaveText(usual!);
  await alpha.click();
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toBeVisible();
  await newChatButton(win).click();
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toHaveCount(0);
  await expect(model).toHaveText(usual!);

  // And its worktree, which its session was made with.
  await openNewChat(win);
  const worktree = win.getByRole("button", { name: /^Worktree:/ });
  const auto = (await worktree.getAttribute("aria-label"))!;
  await worktree.click();
  await win.getByRole("menu", { name: "Worktree" }).getByRole("menuitemradio", { checked: false }).first().click();
  await expect(worktree).not.toHaveAccessibleName(auto);
  await alpha.click();
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toBeVisible();
  await newChatButton(win).click();
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toHaveCount(0);
  await expect(worktree).toHaveAccessibleName(auto);
});
