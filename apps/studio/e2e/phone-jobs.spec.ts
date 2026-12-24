// Away jobs and notices in the phone app (T-280.10), in a window of a phone's size. The page, the pairing and the socket
// are the real core's. A fake-AI core has no sandbox, so it can show a job that is over but not a running one, a diff or a
// stop: those answers come from a table here. What the real core answers is tested in `packages/core/src/jobs/rpc.test.ts`.
import type { Page, TestInfo } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, launchStudio, test, type Studio } from "./fixtures";

const PORT = 47696;
type Json = Record<string, unknown>;
type Rpc = <T>(method: string, params?: unknown) => Promise<T>;
const rpc = <T>(win: Page, method: string, params?: unknown) => win.evaluate(([m, p]) => (window as unknown as { silence: { rpc: Rpc } }).silence.rpc(m as string, p), [method, params] as const) as Promise<T>;

const AT = "2026-12-23T08:00:00.000Z";
const minutes = (n: number) => new Date(Date.parse(AT) + n * 60_000).toISOString();
const PATCH = `diff --git a/src/export.ts b/src/export.ts
index 1111111..2222222 100644
--- a/src/export.ts
+++ b/src/export.ts
@@ -10,4 +10,5 @@ export function toCsv(rows: Row[]) {
   if (!rows.length) return "";
-  return rows.map(line).join(",");
+  const head = Object.keys(rows[0]).join(",");
+  return [head, ...rows.map(line)].join("\\n");
 }
 
`;
const EVENTS = [
  { ts: AT, kind: "step", text: "working" },
  { ts: minutes(1), kind: "tool", text: "pnpm install" },
  { ts: minutes(2), kind: "refused", text: "git push\nPushing is done by the user." },
  { ts: minutes(4), kind: "say", text: "The export works. I kept the table's order." },
];
const change = (p: string, over: Json = {}) => ({ path: p, change: "modified", added: 2, removed: 1, ...over });
const job = (over: Json = {}) => ({
  id: "20261223-0800-aaaa", project: "shop", title: "Add CSV export", goal: "Add a CSV export to the order list.", state: "done", step: "cleaning", created_at: AT, ended_at: minutes(72), refused: 1,
  criteria: [{ text: "The export button downloads a CSV file", met: true, note: "Checked with a unit test" }, { text: "pnpm test passes", met: false }],
  checks: { state: "passed", changed: [], results: [{ command: "pnpm test", ok: true, ms: 41_000, output: "" }] },
  result: { finished: true, ignored: [], total: 3, files: [change("src/export.ts"), change(".env", { change: "added", added: 1, removed: 0 }), change("scripts/seed.ps1", { change: "deleted", added: 0, removed: 9 })] },
  ...over,
});
const line = ({ result, checks, goal: _g, criteria: _c, refused: _r, ...rest }: Json) => ({ ...rest, ...(checks ? { checks: (checks as Json).state } : {}), ...(result ? { result: { finished: true, files: 3 } } : {}) });

/** The phone app in its own window. `answers`: instead of the core's; a function sees the params. */
async function phone({ app, win }: Studio, o: { answers?: Record<string, unknown>; init?: () => void; hash?: string } = {}): Promise<{ page: Page; calls: Array<{ method: string; params: Json }>; answers: Record<string, unknown> }> {
  const { token } = await rpc<{ token: string }>(win, "remote.set", { enabled: true, rotate: true });
  const opened = app.waitForEvent("window");
  await app.evaluate(({ BrowserWindow }) => void new BrowserWindow({ width: 390, height: 844, useContentSize: true, show: true, webPreferences: { partition: `phone-${Date.now()}` } }).loadURL("about:blank"));
  const page = await opened;
  const calls: Array<{ method: string; params: Json }> = [];
  const answers = o.answers ?? {};
  await page.routeWebSocket(/\/rpc$/, (ws) => {
    const core = ws.connectToServer();
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { id: number; method: string; params?: Json };
      calls.push({ method: m.method, params: m.params ?? {} });
      if (!(m.method in answers)) return core.send(raw);
      const a = answers[m.method];
      const result = typeof a === "function" ? (a as (p: Json) => unknown)(m.params ?? {}) : a;
      ws.send(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...(result instanceof Error ? { error: { code: -32600, message: result.message } } : { result }) }));
    });
  });
  if (o.init) await page.addInitScript(o.init);
  await page.goto(`http://127.0.0.1:${PORT}/#k=${token}`);
  if (o.hash) {
    await page.goto("about:blank");
    await page.goto(`http://127.0.0.1:${PORT}/${o.hash}`);
  }
  await expect(page.getByLabel("Connection: open")).toBeVisible();
  return { page, calls, answers };
}

