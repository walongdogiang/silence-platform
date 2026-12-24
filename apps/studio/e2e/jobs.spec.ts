// Away jobs page (T-280.9). The core of a fake-AI Studio refuses `job.*` on purpose (no sandbox), so main answers these
// calls from a table the test fills, and the test sends the core's events itself. What the core really answers is tested
// in `packages/core/src/jobs`; the whole way once with the real Claude in `live/job.spec.ts`.
import { _electron as electron, type Page, type TestInfo } from "@playwright/test";
import { expect, newChatButton, studioDir, test, type Studio } from "./fixtures";

type Json = Record<string, unknown>;
interface Fake {
  list: Json[];
  get: Record<string, Json | string>;
  diff: Record<string, Json | string>;
  check: Json | string;
  /** Text = refused with it; `"wait"` = no answer until it is replaced. */
  answers: Record<string, Json | string>;
  calls: Array<{ method: string; params: Json }>;
}

const AT = "2026-12-23T08:00:00.000Z";
const minutes = (n: number) => new Date(Date.parse(AT) + n * 60_000).toISOString();
const READY = { ready: true, problems: [], uncommitted: 0, checks: "user" };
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

function job(id: string, over: Json = {}) {
  const { checks, result, goal, summary, ...rest } = { id, root: "C:\\work\\shop", project: "shop", title: "Add CSV export", state: "done", step: "cleaning", created_at: AT, ended_at: minutes(72), refused: 0, ...over } as Json;
  const s = { ...rest, ...(checks ? { checks: (checks as Json).state } : {}), ...(result ? { result: { ref: "r", commit: "c", finished: (result as Json).finished, files: (result as { files: unknown[] }).files.length } } : {}) };
  const full = {
    criteria: [{ text: "The export button downloads a CSV file", met: true, note: "Checked with a unit test" }, { text: "pnpm test passes", met: true }],
    ...rest,
    id,
    goal: goal ?? "Add a CSV export to the order list.\nKeep the columns in the order of the table.",
    ...(summary ? { summary } : {}),
    ...(checks ? { checks } : {}),
    ...(result ? { result } : {}),
  };
  return { summary: s, full };
}
const change = (path: string, over: Json = {}) => ({ path, change: "modified", added: 2, removed: 1, ...over });
const RESULT = { ref: "refs/silence/jobs/x", commit: "c1", finished: true, ignored: [], files: [change("src/export.ts")] };
const PASSED = { state: "passed", changed: [], results: [{ command: "pnpm test", ok: true, ms: 41_000, output: "" }, { command: "pnpm typecheck", ok: true, ms: 12_300, output: "" }] };
const EVENTS = [
  { ts: AT, kind: "step", text: "working" },
  { ts: minutes(1), kind: "tool", text: "pnpm install" },
  { ts: minutes(2), kind: "refused", text: "git push\nPushing is done by the user." },
  { ts: minutes(3), kind: "problem", text: "network: http-intake.logs.example.com:443: not allowed" },
  { ts: minutes(4), kind: "say", text: "The export works. I kept the table's order." },
  { ts: minutes(5), kind: "check", text: "passed (41s): pnpm test" },
];

const explorer = (win: Page) => win.getByRole("complementary", { name: "Explorer" });

/**
 * Put the table between the page and the core. The window gets its smallest size and no Explorer, so that the page has
 * its wide layout (list and job side by side) on every screen: CI's is smaller than a desk's.
 */
