// T-351.2: where the open chat works, its connectors and what the AI made, in the details column, at the size of
// a small laptop screen. The files are really written, by the fake AI's tool and as a command would; git and the disk are real.
import type { ElectronApplication, Page } from "@playwright/test";
import { rmSync } from "node:fs";
import path from "node:path";
import { expect, newChatButton, test } from "./fixtures";

const part = (win: Page, name: string) => win.getByRole("region", { name, exact: true });
const firstSession = async (win: Page) => ((await win.evaluate(() => window.silence.rpc("session.list", { external: false }))) as { sessions: { session_id: string }[] }).sessions[0]!.session_id;
/** From now on the page gets `over` in the open chat's overview, also when it reads again (a window that gets the focus does). */
const overviewWith = (app: ElectronApplication, over: { background?: object; failConnectors?: true }) =>
  app.evaluate(({ ipcMain }, o) => {
    type Handler = (e: unknown, method: string, params?: unknown) => Promise<unknown>;
    const g = globalThis as unknown as { over?: typeof o };
    const first = !g.over;
    g.over = o;
    if (!first) return;
    const real = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get("silence-rpc")!;
    ipcMain.removeHandler("silence-rpc");
    ipcMain.handle("silence-rpc", async (e, method: string, params?: unknown) => {
      const r = (await real(e, method, params)) as { result?: { connectors?: object[] } };
      if (method !== "session.overview" || !r.result) return r;
      const { background, failConnectors } = g.over!;
      return { result: { ...r.result, ...(background ? { background } : {}), ...(failConnectors ? { connectors: r.result.connectors?.map((c) => ({ ...c, status: "failed" })) } : {}) } };
    });
  }, over);
const pr = (number: number, session: string, over = {}) => ({
  url: `https://github.com/acme/app/pull/${number}`,
  repo: "acme/app",
  number,
  title: `feat(studio): a rather long title that does not fit in the column ${number}`,
  state: "open",
  draft: false,
  conflict: true,
  checks: "fail",
  failed_checks: ["unit"],
  additions: 2456,
  deletions: 202,
  sessions: [session],
  linked_at: number,
  checked_at: Date.now(),
  ...over,
});

test("Background tasks: what runs, Stop, and nothing left of them once the core is gone (T-351.3)", async ({ studio }, info) => {
  test.setTimeout(240_000);
  const { win, app } = studio;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1366, 728));
  const tasks = part(win, "Background tasks");
  await studio.send("dev-server");
  await expect(win.getByText("Fake reply: three commands started.", { exact: true })).toBeVisible({ timeout: 60_000 });
  // Two of them end after the turn: only the one that failed is told (T-388).
  await expect(tasks).toContainText("1 failed");
  await expect(tasks).not.toContainText("finished");
  const stop = tasks.getByRole("button", { name: /^Stop / });
  await expect(stop).toHaveCount(1);
  await expect(tasks).toContainText(/[1-9]\d*s/);
  await win.screenshot({ path: info.outputPath("running-dark.png") });
  const wide = await win.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".chat-overview")!;
    return el.scrollWidth - el.clientWidth;
  });
  expect(wide).toBeLessThanOrEqual(0);

  // Another chat has none, and the way back shows it at once.
  await newChatButton(win).click();
  await expect(tasks).toHaveCount(0);
  await win.locator(".history-open").first().click();
  await expect(stop).toHaveCount(1);

  // The AI does not stop it (T-366): the row says so, and the button asks again.
  await app.evaluate(({ ipcMain }) => {
    type Handler = (e: unknown, method: string, params?: unknown) => Promise<unknown>;
    const real = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get("silence-rpc")!;
    let refused = false;
    ipcMain.removeHandler("silence-rpc");
    ipcMain.handle("silence-rpc", async (e, method: string, params?: unknown) => {
      if (method !== "session.stop_background" || refused) return real(e, method, params);
      refused = true;
      return { error: "Codex did not stop it" };
    });
  });
  await stop.focus();
  await win.keyboard.press("Enter");
  await expect(tasks).toContainText("Could not stop");
  await expect(tasks).not.toContainText("Stopping…");
  await expect(stop).toHaveAttribute("aria-disabled", "false");
  await win.keyboard.press("Enter");
  await expect(stop).toHaveCount(0);
  await expect(tasks).not.toContainText("stopped");
  await expect(tasks.getByRole("button", { name: /^Background tasks/ })).toBeFocused();
  await win.screenshot({ path: info.outputPath("ended-dark.png") });

  // Stopped with nothing else to tell: the part goes, and the focus is in the box, not on nothing.
  const session_id = await firstSession(win);
  const background = async (running: object[]) => {
    const now = { running, finished: 1, failed: 0, stopped: 1 };
    await overviewWith(app, { background: now });
    await app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0]!.webContents.send("silence-event", p), { session_id, event: { type: "background", background: now } });
  };
  await background([{ id: "x", kind: "command", title: "Watch", since: Date.now() }]);
  await expect(tasks).not.toContainText("failed");
  await stop.focus();
  await win.keyboard.press("Enter");
  await background([]);
  await expect(tasks).toHaveCount(0);
  await expect(win.locator(".composer textarea")).toBeFocused();
  // One that ends by itself while the head has the focus: the same.
  await background([{ id: "y", kind: "command", title: "Build", since: Date.now() }]);
  await tasks.getByRole("button", { name: /^Background tasks/ }).focus();
  await background([]);
  await expect(tasks).toHaveCount(0);
  await expect(win.locator(".composer textarea")).toBeFocused();
  await overviewWith(app, {});

  // The core dies while one runs.
  await studio.send("dev-server");
  await expect(stop).not.toHaveCount(0);
  await app.evaluate(({ app: a }) => {
    const core = a.getAppMetrics().find((m) => m.type === "Utility" && (m.serviceName === "5ilence core" || m.name === "5ilence core"));
    process.kill(core!.pid);
  });
  await expect(tasks).toHaveCount(0);
});

