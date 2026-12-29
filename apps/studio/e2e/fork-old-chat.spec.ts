// T-383: a fork of a chat of an earlier run, which the core does not have open before its first message: the AI of the new chat
// knows what was said, and when it cannot, the chat says so.
import { readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { expect, launchStudio, openOnlyChat, startAgain, test, type Studio } from "./fixtures";

const chatIds = (studio: Studio): string[] => readdirSync(path.join(studio.dataDir, "chats"));

/** The user's messages the core has, one list for each chat with a message. */
const inCore = (studio: Studio): string[][] =>
  chatIds(studio)
    .map((id) => readFileSync(path.join(studio.dataDir, "chats", id, "chat.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { type: string; text: string }))
    .map((rs) => rs.filter((r) => r.type === "user").map((r) => r.text))
    .filter((x) => x.length > 0)
    .sort((a, b) => a.join(" ").localeCompare(b.join(" ")));

const said = (win: Page, text: string) => win.getByRole("main").getByText(text, { exact: true });
const forgot = (win: Page) => win.getByText(/Claude does not have the messages above/);

/** From the fork, where "on" was said, to the chat it came from. By place, not by name: the AI names both "Hello". */
async function openParent(win: Page): Promise<void> {
  await expect(said(win, "on")).toHaveCount(1);
  await win.locator('.history-item .history-open:not([aria-current="true"])').click();
  await expect(said(win, "on")).toHaveCount(0);
  await expect(said(win, "Fake reply: second")).toBeVisible();
}

async function say(win: Page, text: string): Promise<void> {
  await win.locator(".composer textarea").fill(text);
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect(win.getByText(new RegExp(`^Fake reply: [^]*${text}$`)).last()).toBeVisible({ timeout: 30_000 });
}

/** Two messages, then 5ilence is closed; `whileClosed`, and it runs again with that chat open. */
async function chatOfAnEarlierRun(studio: Studio, whileClosed?: () => void): Promise<{ app: ElectronApplication; win: Page }> {
  for (const text of ["hello", "second"]) {
    await studio.send(text);
    await expect(said(studio.win, `Fake reply: ${text}`)).toBeVisible();
  }
  await expect(studio.win.getByText(/^Worked for/)).toHaveCount(2);
  await studio.app.close();
  whileClosed?.();
  const app = await startAgain(studio);
  const win = await app.firstWindow();
  await openOnlyChat(win);
  await expect(said(win, "Fake reply: second")).toBeVisible({ timeout: 60_000 });
  return { app, win };
}

/** Keep, in main, which chats Studio asks the core to open again from now on. */
async function watchReopens(app: ElectronApplication): Promise<() => Promise<number>> {
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const rpc = handlers.get("silence-rpc")!;
    const g = globalThis as unknown as { __reopens: number };
    g.__reopens = 0;
    handlers.set("silence-rpc", async (e, method, params) => {
      if (method === "session.create" && (params as { reopen_session_id?: string }).reopen_session_id) g.__reopens++;
      return rpc(e, method, params);
    });
  });
  return () => app.evaluate(() => (globalThis as unknown as { __reopens: number }).__reopens);
}

async function forkAtTheEnd(win: Page): Promise<void> {
  await said(win, "Fake reply: second").hover(); // its actions show on hover
  await win.getByRole("main").getByRole("button", { name: "Fork chat" }).last().click();
  await expect(win.locator(".history-item")).toHaveCount(2, { timeout: 30_000 });
  await expect(win.locator(".busy-veil")).toHaveCount(0);
}

test("a fork of a chat of an earlier run: its AI has the messages, and the chat it came from goes on", async () => {
  test.setTimeout(120_000);
  const studio = await launchStudio({ fakeAi: true });
  let app: ElectronApplication | undefined;
  try {
    const run = await chatOfAnEarlierRun(studio);
    app = run.app;
    const { win } = run;
    const reopens = await watchReopens(app);
    await forkAtTheEnd(win);
    expect(await reopens()).toBe(1);
    // Before the next message, which takes such a line away.
    await expect(forgot(win)).toHaveCount(0);
    await expect(win.getByText(/could not go on in its session/)).toHaveCount(0);
    await say(win, "on");
    await expect.poll(() => inCore(studio)).toEqual([["hello", "second"], ["hello", "second", "on"]]);

    await openParent(win);
    await say(win, "third");
    await expect.poll(() => inCore(studio)).toEqual([["hello", "second", "on"], ["hello", "second", "third"]]);
    await expect(win.locator(".history-item")).toHaveCount(2);
  } finally {
    await app?.close().catch(() => {});
    await studio.dispose();
  }
});

test("a fork of a chat the core no longer has: it says the AI does not have the messages above", async () => {
  test.setTimeout(120_000);
  const studio = await launchStudio({ fakeAi: true });
  let app: ElectronApplication | undefined;
  try {
    const run = await chatOfAnEarlierRun(studio, () => {
      for (const id of chatIds(studio)) {
        for (const kept of ["sessions", "chats"]) rmSync(path.join(studio.dataDir, kept, id), { recursive: true, force: true });
      }
    });
    app = run.app;
    const { win } = run;
    const reopens = await watchReopens(app);
    await forkAtTheEnd(win);
    await expect(forgot(win)).toBeVisible();
    // Opening it would make another chat in its place, and the core would move its PRs to that one.
    expect(await reopens()).toBe(0);
    await say(win, "on");
    await expect(forgot(win)).toHaveCount(0);
    await expect.poll(() => inCore(studio)).toEqual([["on"]]);

    // Forked from before the first message: nothing is above, so there is nothing to say.
    await openParent(win);
    await said(win, "hello").click({ button: "right" });
    await win.getByRole("menuitem", { name: /^Fork from here/ }).click();
    // The message comes back to the box once the fork is made; with no message yet, it is not listed.
    await expect(win.locator(".composer textarea")).toHaveValue("hello", { timeout: 30_000 });
    await expect(win.locator(".busy-veil")).toHaveCount(0);
    await expect(said(win, "Fake reply: second")).toHaveCount(0);
    await expect(forgot(win)).toHaveCount(0);
    expect(await reopens()).toBe(0);
  } finally {
    await app?.close().catch(() => {});
    await studio.dispose();
  }
});