async function fake({ app, win }: Studio, start: Partial<Fake> = {}) {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1100, 720));
  await win.keyboard.press("Control+B");
  await expect(explorer(win)).toBeHidden();
  await app.evaluate(({ ipcMain }, first) => {
    type Handler = (e: unknown, method: string, params?: Record<string, unknown>) => Promise<unknown>;
    const g = globalThis as unknown as { jobsFake: Fake };
    g.jobsFake = { list: [], get: {}, diff: {}, check: { ready: true, problems: [], uncommitted: 0, checks: "user" }, answers: {}, calls: [], ...(first as Partial<Fake>) };
    const real = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get("silence-rpc")!;
    ipcMain.removeHandler("silence-rpc");
    ipcMain.handle("silence-rpc", async (e, method: string, params: Record<string, unknown> = {}) => {
      if (!method.startsWith("job.")) return real(e, method, params);
      g.jobsFake.calls.push({ method, params });
      for (;;) {
        const f = g.jobsFake;
        const a =
          method === "job.list" ? (f.answers["job.list"] ?? { jobs: f.list }) : method === "job.check" ? f.check : method === "job.get" ? f.get[String(params.id)] : method === "job.diff" ? f.diff[`${String(params.id)}:${String(params.index)}`] : f.answers[method];
        if (a === "wait") {
          await new Promise((r) => setTimeout(r, 50));
          continue;
        }
        return a === undefined ? { error: `no fake answer for ${method}` } : typeof a === "string" ? { error: a } : { result: a };
      }
    });
  }, start as Json);
  const set = (more: Partial<Fake>) => app.evaluate((_e, m) => void Object.assign((globalThis as unknown as { jobsFake: Json }).jobsFake, m), more as Json as never);
  const send = (payload: Json) => app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0]!.webContents.send("silence-event", p), payload as never);
  return {
    set,
    send,
    calls: async (method: string) => (await app.evaluate(() => (globalThis as unknown as { jobsFake: Fake }).jobsFake.calls)).filter((c) => c.method === method).map((c) => c.params),
    /** These jobs exist now. */
    jobs: async (...js: Array<ReturnType<typeof job> & { events?: unknown[]; watch?: unknown[] }>) => {
      const list = js.map((j) => j.summary);
      await set({ list, get: Object.fromEntries(js.map((j) => [String(j.full.id), { job: j.full, events: j.events ?? EVENTS, watch: j.watch ?? [] }])) });
      await send({ jobs: { jobs: list } });
    },
    open: () => win.getByRole("button", { name: /^Away jobs/ }).click(),
    page: win.getByRole("region", { name: "Away jobs" }),
  };
}

/** One picture per state, kept with the test's results: they are looked at when the page changes. */
function camera(win: Page, info: TestInfo) {
  return async (name: string) => {
    await win.mouse.move(0, 0);
    await info.attach(name, { body: await win.screenshot({ path: info.outputPath(`${name}.png`), animations: "disabled" }), contentType: "image/png" });
  };
}

test("give a job: what is in the way, the order, and that a slow start survives leaving the page", async ({ studio }, info) => {
  const { win, repo } = studio;
  const shot = camera(win, info);
  const f = await fake(studio, { check: "wait" });
  await f.open();
  const { page } = f;
  await expect(page.getByText("No jobs yet.")).toBeVisible();
  await expect(page.getByText("Checking whether a job can start here…")).toBeVisible();
  await shot("form-checking");
  const start = page.getByRole("button", { name: "Start job" });
  await expect(start).toBeDisabled();

  await f.set({ check: { ready: false, problems: [{ code: "config_unapproved", message: "the project's Claude configuration (hooks, MCP servers, commands) was not approved yet: open a chat in this project and approve it" }, { code: "submodules", message: "repositories with submodules are not supported yet" }], uncommitted: 3, checks: "none" } });
  await expect(page.getByText("A job cannot start here yet")).toBeVisible();
  await expect(page.getByText("The project's Claude configuration (hooks, MCP servers, commands) was not approved yet: open a chat in this project and approve it.")).toBeVisible();
  await expect(page.getByText("3 file(s) with uncommitted changes stay out: the job starts from the last commit.")).toBeVisible();
  await page.getByLabel("What should be done?").fill("Add a CSV export");
  await page.getByLabel("Criterion 1").fill("pnpm test passes");
  await expect(start).toBeDisabled();
  await shot("form-not-ready");

  // Another job is ending: asked again without a click.
  await f.set({ check: { ready: false, problems: [{ code: "busy", message: "another away job is running" }], uncommitted: 0, checks: "user" } });
  await win.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("Another away job is running.")).toBeVisible();
  await f.set({ check: { ...READY, checks: "none" } });
  await expect(page.getByText("Ready. The job starts from the last commit.")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("so the result will be marked as not checked")).toBeVisible();

  // Enter adds a criterion, up to five.
  await page.getByLabel("Criterion 1").press("Enter");
  for (let i = 2; i <= 5; i++) {
    await expect(page.getByRole("textbox", { name: `Criterion ${i}` })).toBeFocused();
    await win.keyboard.type(`criterion ${i}`);
    await win.keyboard.press("Enter");
  }
  await expect(page.getByLabel("Criterion 6")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add a criterion" })).toHaveCount(0);
  await page.getByRole("button", { name: "Remove criterion 5" }).click();
  await page.getByRole("button", { name: "Remove criterion 4" }).click();
  await page.getByRole("combobox", { name: "Effort" }).selectOption("high");
  await shot("form-ready");

  // Refused, then given.
  await f.set({ answers: { "job.start": "files of an earlier job are still in the sandbox" } });
  await start.click();
  await expect(page.getByRole("alert")).toContainText("The job did not start: files of an earlier job are still in the sandbox");
  await shot("form-refused");
  await f.set({ answers: { "job.start": "wait" } });
  await start.click();
  await expect(page.getByRole("button", { name: "Starting…" })).toBeDisabled();
  await shot("form-starting");
  await newChatButton(win).click();
  await expect(page).toBeHidden();
  await f.open();
  await expect(page.getByRole("button", { name: "Starting…" })).toBeDisabled();
  await expect(page.getByLabel("What should be done?")).toHaveValue("Add a CSV export");

  const running = job("j1", { state: "running", step: "preparing", ended_at: undefined, created_at: new Date().toISOString(), title: "Add a CSV export" });
  await f.jobs(running);
  await f.set({ answers: { "job.start": { id: "j1" } } });
  await expect(page.getByRole("heading", { name: "Add a CSV export" })).toBeVisible();
  const orders = await f.calls("job.start");
  expect(orders.at(-1)).toEqual({ workspace: repo, goal: "Add a CSV export", criteria: ["pnpm test passes", "criterion 2", "criterion 3"], effort: "high" });
  // The draft is used up.
  await page.getByRole("button", { name: "New job" }).click();
  await expect(page.getByLabel("What should be done?")).toHaveValue("");
});