/** One picture per state, kept with the test's results: they are looked at when the page changes. */
const camera = (page: Page, info: TestInfo) => async (name: string) => void (await info.attach(name, { body: await page.screenshot({ path: info.outputPath(`${name}.png`), animations: "disabled", fullPage: true }), contentType: "image/png" }));

async function withStudio(run: (studio: Studio) => Promise<void>): Promise<void> {
  const studio = await launchStudio({ fakeAi: true, env: { SILENCE_REMOTE_PORT: String(PORT) } });
  try {
    await run(studio);
  } finally {
    await studio.dispose();
  }
}

test("a finished job of the real core: list, result, and nothing that belongs on the computer", async ({}, info) => {
  await withStudio(async (studio) => {
    const { app, win, dataDir: data } = studio;
    const id = "20261223-0800-aaaa";
    const secret = "hunter2" + "hunter2";
    mkdirSync(path.join(data, "jobs", id), { recursive: true });
    const record = { v: 1, ...job({ title: "Use the new key", goal: `Sign in with "password": "${secret}"` }), root: "C:\\Users\\me\\shop", account: "me@example.com", base: "b", usage: { input: 0, output: 0, usd: 0 }, result: { ref: "r", commit: "c", finished: true, ignored: [], files: [change("src/export.ts")] } };
    writeFileSync(path.join(data, "jobs", id, "job.json"), JSON.stringify(record));
    writeFileSync(path.join(data, "jobs", id, "events.jsonl"), EVENTS.map((e) => JSON.stringify(e)).join("\n") + "\n");
    // The core reads the jobs when it starts: end this one, Studio starts the next.
    await app.evaluate(({ app: electron }) => void process.kill(electron.getAppMetrics().find((m) => m.type === "Utility" && (m.serviceName === "5ilence core" || m.name === "5ilence core"))!.pid));
    await expect.poll(() => rpc<{ jobs: unknown[] }>(win, "job.list").then((r) => r.jobs.length, () => -1), { timeout: 30_000 }).toBe(1);

    const { page, calls } = await phone(studio);
    const row = page.getByRole("button", { name: /Use the new key/ });
    await expect(row).toContainText("Done · shop · 1h 12m");
    await camera(page, info)("home");
    await row.click();
    await expect(page.getByText("Done. The checks passed.")).toBeVisible();
    await page.getByText("The job", { exact: true }).click();
    await expect(page.getByText('Sign in with "password": [REDACTED]')).toBeVisible();
    for (const no of [secret, "me@example.com", "C:\\Users"]) await expect(page.locator("body")).not.toContainText(no);
    // Its sandbox is off here, so the real core refuses the changes: the page says so.
    await page.getByRole("button", { name: /export\.ts/ }).click();
    await expect(page.getByText(/The changes could not be read: away jobs are off/)).toBeVisible();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(row).toBeVisible();
    expect(calls.map((c) => c.method)).not.toContain("job.discard");
    await rpc(win, "remote.set", { enabled: false });
    await expect(page.getByText(/Not connected\. Retrying/)).toBeVisible();
  });
});

