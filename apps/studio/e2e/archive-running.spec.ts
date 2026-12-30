// T-351.5: archiving a chat by hand while something runs in it asks first, and really stops it in the core.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, listArchived, ownWorktree, startAgain, test } from "./fixtures";

const history = (win: Page) => win.locator("aside.history-panel");
const row = (win: Page) => history(win).locator(".history-item");
const ask = (win: Page) => win.getByRole("alertdialog", { name: "Stop and archive?" });
const archived = (win: Page) => win.getByRole("status").filter({ hasText: /^Archived “/ });

async function choose(win: Page, item: RegExp): Promise<void> {
  await row(win).first().hover();
  await row(win).first().locator(".history-more").click();
  await win.getByRole("menuitem", { name: item }).click();
}

const inCore = (win: Page) =>
  win.evaluate(async () => {
    const { sessions } = (await window.silence.rpc("session.list", { external: false })) as { sessions: { session_id: string; archived: boolean }[] };
    const chat = sessions.find((s) => s.archived) ?? sessions.at(-1)!;
    const { running } = (await window.silence.rpc("session.pending")) as { running: { session_id: string }[] };
    const o = (await window.silence.rpc("session.overview", { session_id: chat.session_id })) as { background?: { running: unknown[] } };
    return { archived: chat.archived, turns: running.length, commands: o.background?.running.length ?? 0 };
  });

test("a turn runs: every way to archive asks first; Cancel changes nothing", async ({ studio }, info) => {
  const { win } = studio;
  await studio.send("slow");
  await expect(win.getByText("Running a slow command.")).toBeVisible();
  const stop = win.getByRole("button", { name: /^Stop/ }).first();

  await choose(win, /^Archive/);
  await expect(ask(win)).toContainText("is still running");
  await expect(ask(win).getByRole("button", { name: "Cancel" })).toBeFocused();
  await win.screenshot({ path: info.outputPath("ask.png") });
  await win.keyboard.press("Escape");
  await expect(ask(win)).toHaveCount(0);
  await expect(stop).toBeVisible();
  expect(await inCore(win)).toEqual({ archived: false, turns: 1, commands: 0 });

  // The delete dialog's way out asks the same.
  await choose(win, /^Delete/);
  await win.getByRole("button", { name: "Archive instead" }).click();
  await ask(win).getByRole("button", { name: "Cancel" }).click();
  await expect(stop).toBeVisible();

  // The menu in the head of the conversation, by its key.
  await win.getByRole("main").getByRole("button", { name: "Chat actions" }).click();
  await win.keyboard.press("a");
  await ask(win).getByRole("button", { name: "Stop and archive" }).click();
  await expect(archived(win)).toBeVisible({ timeout: 20_000 });
  await expect(row(win)).toHaveCount(0);
  await expect.poll(() => inCore(win)).toEqual({ archived: true, turns: 0, commands: 0 });
});

test("only a background command runs: it asks and stops the command; a chat at rest is archived at once", async ({ studio }) => {
  const { win } = studio;
  await studio.send("dev-server");
  await expect.poll(async () => (await inCore(win)).commands, { timeout: 20_000 }).toBe(1);
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  // Also after the page was loaded again.
  await win.reload();
  await expect(row(win)).toHaveCount(1);
  await expect(win.getByRole("region", { name: "Background tasks" })).toBeVisible({ timeout: 20_000 });

  await choose(win, /^Archive/);
  await ask(win).getByRole("button", { name: "Stop and archive" }).click();
  await expect(archived(win)).toBeVisible({ timeout: 20_000 });
  await expect(row(win)).toHaveCount(0);
  await expect.poll(() => inCore(win)).toEqual({ archived: true, turns: 0, commands: 0 });

  await listArchived(win);
  await row(win).first().locator(".history-open").click();
  // Out of Archived, and the list shows the active chats again.
  await expect(win.locator(".history-shown")).toHaveCount(0);
  await expect(row(win)).toHaveCount(1);
  // A message of the phone in line for a slot will run: it asks. One that is held will not.
  const ids = await win.evaluate(async () => ((await window.silence.rpc("session.list", { external: false })) as { sessions: { session_id: string }[] }).sessions.map((s) => s.session_id));
  const line = (held: object) =>
    studio.app.evaluate(
      ({ BrowserWindow }, evs) => evs.forEach((ev) => BrowserWindow.getAllWindows()[0]!.webContents.send("silence-event", ev)),
      ids.map((session_id) => ({ session_id, event: { type: "waiting", messages: [{ id: "m", text: "later", at: 1, ...held }] } })),
    );
  await line({});
  await choose(win, /^Archive/);
  await ask(win).getByRole("button", { name: "Cancel" }).click();
  await line({ held: { why: "stopped" } });
  await choose(win, /^Archive/);
  await expect(row(win)).toHaveCount(0);
  await expect(ask(win)).toHaveCount(0);
});