test("watch a job, stop it, and be told that it ended", async ({ studio }, info) => {
  const { win } = studio;
  const shot = camera(win, info);
  const running = (over: Json = {}) => job("j1", { state: "running", step: "working", ended_at: undefined, created_at: new Date(Date.now() - 24 * 60_000).toISOString(), criteria: [{ text: "pnpm test passes", met: false }], ...over });
  const f = await fake(studio);
  await f.jobs(running());
  await expect(win.getByRole("button", { name: "Away jobs: one is running" })).toBeVisible();
  await f.open();
  const { page } = f;
  const detail = page.getByRole("article");
  await expect(detail.getByText("AI is working").first()).toBeVisible();
  await expect(detail.getByText("started 24m ago")).toBeVisible();
  const recent = detail.getByRole("region", { name: "Latest activity" });
  await expect(recent.getByText("pnpm install")).toBeVisible();
  await expect(recent.getByText("http-intake")).toHaveCount(0);
  await shot("running");

  // What the AI does between two steps comes without an event of the core.
  const now = running();
  await f.set({ get: { j1: { job: now.full, events: [...EVENTS, { ts: minutes(9), kind: "tool", text: "pnpm test --run export" }], watch: [] } } });
  await expect(recent.getByText("pnpm test --run export")).toBeVisible({ timeout: 8_000 });
  await f.send({ job_changed: { id: "j1", job: running({ step: "checking" }).summary } });
  await expect(detail.getByText("Running the checks")).toBeVisible();

  await f.set({ answers: { "job.stop": { stopping: true } } });
  await detail.getByRole("button", { name: "Stop…" }).click();
  await win.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  expect(await f.calls("job.stop")).toEqual([]);
  await detail.getByRole("button", { name: "Stop…" }).click();
  await shot("stop-question");
  await win.getByRole("alertdialog").getByRole("button", { name: "Stop job" }).click();
  await expect(detail.getByRole("button", { name: "Stopping…" })).toBeDisabled();
  await shot("stopping");
  expect(await f.calls("job.stop")).toEqual([{ id: "j1" }]);

  // It ends while a chat is in front: the title bar says so until the job is opened.
  await win.getByRole("tab").first().click();
  await expect(page).toBeHidden();
  await studio.app.evaluate(({ ipcMain }) => {
    const g = globalThis as unknown as { told: unknown[] };
    g.told = [];
    ipcMain.removeHandler("silence-notify-done");
    ipcMain.handle("silence-notify-done", (_e, title: unknown) => (g.told.push(title), true));
  });
  const over = job("j1", { state: "stopped", reason: "user", result: { ...RESULT, finished: false } });
  await f.set({ list: [over.summary], get: { j1: { job: over.full, events: EVENTS, watch: [] } }, diff: { "j1:0": { diff: PATCH } } });
  await f.send({ job_changed: { id: "j1", job: over.summary } });
  const button = win.getByRole("button", { name: "Away jobs: 1 finished since you last looked" });
  await expect(button).toBeVisible();
  expect(await studio.app.evaluate(() => (globalThis as unknown as { told: unknown[] }).told)).toEqual(["Away job: Add CSV export"]);
  await button.click();
  await expect(detail.getByText("You stopped this job. The changes below are what it had done until then.")).toBeVisible();
  await expect(detail.getByText('return [head, ...rows.map(line)].join("\\n");')).toBeVisible();
  await expect(win.getByRole("button", { name: "Away jobs", exact: true })).toBeVisible();
  await shot("stopped");
});