test("Changes and Outputs of the open chat, then where it works and its connectors", async ({ studio }, info) => {
  test.setTimeout(240_000);
  const { win, app } = studio;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1366, 728));
  const shot = (name: string) => win.screenshot({ path: info.outputPath(`${name}.png`) });
  const both = async (name: string) => {
    await shot(`${name}-dark`);
    const was = await win.evaluate(() => {
      const el = document.querySelector<HTMLElement>("[data-theme]")!;
      const t = el.dataset.theme!;
      el.dataset.theme = "light";
      return t;
    });
    await shot(`${name}-light`);
    await win.evaluate((t) => void (document.querySelector<HTMLElement>("[data-theme]")!.dataset.theme = t), was);
  };

  // A chat without a message has no details column (T-372.1); then first only where it works.
  await expect(part(win, "Environment")).toHaveCount(0);
  await studio.send("hello");
  await expect(win.getByText("Fake reply: hello", { exact: true })).toBeVisible();
  await expect(part(win, "Environment")).toContainText("repo");
  await expect(part(win, "Environment")).toContainText("main");
  await expect(part(win, "Environment")).not.toContainText("Worktree");
  for (const p of ["Connectors", "Changes", "Outputs"]) await expect(part(win, p)).toHaveCount(0);
  await both("new-chat");

  // The chat moves to its own worktree with its first file: the block follows it.
  await studio.send("make-files");
  await expect(win.getByText("Fake reply: files made.", { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(part(win, "Environment")).toContainText(/^repo\s*Worktree$/);
  await expect(part(win, "Changes")).toContainText("silence/");
  const outputs = part(win, "Outputs");
  await expect(outputs.getByRole("button", { name: /release plan/ })).toBeVisible();
  await expect(outputs.getByRole("button", { name: "Show 1 more" })).toBeVisible();
  await expect(outputs.getByRole("button", { name: "+ 12 other files" })).toBeVisible();
  await expect(outputs).not.toContainText("part1.ts");
  // Those that do not work are in sight, the others behind one line.
  for (const s of ["Needs sign-in", "Failed", "2 more connectors"]) await expect(part(win, "Connectors")).toContainText(s);
  await both("files");

  // Every part at once, and everything unfolded: nothing sticks out of the column.
  const { sessions } = (await win.evaluate(() => window.silence.rpc("session.list", { external: false }))) as { sessions: { session_id: string }[] };
  await app.evaluate(({ BrowserWindow }, prs) => BrowserWindow.getAllWindows()[0]!.webContents.send("silence-event", { pr_changed: { prs } }), [1, 2, 3, 4].map((n) => pr(n, sessions[0]!.session_id)));
  await expect(part(win, "Changes")).toContainText("Merge conflicts");
  await both("all-parts");
  await part(win, "Connectors").getByRole("button", { name: /connectors/ }).click();
  await expect(part(win, "Connectors")).toContainText("Connected");
  await outputs.getByRole("button", { name: "Show 1 more" }).click();
  await outputs.getByRole("button", { name: "+ 12 other files" }).click();
  await expect(outputs.getByRole("button", { name: /part12\.ts/ })).toHaveCount(1);
  await win.locator(".chat-overview").evaluate((el) => (el.scrollTop = 0));
  await both("unfolded");
  await win.locator(".chat-overview").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await both("unfolded-end");
  // As narrow as the column gets.
  await win.getByRole("separator", { name: "Resize chat details" }).focus();
  for (let i = 0; i < 12; i++) await win.keyboard.press("ArrowRight");
  await both("narrow");
  const room = await win.evaluate(() => {
    const el = (s: string) => document.querySelector<HTMLElement>(s)!;
    const [b, panel] = [el(".chat-overview"), el(".chat-details")];
    return { wide: Math.max(b.scrollWidth - b.clientWidth, panel.scrollWidth - panel.clientWidth), out: panel.scrollHeight - panel.clientHeight };
  });
  expect(room.wide).toBeLessThanOrEqual(0);
  expect(room.out).toBeLessThanOrEqual(0);

  // A click opens it: text here, a picture in the viewer, a page in its folder (Explorer itself is not opened in a test).
  await app.evaluate(({ shell }) => {
    (globalThis as unknown as { shown: string[] }).shown = [];
    shell.showItemInFolder = (p) => void (globalThis as unknown as { shown: string[] }).shown.push(p);
  });
  const shown = () => app.evaluate(() => (globalThis as unknown as { shown: string[] }).shown);
  await outputs.getByRole("button", { name: /report\.html/ }).click();
  await expect.poll(shown).toHaveLength(1);
  const report = (await shown())[0]!;
  expect(path.basename(report)).toBe("report.html");
  await outputs.getByRole("button", { name: /chart\.png/ }).click();
  await expect(win.getByRole("dialog")).toBeVisible();
  await win.keyboard.press("Escape");
  await expect(win.getByRole("dialog")).toHaveCount(0);

  // Gone from the disk: the click finds nothing, and the file leaves the list.
  rmSync(report);
  await outputs.getByRole("button", { name: /report\.html/ }).click();
  await expect(outputs.getByRole("button", { name: /report\.html/ })).toHaveCount(0);
  expect(await shown()).toHaveLength(1);

  // Folded parts say the least, and stay folded for the next chat.
  await part(win, "Connectors").getByRole("button", { name: /connectors/ }).click();
  for (const p of ["Changes", "Outputs"]) await part(win, p).getByRole("button", { name: new RegExp(`^${p}`) }).click();
  await expect(outputs).toContainText("15 files");
  await both("folded");

  // None of the others works any more: their line goes, and the focus on it is in the box, not on nothing.
  await overviewWith(app, { failConnectors: true });
  const others = part(win, "Connectors").getByRole("button");
  await others.focus();
  await win.evaluate(() => void window.dispatchEvent(new Event("focus")));
  await expect(others).toHaveCount(0);
  await expect(win.locator(".composer textarea")).toBeFocused();
  await part(win, "Outputs").getByRole("button", { name: /^Outputs/ }).click();
  await outputs.getByRole("button", { name: /release plan/ }).click();
  await expect(win.getByText("# Plan").first()).toBeVisible();
  await shot("file-open");

  await newChatButton(win).click();
  await expect(win.getByText("What should the AI do in")).toBeVisible();
  await expect(outputs).toHaveCount(0);
  await expect(async () => {
    await studio.send("next");
    await expect(win.getByRole("main").getByText("next", { exact: true })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(part(win, "Environment")).toContainText("repo");
});