test("a message still on its way when the chat is archived never reaches the AI", async ({ studio }) => {
  test.setTimeout(90_000);
  await studio.send("alpha");
  await expect(studio.win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  await expect(studio.win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await studio.app.close();
  const app = await startAgain(studio);
  try {
    const win = await app.firstWindow();
    await row(win).first().locator(".history-open").click();
    // The core opens the chat again before the message goes out: hold that up.
    await app.evaluate(({ ipcMain }) => {
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
      const rpc = handlers.get("silence-rpc")!;
      handlers.set("silence-rpc", async (...a) => {
        if (a.includes("session.create") || JSON.stringify(a.slice(1)).includes('"reopen_session_id"')) await new Promise((r) => setTimeout(r, 4000));
        return rpc(...a);
      });
    });
    await win.getByRole("textbox", { name: /for skills, @ for context/ }).fill("beta");
    await win.getByRole("button", { name: "Send", exact: true }).click();
    await choose(win, /^Archive/);
    await ask(win).getByRole("button", { name: "Stop and archive" }).click();
    await expect(archived(win)).toBeVisible({ timeout: 30_000 });
    await win.waitForTimeout(2000);
    expect(await inCore(win)).toEqual({ archived: true, turns: 0, commands: 0 });
    await listArchived(win);
    await row(win).first().locator(".history-open").click();
    await expect(win.locator(".msg-error-body", { hasText: "This message was not sent" })).toBeVisible();
    await expect(win.getByText("Fake reply: beta")).toHaveCount(0);
  } finally {
    await app.close().catch(() => {});
  }
});

test("archived while a chat is being opened to be summed up: it is not summed up any more (T-387)", async ({ studio }) => {
  const { win } = studio;
  await studio.send("hello");
  await expect(win.getByText("Fake reply: hello", { exact: true })).toBeVisible();
  await studio.send("start-lags");
  await expect(win.getByText("Fake reply: start-lags", { exact: true })).toBeVisible();
  await expect(win.getByText(/^Worked for/)).toHaveCount(2);
  const dir = path.join(studio.dataDir, "chats");
  const id = readdirSync(dir)[0]!;
  // As after a restart: the core has the chat, but not open. The next start of Claude takes 3 seconds.
  await win.evaluate((x) => (window as unknown as { silence: { rpc(m: string, p: unknown): Promise<unknown> } }).silence.rpc("session.close", { session_id: x }), id);
  await win.getByRole("main").getByText("start-lags", { exact: true }).click({ button: "right" });
  await win.getByRole("menuitem", { name: /^Summarize up to here/ }).click();
  await win.getByRole("dialog").getByRole("button", { name: "Summarize", exact: true }).click();
  await choose(win, /^Archive/);
  await win.getByRole("button", { name: "Stop and archive" }).click();
  await expect(archived(win)).toBeVisible();
  await win.waitForTimeout(5000);
  expect(readFileSync(path.join(dir, id, "chat.jsonl"), "utf8")).not.toContain('"type":"summary"');
  // Out of the archive again: as it was.
  await expect(win.getByRole("alertdialog")).toHaveCount(0);
  expect(await win.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain("Summarizing the conversation");
});

test("archived while a chat whose folder is gone is being opened to be summed up: no empty chat stays behind (T-387)", async ({ studio }) => {
  const { win, repo } = studio;
  const copy = await ownWorktree(win, repo);
  await studio.send("hello");
  await expect(win.getByText("Fake reply: hello", { exact: true })).toBeVisible();
  await studio.send("start-lags");
  await expect(win.getByText("Fake reply: start-lags", { exact: true })).toBeVisible();
  await expect(win.getByText(/^Worked for/)).toHaveCount(2);
  const rpc = (m: string, p: unknown) => win.evaluate(([m, p]) => (window as unknown as { silence: { rpc(m: string, p: unknown): Promise<unknown> } }).silence.rpc(m, p), [m, p] as [string, unknown]);
  const ids = async () => ((await rpc("session.list", { external: false })) as { sessions: { session_id: string }[] }).sessions.map((s) => s.session_id);
  const [id] = await ids();
  expect(await ids()).toEqual([id]);
  // As after a restart, with the chat's own copy removed: the core cannot open it again and makes a new one.
  await rpc("session.close", { session_id: id });
  await expect(async () => {
    if (existsSync(copy)) execFileSync("git", ["worktree", "remove", "--force", copy], { cwd: repo });
  }).toPass({ timeout: 20_000 });
  await win.getByRole("main").getByText("start-lags", { exact: true }).click({ button: "right" });
  await win.getByRole("menuitem", { name: /^Summarize up to here/ }).click();
  await win.getByRole("dialog").getByRole("button", { name: "Summarize", exact: true }).click();
  await choose(win, /^Archive/);
  await win.getByRole("button", { name: "Stop and archive" }).click();
  await expect(archived(win)).toBeVisible();
  await win.waitForTimeout(5000);
  // The new chat now on the screen is there too: what counts is that Studio knows every one.
  const known = await win.evaluate(() => localStorage.getItem("silence.chat.history") ?? "");
  expect(known).toContain(id);
  expect((await ids()).filter((x) => !known.includes(x))).toEqual([]);
});