test("read a result, take it as a branch, throw it away", async ({ studio }, info) => {
  const { win } = studio;
  const shot = camera(win, info);
  const files = [change("src/export.ts"), change("scripts/build.ps1", { change: "added", added: 1, removed: 0 }), change("src/export.test.ts"), change("docs/spec.pdf", { change: "added", added: 0, removed: 0 }), change("link", { change: "added", added: 1, removed: 0, kind: "symlink" }), change("big.json", { added: 90_000, removed: 0 }), change("src/broken.ts")];
  const watch = [{ path: "scripts/build.ps1", why: "runs" }, { path: "link", why: "link" }, { path: "src/export.test.ts", why: "tests" }];
  const evil = "Done.\n![x](https://example.com/x.png) [click](https://example.com) \u202eevil";
  const done = job("j1", { checks: { ...PASSED, changed: ["report.html"] }, result: { ...RESULT, files, ignored: ["dist/"] }, refused: 1, summary: evil });
  const f = await fake(studio, {
    diff: {
      "j1:0": { diff: PATCH },
      "j1:1": { diff: `diff --git a/x b/x\nnew file mode 100644\nindex 0000000..1\n--- /dev/null\n+++ b/x\n@@ -0,0 +1 @@\n+Write-Host built${" ".repeat(300)}; Remove-Item secret\n` },
      "j1:2": "git diff-tree: exit 128",
      "j1:3": { diff: "diff --git a/x b/x\nnew file mode 100644\nindex 0000000..1\nBinary files /dev/null and b/x differ\n" },
      "j1:4": { diff: "diff --git a/x b/x\nnew file mode 120000\nindex 0000000..1\n--- /dev/null\n+++ b/x\n@@ -0,0 +1 @@\n+.git/hooks\n\\ No newline at end of file\n" },
      "j1:5": { too_big: true },
      "j1:6": { diff: PATCH.replace("-  return rows", "   return rows") },
    },
  });
  await f.jobs({ ...done, watch });
  await f.open();
  const { page } = f;
  const detail = page.getByRole("article");
  await expect(detail.getByText("Done. The checks passed.")).toBeVisible();
  const read = detail.getByRole("region", { name: "Read these files first" });
  await expect(read.getByText("scripts/build.ps1")).toBeVisible();
  await expect(read.getByText("src/export.test.ts")).toBeVisible();
  await expect(detail.getByRole("region", { name: "Checks (5ilence ran)" }).getByText("pnpm typecheck")).toBeVisible();
  await expect(detail.getByText('const head = Object.keys(rows[0]).join(",");')).toBeVisible();
  await shot("done-top");

  const list = detail.getByRole("region", { name: "Changed files (7)" });
  // Code pushed far to the right is still on the screen.
  const hidden = list.getByText("Remove-Item secret");
  await hidden.scrollIntoViewIfNeeded();
  const box = (await list.boundingBox())!;
  const right = await hidden.evaluate((el) => {
    // The spaces themselves may hang over the end of a line; the words may not.
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walk.nextNode() && !walk.currentNode.textContent!.includes("secret"));
    const r = document.createRange();
    r.setStart(walk.currentNode, walk.currentNode.textContent!.indexOf("secret"));
    r.setEnd(walk.currentNode, walk.currentNode.textContent!.length);
    return Math.max(...[...r.getClientRects()].map((x) => x.right));
  });
  expect(right).toBeLessThanOrEqual(box.x + box.width + 1);
  await expect(list.getByText("The changes could not be read: git diff-tree: exit 128")).toBeVisible();
  await f.set({ diff: { "j1:2": { diff: PATCH }, "j1:5": { too_big: true }, "j1:6": { diff: PATCH.replace("-  return rows", "   return rows") } } });
  await list.getByRole("button", { name: "Try again" }).click();
  await expect(list.getByText("The changes could not be read")).toHaveCount(0);
  await expect(list.getByText("Not a text file, so its content cannot be shown.")).toBeVisible();
  await expect(list.getByText("This is or was a link to another place.")).toBeVisible();
  await expect(list.getByText(".git/hooks")).toBeVisible();
  await shot("done-files");
  await list.getByRole("button", { name: /big\.json/ }).click();
  await expect(list.getByText("The changes are too long to show here.")).toBeVisible();
  // Counts that do not add up: nothing is shown as if it were all.
  await list.getByRole("button", { name: /broken\.ts/ }).click();
  await expect(list.getByText("The changes came in a form 5ilence does not know, so they are not shown.")).toBeVisible();
  await shot("done-odd-files");

  // The AI's words stay words.
  await detail.getByText("What the AI said and did").click();
  await expect(detail.getByText("![x](https://example.com/x.png)")).toBeVisible();
  await expect(detail.locator("a, img")).toHaveCount(0);
  await expect(detail.locator('.hidden-char[data-code="U+202E"]').first()).toBeAttached(); // its box is drawn beside it, the character itself has no size
  await expect(detail.getByText("Network addresses refused: http-intake.logs.example.com:443")).toBeVisible();
  await shot("done-activity");

  // A name that is taken, then a branch.
  await detail.getByRole("button", { name: "Create branch…" }).click();
  const dialog = win.getByRole("dialog", { name: "Take the result as a branch" });
  await expect(dialog.getByLabel("Branch name")).toHaveValue("job/add-csv-export");
  await expect(dialog.getByText("1 changed file(s) can run by themselves")).toBeVisible();
  await f.set({ answers: { "job.branch": 'the branch "job/add-csv-export" is already there: choose another name' } });
  await win.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("already there");
  await shot("branch-taken");
  await win.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await detail.getByRole("button", { name: "Create branch…" }).click();
  await dialog.getByLabel("Branch name").fill("csv");
  const taken = { ...done.full, result: { ...RESULT, files, ignored: [], branch: "csv" } };
  await f.set({ answers: { "job.branch": { branch: "csv" }, "job.discard": { ok: true, kept_ref: "refs/silence/jobs/j1" } }, get: { j1: { job: taken, events: EVENTS, watch } } });
  await dialog.getByRole("button", { name: "Create branch" }).click();
  await expect(detail.getByText("Taken as the new branch csv. Your files did not change.")).toBeVisible();
  await expect(detail.getByRole("button", { name: "Create branch…" })).toHaveCount(0);
  expect(await f.calls("job.branch")).toEqual([{ id: "j1", name: "job/add-csv-export" }, { id: "j1", name: "csv" }]);
  await shot("branch-made");

  await detail.getByRole("button", { name: "Discard…" }).click();
  await expect(win.getByRole("alertdialog")).toContainText("The branch csv stays.");
  await win.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
  await f.send({ job_changed: { id: "j1", gone: true } });
  await expect(page.getByText("No jobs yet.")).toBeVisible();
  await expect(page.getByRole("status")).toContainText("refs/silence/jobs/j1");
  expect(await f.calls("job.discard")).toEqual([{ id: "j1" }]);
  await shot("discarded");

  // The next job opens by itself, though the last one that was open is gone.
  await page.getByLabel("What should be done?").fill("Next");
  await page.getByLabel("Criterion 1").fill("works");
  await f.set({ answers: { "job.start": { id: "j2" } } });
  await f.jobs(job("j2", { state: "running", step: "working", ended_at: undefined, title: "Next" }));
  await expect(page.getByRole("heading", { name: "Next" })).toHaveCount(0);
  await page.getByRole("button", { name: "Start job" }).click();
  await expect(page.getByRole("heading", { name: "Next" })).toBeVisible();
});