test("a running job, stopping it, and results of every kind", async ({}, info) => {
  await withStudio(async (studio) => {
    let now: Json = job({ state: "running", step: "working", ended_at: undefined, created_at: new Date(Date.now() - 65 * 60_000).toISOString(), checks: undefined, result: undefined });
    let watch: Json[] = [];
    const { page, calls } = await phone(studio, {
      answers: {
        "job.list": () => ({ jobs: [line(now)] }),
        "job.get": () => ({ job: now, events: EVENTS, watch }),
        "job.stop": () => ((now = job({ state: "stopped", reason: "user", checks: { state: "passed", stale: true, changed: ["snap.txt"], results: [{ command: "pnpm test", ok: true, ms: 41_000, output: "" }] } })), { stopping: true }),
        "job.diff": (p: Json) => (p.index === 0 ? { diff: PATCH, masked: true } : p.index === 1 ? { secret_file: true } : new Error("git is not there")),
      },
    });
    const shot = camera(page, info);
    await page.getByRole("button", { name: /Add CSV export/ }).click();
    await expect(page.getByText("started 1h 05m ago")).toBeVisible();
    await expect(page.getByText("AI is working").first()).toBeVisible();
    await shot("running");
    await page.getByRole("button", { name: "Stop…" }).click();
    await shot("stop-question");
    await page.getByRole("button", { name: "Cancel" }).click();
    expect(calls.filter((c) => c.method === "job.stop")).toEqual([]);
    await page.getByRole("button", { name: "Stop…" }).click();
    await page.getByRole("button", { name: "Stop job" }).click();
    await expect(page.getByText("You stopped this job. The changes below are what it had done until then.")).toBeVisible();
    expect(calls.filter((c) => c.method === "job.stop").map((c) => c.params)).toEqual([{ id: "20261223-0800-aaaa" }]);
    await expect(page.getByText("These ran before the AI's last changes.")).toBeVisible();

    await page.getByRole("button", { name: /export\.ts/ }).click();
    await expect(page.locator(".diff-row.add")).toHaveCount(2);
    await expect(page.getByText("Something here looks like a password or key and is hidden.")).toBeVisible();
    await page.getByRole("button", { name: /\.env/ }).click();
    await expect(page.getByText(/its changes stay on the computer/)).toBeVisible();
    await page.getByRole("button", { name: /seed\.ps1/ }).click();
    await expect(page.getByText("The changes could not be read: git is not there")).toBeVisible();
    await shot("stopped-with-changes");
    await page.emulateMedia({ colorScheme: "dark" });
    await shot("stopped-with-changes-dark");
    await page.emulateMedia({ colorScheme: "light" });
    // Nothing is wider than the phone.
    expect(await page.evaluate(() => Array.from(document.querySelectorAll(".list *")).filter((e) => e.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);

    now = job({ state: "needs_you", reason: "question", detail: "Which separator should the file use?\nA comma or a semicolon?", checks: undefined });
    watch = [{ path: "scripts/seed.ps1", why: "runs" }];
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("button", { name: /Add CSV export/ }).click();
    await expect(page.getByText("Which separator should the file use?")).toBeVisible();
    await expect(page.getByText(/choose Use as new job/)).toBeVisible();
    await expect(page.getByRole("region", { name: "Read these files first" })).toContainText("scripts/seed.ps1");
    await shot("needs-you");

    // Paused (T-280.4): it goes on, but only from Studio. Then it waits for the limit.
    now = job({ state: "needs_you", reason: "auth", paused: true, in_sandbox: true, checks: undefined });
    watch = [];
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("button", { name: /Add CSV export/ }).click();
    await expect(page.getByText("Claude is not signed in inside the sandbox any more.")).toBeVisible();
    await expect(page.getByText(/This job can go on: on the computer, open it in Away jobs and choose Continue\./)).toBeVisible();
    await expect(page.getByText(/This job is over|still in the sandbox/)).toHaveCount(0);
    await shot("paused");
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();
    now = job({ state: "running", step: "waiting", ended_at: undefined, checks: undefined, result: undefined, wait: { since: soon, until: soon, retry_at: soon } });
    await expect(page.getByText(/Claude's usage limit is reached\. It is back at \w{3} \d+ \w+, \d\d:\d\d/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Stop…" })).toBeVisible();
    await shot("waiting");
    now = { ...now, wait: { why: "network", since: soon, retry_at: soon } };
    await expect(page.getByText(/5ilence has no connection to Claude\. It tries again at/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("No connection", { exact: true }).first()).toBeVisible();
    await shot("waiting-network");

    now = job({ state: "failed", reason: "wall", detail: "network", checks: undefined, result: undefined, in_sandbox: true });
    watch = [];
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("button", { name: /Add CSV export/ }).click();
    await expect(page.getByText("Its files are still in the sandbox.")).toBeVisible();
    await shot("failed");
    // No highlighter comes to the phone.
    expect(await page.evaluate(() => performance.getEntriesByType("resource").filter((r) => /shiki/i.test(r.name)).length)).toBe(0);
  });
});

/** Electron has no push service: a browser that has one, as far as the page can see. */
function fakeBrowser() {
  const w = window as unknown as Record<string, unknown> & { permission?: NotificationPermission; facts?: { secure?: boolean; ios?: boolean } };
  const q = new URLSearchParams(location.search);
  w.permission = (q.get("permission") ?? "default") as NotificationPermission;
  if (q.has("insecure")) Object.defineProperty(window, "isSecureContext", { value: false });
  if (q.has("iphone")) Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)" });
  let sub: unknown = null;
  const key = { buffer: null as ArrayBuffer | null };
  const pushManager = {
    getSubscription: async () => sub,
    subscribe: async (o: { applicationServerKey: Uint8Array }) => {
      key.buffer = o.applicationServerKey.slice().buffer as ArrayBuffer;
      return (sub = { endpoint: "https://fcm.googleapis.com/fcm/send/e2e", options: { applicationServerKey: key.buffer }, toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/e2e", keys: {} }), unsubscribe: async () => ((sub = null), true) });
    },
  };
  const reg = { pushManager };
  const target = new EventTarget() as EventTarget & Record<string, unknown>;
  Object.assign(target, { register: async () => reg, getRegistration: async () => reg, ready: Promise.resolve(reg) });
  Object.defineProperty(navigator, "serviceWorker", { value: target });
  (w as { PushManager?: unknown }).PushManager ??= class {};
  Object.defineProperty(window, "Notification", { value: { get permission() { return w.permission; }, requestPermission: async () => (w.permission = "granted") } });
}

test("notices: what is in the way, on, test, off, and the way from a notice to its job", async ({}, info) => {
  await withStudio(async (studio) => {
    const jobs = [job({ id: "b", title: "Still running", state: "running", step: "checking", ended_at: undefined, result: undefined, checks: undefined }), job({ id: "a", title: "Ended last" })];
    let on = false;
    const { page, calls, answers } = await phone(studio, {
      init: fakeBrowser,
      answers: {
        "job.list": { jobs: jobs.map(line) },
        "job.get": (p: Json) => ({ job: jobs.find((j) => j.id === p.id), events: EVENTS, watch: [] }),
        "push.status": (p: Json) => ({ key: "BAcH_-A", phone: !on ? "none" : p.endpoint ? "this" : "other" }),
        "push.subscribe": () => ((on = true), { ok: true }),
        "push.unsubscribe": () => ((on = false), { ok: true }),
        "push.test": { ok: true },
      },
    });
    const shot = camera(page, info);
    const card = page.getByRole("region", { name: "Notices" });
    await expect(card).toContainText("Get a notice when a job is done, needs you or failed.");
    await shot("notices-off");
    await card.getByRole("button", { name: "Turn on" }).click();
    await expect(card).toContainText("On for this phone.");
    expect(calls.find((c) => c.method === "push.subscribe")!.params).toMatchObject({ subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/e2e" } });
    await card.getByRole("button", { name: "Send a test" }).click();
    await expect(card.getByRole("status")).toContainText("Sent.");
    await shot("notices-on");
    answers["push.test"] = { ok: false, error: 'the push service answered 403: {"reason":"BadJwtToken"}' };
    await card.getByRole("button", { name: "Send a test" }).click();
    await expect(card.getByRole("alert")).toContainText("BadJwtToken");
    await card.getByRole("button", { name: "Turn off" }).click();
    await expect(card.getByRole("button", { name: "Turn on" })).toBeVisible();

    // The app is open and a notice is tapped (`public/sw.js` sends this).
    await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { open: "jobs" } })));
    await expect(page.getByRole("heading", { name: "Ended last" })).toBeVisible();

    const visit = async (query: string, text: string, name: string) => {
      await page.goto(`http://127.0.0.1:${PORT}/?${query}`);
      await expect(card).toContainText(text);
      await shot(name);
    };
    on = false;
    await visit("insecure", "Notices need the https address", "notices-insecure");
    await visit("iphone", "iPhone allows notices only for apps on the home screen", "notices-iphone");
    await visit("permission=denied", "Notices of this app are blocked", "notices-denied");
    // The app was closed: the notice opens it here, and the address is clean again.
    await page.goto("about:blank");
    await page.goto(`http://127.0.0.1:${PORT}/#jobs`);
    await expect(page.getByRole("heading", { name: "Ended last" })).toBeVisible();
    expect(new URL(page.url()).hash).toBe("");
  });
});

test("the service worker says why the app cannot be opened", async ({}, info) => {
  await withStudio(async (studio) => {
    const { page } = await phone(studio);
    await page.evaluate(async () => {
      await navigator.serviceWorker.register("sw.js");
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect(page.getByLabel("Connection: open")).toBeVisible();
    await rpc(studio.win, "remote.set", { enabled: false });
    await page.reload().catch(() => undefined);
    await expect(page.getByRole("heading", { name: "Your computer cannot be reached" })).toBeVisible();
    await camera(page, info)("unreachable");
    await rpc(studio.win, "remote.set", { enabled: true });
    await page.getByRole("link", { name: "Try again" }).click();
    await expect(page.getByLabel("Connection: open")).toBeVisible();
  });
});
