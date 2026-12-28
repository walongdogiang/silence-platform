// Quitting Studio (T-279): it ends in bounded time also with a turn running, takes the core with it, and
// the chat is there the next time.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { _electron as electron, type ElectronApplication } from "@playwright/test";
import { expect, openOnlyChat, studioDir, test } from "./fixtures";

/** `QUIT_LIMIT_MS` (main/quitGuard.ts) plus room for a busy machine to start the guard and end the process. */
const BOUND_MS = 15_000;

const corePid = (app: ElectronApplication) =>
  app.evaluate(({ app: a }) => a.getAppMetrics().find((m) => m.type === "Utility" && m.name === "5ilence core")?.pid ?? 0);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/**
 * Quit like the tray menu does once it has asked; ms until the process ended. Asked by pid: a very busy
 * Windows can take seconds more to clear an ended process away (its `exit` event), which is not Studio's doing.
 */
async function quit(app: ElectronApplication): Promise<number> {
  const proc = app.process();
  const cleared = new Promise<void>((resolve) => proc.once("exit", () => resolve()));
  const t = Date.now();
  await app.evaluate(({ app: a }) => void setImmediate(() => a.quit()));
  while (alive(proc.pid!)) await new Promise((r) => setTimeout(r, 50));
  const ms = Date.now() - t;
  await cleared; // before Studio is started again on the same profile
  return ms;
}

/** Every chat's `chat.jsonl` as one text. */
const chatLogs = (dataDir: string) =>
  readdirSync(path.join(dataDir, "chats"))
    .map((c) => path.join(dataDir, "chats", c, "chat.jsonl"))
    .filter((f) => existsSync(f))
    .map((f) => readFileSync(f, "utf8"))
    .join("");

test("quits while a turn runs: the core stops it and goes too, the chat is there next time", async ({ studio }) => {
  const { app, win, env, profileDir, dataDir } = studio;
  let out = "";
  app.process().stdout?.on("data", (d) => (out += String(d)));
  await studio.send("slow");
  await expect(win.getByText("Running a slow command.")).toBeVisible();
  const core = await corePid(app);
  expect(alive(core)).toBe(true);

  expect(await quit(app)).toBeLessThan(BOUND_MS);
  await expect.poll(() => alive(core), { timeout: 2_000 }).toBe(false);
  // The core was asked to end its chats, not just cut off. It leaves the turn open in the log, so opening the
  // chat again fills it in from the CLI's history.
  expect(out).toContain("[core] stopped");
  expect(chatLogs(dataDir)).toContain('"text":"slow"');
  expect(chatLogs(dataDir)).not.toContain("turn_end");

  const again = await electron.launch({ args: [studioDir, `--user-data-dir=${profileDir}`], env });
  try {
    const w = await again.firstWindow();
    await openOnlyChat(w);
    await expect(w.getByRole("main").getByText("Running a slow command.")).toBeVisible({ timeout: 30_000 });
  } finally {
    await again.close();
  }
});

test("quits right after an answer: the core does not wait for the turn's undo point, and says what it waited for (T-335)", async ({ studio }) => {
  const { app, win } = studio;
  let out = "";
  app.process().stdout?.on("data", (d) => (out += String(d)));
  await studio.send("hello there");
  await expect(win.getByText("Fake reply: hello there")).toBeVisible();
  await quit(app);
  expect(out).toMatch(/\[core\] shutdown took \d+ ms: .*claude chat \d+ ms/);
  expect(out).toContain("[core] stopped");
});

test("quits in bounded time when Electron itself does not come to an end, and keeps what the page saved", async ({ studio }) => {
  const { app, win, env, profileDir } = studio;
  // What a busy machine does for real, for up to 25 s: the main process hangs after `quit`.
  await app.evaluate(({ app: a }) => {
    a.on("quit", () => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40_000));
  });
  const core = await corePid(app);
  await win.evaluate(() => localStorage.setItem("e2e.quit", "saved just before"));
  expect(await quit(app)).toBeLessThan(BOUND_MS);
  expect(alive(core)).toBe(false);

  // The chat list and the settings live in localStorage: being ended by the guard must not lose them.
  const again = await electron.launch({ args: [studioDir, `--user-data-dir=${profileDir}`], env });
  try {
    expect(await (await again.firstWindow()).evaluate(() => localStorage.getItem("e2e.quit"))).toBe("saved just before");
  } finally {
    await again.close();
  }
});