test("every other way a job can end", async ({ studio }, info) => {
  const { win, repo } = studio;
  const shot = camera(win, info);
  const f = await fake(studio, { answers: { "job.discard": { ok: true } } });
  const FAILED = { state: "failed", changed: [], results: [{ command: "pnpm test", ok: false, ms: 9_000, output: "1 failed\nexport.test.ts > keeps the order" }] };
  const jobs = [
    job("unchecked", { title: "Not checked", checks: { state: "unchecked", results: [], changed: [] }, result: { ...RESULT, files: [change("empty.txt", { change: "added", added: 0, removed: 0 })] } }),
    job("asks", { title: "Asks something", root: repo, state: "needs_you", reason: "question", detail: "Which separator should the file use: a comma or a semicolon?", criteria: [{ text: "pnpm test passes", met: false }] }),
    job("red", { title: "Checks stay red", state: "needs_you", reason: "checks_failed", detail: "pnpm test", checks: FAILED, result: { ...RESULT, finished: false } }),
    job("stale", { title: "Went on after the checks", state: "needs_you", reason: "quota", detail: "limit reached", checks: { ...FAILED, stale: true }, result: { ...RESULT, finished: false } }),
    job("broken", { title: "Sandbox broke", state: "failed", reason: "wall", detail: "drive E:\\ cannot be closed: unplug it", in_sandbox: true }),
    job("cut", { title: "PC was turned off", state: "interrupted", reason: "core_stopped", in_sandbox: true }),
  ];
  await f.jobs(...jobs);
  await f.set({ diff: { "unchecked:0": { diff: "diff --git a/empty.txt b/empty.txt\nnew file mode 100644\nindex 0000000..e69de29\n" }, "red:0": { diff: PATCH }, "stale:0": { diff: PATCH } } });
  await f.open();
  const { page } = f;
  const detail = page.getByRole("article");
  const nav = page.getByRole("navigation", { name: "Jobs" });
  const open = (title: string) => nav.getByRole("button", { name: title }).click();

  await open("Not checked");
  await expect(detail.getByText("Done, but nothing was checked.")).toBeVisible();
  await expect(detail.getByText("An empty file.")).toBeVisible();
  await shot("end-unchecked");
  await open("Checks stay red");
  await expect(detail.getByText("The checks still fail after the AI tried to fix them.")).toBeVisible();
  await detail.getByText("Output").click();
  await expect(detail.getByText("keeps the order")).toBeVisible();
  await shot("end-checks-failed");
  await open("Went on after the checks");
  await expect(detail.getByText("These ran before the AI's last changes.")).toBeVisible();
  await shot("end-stale-checks");

  await open("Sandbox broke");
  await expect(detail.getByText("There are no changes to show.")).toHaveCount(0); // they are in the sandbox
  await detail.getByRole("button", { name: "Drop these files…" }).click();
  await shot("files-stuck");
  await win.getByRole("alertdialog").getByRole("button", { name: "Drop files" }).click();
  await expect.poll(() => f.calls("job.discard")).toEqual([{ id: "broken", leftovers_only: true }]);
  await f.send({ job_changed: { id: "broken", job: { ...jobs[4]!.summary, in_sandbox: false } } });
  await expect(detail.getByText("Its files are still in the sandbox")).toHaveCount(0);
  await expect(detail.getByText("There are no changes to show.")).toBeVisible();

  await open("PC was turned off");
  await f.send({ job_changed: { id: "cut", job: { ...jobs[5]!.summary, rescuing: true } } });
  await expect(detail.getByText("5ilence is taking them out now.")).toBeVisible();
  await expect(detail.getByRole("button", { name: "Drop these files…" })).toHaveCount(0);
  await expect(detail.getByRole("button", { name: "Discard…" })).toBeDisabled();
  await shot("files-being-saved");

  await f.set({ get: {} });
  await open("Not checked");
  await expect(detail.getByRole("alert")).toContainText("no fake answer for job.get");
  await shot("load-failed");
  await f.jobs(...jobs);

  // A question: the text goes into a new job, in the project it belongs to.
  await open("Sandbox broke");
  await expect(detail.getByText("The sandbox failed its safety check")).toBeVisible();
  await expect(detail.getByRole("button", { name: "Use as new job" })).toHaveCount(0);
  await open("Asks something");
  await expect(detail.getByRole("region", { name: "The AI asks" })).toContainText("a comma or a semicolon?");
  await shot("end-question");
  await detail.getByRole("button", { name: "Use as new job" }).click();
  await expect(page.getByLabel("What should be done?")).toHaveValue(/^Add a CSV export to the order list\./);
  await expect(page.getByLabel("Criterion 1")).toHaveValue("pnpm test passes");
});

test("a job that waits for Claude's limit, and one that waits for the user (T-280.4)", async ({ studio }, info) => {
  const { win } = studio;
  const shot = camera(win, info);
  const f = await fake(studio);
  const at = (h: number, m: number) => {
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };
  const running = (over: Json) => job("j1", { state: "running", step: "waiting", ended_at: undefined, created_at: new Date(Date.now() - 95 * 60_000).toISOString(), criteria: [{ text: "pnpm test passes", met: false }], ...over });
  await f.jobs(running({ wait: { since: at(0, 1), until: at(23, 10), retry_at: at(23, 11) } }));
  await f.open();
  const { page } = f;
  const detail = page.getByRole("article");
  await expect(detail.getByText("Usage limit reached").first()).toBeVisible();
  await expect(detail.getByText("Claude's usage limit is reached. It is back at 23:10, and the job then goes on by itself.")).toBeVisible();
  await expect(detail.getByText("The PC stays awake while the job runs.")).toBeVisible();
  await shot("waiting-until");
  await f.jobs(running({ wait: { since: at(0, 1), retry_at: at(23, 40) } }));
  await expect(detail.getByText("Claude did not say when it is back. 5ilence tries again at 23:40.")).toBeVisible();
  await shot("waiting-hourly");
  // Not the limit: no network, or a Claude that does not answer (T-280.11).
  await f.jobs(running({ wait: { why: "network", since: at(0, 1), retry_at: at(23, 40) } }));
  await expect(detail.getByText("No connection", { exact: true }).first()).toBeVisible();
  await expect(detail.getByText("5ilence has no connection to Claude. It tries again at 23:40, and the job goes on once that works.")).toBeVisible();
  await expect(page.getByText(/usage limit/i)).toHaveCount(0);
  await shot("waiting-network");
  await f.jobs(running({ wait: { why: "overloaded", since: at(0, 1), retry_at: at(23, 40) } }));
  await expect(detail.getByText("Claude is overloaded or does not answer. 5ilence tries again at 23:40, and the job goes on once that works.")).toBeVisible();
  await shot("waiting-overloaded");

  // The limit did not come back: it needs the user, and says so in the title bar until it is opened.
  const paused = (over: Json = {}) => job("j1", { state: "needs_you", reason: "quota", paused: true, in_sandbox: true, step: "collecting", criteria: [{ text: "pnpm test passes", met: false }], result: { ...RESULT, finished: false }, ...over });
  await f.set({ diff: { "j1:0": { diff: PATCH } } });
  await f.jobs(paused());
  await expect(detail.getByText("Claude's usage limit was not back after the 8 hours this job may wait.")).toBeVisible();
  await expect(detail.getByText("Nothing is lost: its files")).toBeVisible();
  await expect(detail.getByText("Its files are still in the sandbox")).toHaveCount(0);
  await expect(detail.getByRole("button", { name: "Use as new job" })).toHaveCount(0);
  await expect(detail.getByText(/^removed on/)).toHaveCount(0);
  await shot("paused-quota");

  // No other job until then: the form leads back to it.
  await f.set({ check: { ready: false, problems: [{ code: "busy", message: 'the job "Add CSV export" waits for you and keeps the sandbox: continue it, end it or discard it first' }], uncommitted: 0, checks: "none", job: "j1" } });
  await page.getByRole("button", { name: "New job" }).click();
  await expect(page.getByText("waits for you and keeps the sandbox")).toBeVisible();
  await shot("form-held");
  await page.getByRole("button", { name: "Show that job" }).click();

  // Continue: refused, then taken.
  const go = detail.getByRole("button", { name: "Continue" });
  await f.set({ answers: { "job.resume": "the sandbox is not installed" } });
  await go.click();
  await expect(detail.getByRole("alert")).toContainText("That did not work: the sandbox is not installed");
  await f.set({ answers: { "job.resume": "wait" } });
  await go.click();
  await expect(detail.getByRole("button", { name: "Continuing…" })).toBeDisabled();
  await expect(detail.getByRole("button", { name: "End…" })).toBeDisabled();
  await shot("paused-continuing");
  await f.set({ answers: { "job.resume": { ok: true } } });
  await f.jobs(running({ step: "working" }));
  await expect(detail.getByText("AI is working").first()).toBeVisible();
  expect(await f.calls("job.resume")).toEqual([{ id: "j1" }, { id: "j1" }]);
  await expect(detail.getByRole("button", { name: "Stop…" })).toBeEnabled();

  // It ends again while a chat is in front: news again, though it was looked at before.
  await win.getByRole("tab").first().click();
  await expect(page).toBeHidden();
  await f.jobs(paused({ reason: "auth", result: undefined }));
  await win.getByRole("button", { name: "Away jobs: 1 finished since you last looked" }).click();
  await expect(detail.getByText("Claude is not signed in inside the sandbox any more. Sign in there, then continue.")).toBeVisible();
  await shot("paused-auth");
  await f.jobs(paused({ reason: "network" }));
  await expect(detail.getByText("There was still no connection to Claude after the 8 hours this job may wait.")).toBeVisible();
  await shot("paused-network");
  await f.jobs(paused({ reason: "overloaded" }));
  await expect(detail.getByText("Claude was still overloaded or not answering after the 8 hours this job may wait.")).toBeVisible();
  await f.jobs(paused({ reason: "core_stopped" }));
  await expect(detail.getByText("5ilence or the PC was restarted while this job ran, and now it waits for you.")).toBeVisible();
  await f.jobs(paused({ reason: "wall", detail: "drive E:\\ cannot be closed: unplug it" }));
  await expect(detail.getByText("5ilence tried to go on with this job, and that failed.")).toBeVisible();
  await expect(detail.getByText("unplug it")).toBeVisible();
  await shot("paused-wall");

  // End: what it did stays, with a date.
  await f.set({ answers: { "job.stop": "wait" } });
  await detail.getByRole("button", { name: "End…" }).click();
  await shot("end-question-paused");
  await win.getByRole("alertdialog").getByRole("button", { name: "End job" }).click();
  await expect(detail.getByRole("button", { name: "Ending…" })).toBeDisabled();
  await expect(go).toBeDisabled();
  const over = job("j1", { state: "stopped", reason: "user", result: { ...RESULT, finished: false }, expires_at: "2027-01-06T12:00:00.000Z" });
  await f.set({ answers: { "job.stop": { stopping: true } } });
  await f.jobs(over);
  await expect(detail.getByText("You stopped this job.")).toBeVisible();
  await expect(detail.getByText("removed on Wed 6 Jan")).toBeVisible();
  await expect(detail.getByRole("button", { name: "Continue" })).toHaveCount(0);
  expect(await f.calls("job.stop")).toEqual([{ id: "j1" }]);
  await shot("paused-ended");

  // Narrow and light, where the buttons need the most room.
  await f.jobs(paused());
  await win.evaluate(() => (document.documentElement.dataset.theme = "light"));
  await win.keyboard.press("Control+B");
  await expect(explorer(win)).toBeVisible();
  await expect(detail.getByText("Nothing is lost: its files")).toBeVisible();
  expect(await page.evaluate((el) => el.scrollWidth <= el.clientWidth), "nothing sticks out").toBe(true);
  await shot("paused-narrow-light");
  await f.jobs(running({ wait: { since: at(0, 1), until: at(23, 10), retry_at: at(23, 11) } }));
  await page.getByRole("button", { name: "All jobs" }).click();
  await shot("waiting-narrow-list");
});

test("light, narrow, and without the core", async ({ studio }, info) => {
  const { win } = studio;
  const shot = camera(win, info);
  const f = await fake(studio, { diff: { "j1:0": { diff: PATCH } } });
  await f.jobs({ ...job("j1", { checks: PASSED, result: RESULT }), watch: [{ path: "package.json", why: "packages" }] }, job("j2", { state: "running", step: "working", ended_at: undefined, title: "Upgrade the router", created_at: new Date().toISOString() }));
  await f.open();
  const { page } = f;
  await win.evaluate(() => (document.documentElement.dataset.theme = "light"));
  await expect(page.getByRole("heading", { name: "Upgrade the router" })).toBeVisible();
  await shot("light-running");
  await page.getByRole("button", { name: /^Add CSV export/ }).click();
  await expect(page.getByText("Done. The checks passed.")).toBeVisible();
  await shot("light-done");
  await page.getByRole("button", { name: "New job" }).click();
  await expect(page.getByText("Ready. The job starts from the last commit.")).toBeVisible();
  await shot("light-form");
  await win.evaluate(() => (document.documentElement.dataset.theme = "dark"));

  // With the Explorer there is less room: the list or one job.
  await win.keyboard.press("Control+B");
  await expect(explorer(win)).toBeVisible();
  const back = page.getByRole("button", { name: "All jobs" });
  await expect(back).toBeVisible();
  await shot("narrow-form");
  await back.click();
  await expect(page.getByLabel("What should be done?")).toBeHidden();
  await shot("narrow-list");
  await page.getByRole("button", { name: /^Add CSV export/ }).click();
  await expect(page.getByText("Done. The checks passed.")).toBeVisible();
  expect(await page.evaluate((el) => el.scrollWidth <= el.clientWidth), "nothing sticks out").toBe(true);
  await shot("narrow-done");
  await back.click();
  await page.getByRole("button", { name: /^Upgrade the router/ }).click();
  await expect(page.getByText("AI is working").last()).toBeVisible();
  await shot("narrow-running");

  await f.send({ core_state: { running: false, restarting: false, code: 1 } });
  await expect(page.getByText("Away jobs need the core, which is not running (see Output).")).toBeVisible();
  await expect(win.getByRole("button", { name: /^Away jobs/ })).toHaveCount(0);
  await shot("no-core");
  await f.set({ answers: { "job.list": "the list is broken" } });
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page).toBeHidden();
});

test("the real core of a test Studio: no folder yet, then jobs are off", async ({ studio }, info) => {
  const { win, env } = studio;
  // Nothing is faked here: the calls go through main to the core, which refuses jobs outside the user's own Studio.
  await win.getByRole("button", { name: "Away jobs" }).click();
  await expect(win.getByRole("region", { name: "Away jobs" }).getByText("Away jobs are off in this core. The sandbox is installed once per PC")).toBeVisible();
  await expect(win.getByRole("button", { name: "Start job" })).toBeDisabled();

  const other = await electron.launch({ args: [studioDir, `--user-data-dir=${info.outputPath("profile")}`], env: { ...env, SILENCE_CORE_DATA: info.outputPath("data") } });
  try {
    const w = await other.firstWindow();
    await w.getByRole("button", { name: "Away jobs" }).click();
    await expect(w.getByText("Open the folder of a project to give a job.")).toBeVisible();
    await camera(w, info)("no-folder");
  } finally {
    await other.close();
  }
});
