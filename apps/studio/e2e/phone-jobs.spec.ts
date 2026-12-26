// Away jobs and notices in the phone app (T-280.10), in a window of a phone's size. The page, the pairing and the socket
// are the real core's. A fake-AI core has no sandbox, so it can show a job that is over but not a running one, a diff or a
// stop: those answers come from a table here. What the real core answers is tested in `packages/core/src/jobs/rpc.test.ts`.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Studio } from "./fixtures";
import type { PhoneJobCheckResult, PhoneJobGetResult, PhoneJobStartParams, PhoneProjectsResult, PhonePushPlan } from "../../../packages/protocol/src/index";
import { TEXT } from "../src/remote/text";
import { camera, CUT, english, newJob, faintTexts, looks, openPhone, refused, rpc, withPhoneStudio, type Json, type PhoneOptions } from "./phoneApp";

const PORT = 47696;
const withStudio = (run: (studio: Studio) => Promise<void>) => withPhoneStudio(PORT, run);
const phone = (studio: Studio, o?: PhoneOptions) => openPhone(studio, PORT, o);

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
    await expect(row).toContainText(/Background · Done · /);
    await camera(page, info)("home");
    await row.click();
    await expect(page.getByText("Done. The checks passed.")).toBeVisible();
    await page.getByText("The job", { exact: true }).click();
    await expect(page.getByText('Sign in with "password": [REDACTED]')).toBeVisible();
    for (const no of [secret, "me@example.com", "C:\\Users"]) await expect(page.locator("body")).not.toContainText(no);
    // Its sandbox is off here, so the real core refuses the changes: the page says so.
    await page.getByText("Edited 1 file").click();
    await page.getByRole("button", { name: /export\.ts/ }).click();
    await expect(page.getByText(/The changes could not be read: The sandbox is not installed/)).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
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
        "job.get": () => ({ job: now, events: EVENTS, watch, allowed: true }),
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

    await expect(page.getByRole("button", { name: /export\.ts/ })).toBeHidden();
    await page.getByText(/^Edited 3 files/).click();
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
    expect(await page.evaluate(() => Array.from(document.querySelectorAll(".page *")).filter((e) => e.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);

    now = job({ state: "needs_you", reason: "question", detail: "Which separator should the file use?\nA comma or a semicolon?", checks: undefined });
    watch = [{ path: "scripts/seed.ps1", why: "runs" }];
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: /Add CSV export/ }).click();
    await expect(page.getByText("Which separator should the file use?")).toBeVisible();
    await expect(page.getByText(/choose Use as new job/)).toBeVisible();
    await expect(page.getByRole("region", { name: "Read these files first" })).toContainText("scripts/seed.ps1");
    await shot("needs-you");

    // It waits for Claude's limit (T-280.4).
    watch = [];
    await page.getByRole("button", { name: "Back", exact: true }).click();
    now = job({ state: "running", step: "working", ended_at: undefined, checks: undefined, result: undefined });
    await page.getByRole("button", { name: /Add CSV export/ }).click();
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
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: /Add CSV export/ }).click();
    await expect(page.getByText("Its files are still in the sandbox.")).toBeVisible();
    await shot("failed");
    // No highlighter comes to the phone.
    expect(await page.evaluate(() => performance.getEntriesByType("resource").filter((r) => /shiki/i.test(r.name)).length)).toBe(0);
  });
});

test("a paused job: answer, go on, end, and what is in the way (T-280.7)", async ({}, info) => {
  await withStudio(async (studio) => {
    const paused = (over: Json = {}) => job({ state: "needs_you", reason: "question", detail: "Which separator?\nA comma or a semicolon?", paused: true, in_sandbox: true, checks: undefined, ...over });
    const get = (over: Json): Json => ({ events: EVENTS, watch: [], allowed: true, left_ms: 3 * 3_600_000, ...over });
    let now = get({ job: paused() });
    let resume: unknown = { ok: true };
    const { page, calls } = await phone(studio, {
      answers: { "job.list": () => ({ jobs: [line(now.job as Json)] }), "job.get": () => now satisfies Json as unknown as PhoneJobGetResult, "job.resume": () => resume, "job.stop": () => ((now = get({ job: paused(), rescuing: true })), { stopping: true }) },
    });
    const shot = camera(page, info);
    const open = () => page.getByRole("button", { name: /Add CSV export/ }).click();
    const back = () => page.getByRole("button", { name: "Back", exact: true }).click();
    const answer = page.getByLabel("Your answer");
    const send = page.getByRole("button", { name: "Answer and continue" });
    await open();
    await expect(page.getByText("A comma or a semicolon?")).toBeVisible();
    await expect(send).toBeDisabled();
    await answer.fill("A semicolon");
    await shot("question");
    // The text is there again after the app was closed, and only under this question.
    await page.reload();
    await open();
    await expect(answer).toHaveValue("A semicolon");
    resume = refused("answer_secret");
    await send.click();
    await expect(page.getByRole("alert")).toContainText("looks like a password or key");
    await expect(answer).toHaveValue("A semicolon");
    await shot("answer-refused");
    resume = CUT;
    await send.click();
    await expect(page.getByRole("alert")).toContainText("this may not have arrived");
    await expect(page.getByLabel("Connection: open")).toBeVisible({ timeout: 15_000 });
    await expect(answer).toHaveValue("A semicolon");
    now = get({ job: paused({ ended_at: minutes(90), detail: "And the encoding?" }), left_ms: 12 * 60_000 });
    await expect(page.getByText("And the encoding?")).toBeVisible({ timeout: 15_000 });
    await expect(answer).toHaveValue("");
    await expect(page.getByText("This job has only 12m of work time left.")).toBeVisible();
    await answer.fill("UTF-8");
    resume = { ok: true };
    await send.click();
    await expect.poll(() => calls.filter((c) => c.method === "job.resume").at(-1)?.params).toEqual({ id: "20261223-0800-aaaa", asked: minutes(90), answer: "UTF-8" });

    // Its project is not allowed: looking and ending stay.
    now = get({ job: paused(), allowed: false });
    await back();
    await open();
    await expect(page.getByText(/may not be used from the phone\. To answer here, allow it in Studio/)).toBeVisible();
    await expect(answer).toHaveCount(0);
    await shot("question-not-allowed");

    now = get({ job: paused({ reason: "auth", detail: undefined }) });
    await back();
    await open();
    await expect(page.getByText("Claude is not signed in inside the sandbox any more.")).toBeVisible();
    await expect(page.getByText("Signing in works on the computer only.")).toBeVisible();
    await expect(page.getByText(/This job is over|still in the sandbox\. 5ilence/)).toHaveCount(0);
    await shot("paused");
    resume = refused("busy");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("alert")).toContainText("Another away job runs");
    await page.getByRole("button", { name: "End…" }).click();
    await shot("end-question");
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      expect(await faintTexts(page)).toEqual([]);
    }
    await page.getByRole("button", { name: "End job" }).click();
    await expect(page.getByRole("button", { name: "Ending…" })).toBeDisabled();
    now = get({ job: job({ state: "stopped", reason: "user", checks: undefined }) });
    await expect(page.getByText("You stopped this job.")).toBeVisible({ timeout: 15_000 });
    await shot("ended");
  });
});

for (const lang of ["en", "vi"] as const)
  test(`the home screen: a job that asks has a ?, one that waits for another reason a !, in ${lang} (T-355)`, async ({}, info) => {
    await withStudio(async (studio) => {
      const paused = (id: string, reason: string, title: string) => line(job({ id, title, state: "needs_you", reason, paused: true, checks: undefined }));
      const jobs = [paused("j1", "question", "Add CSV export"), paused("j2", "auth", "Upgrade the libraries")];
      const { page } = await phone(studio, { lang, answers: { "job.list": { jobs } } });
      const look = looks(page, camera(page, info));
      const say = (key: "home.needs" | "home.job" | "home.jobAsks") => TEXT[key][lang === "vi" ? 1 : 0];
      const need = page.getByRole("region", { name: say("home.needs") });
      const mark = need.locator(".card > svg");
      await expect(need.getByRole("heading", { name: say("home.jobAsks") })).toBeVisible();
      await expect(need).toContainText("Add CSV export");
      await expect(mark).toHaveClass(/lucide-message-circle-question/);
      await look(`home-job-asks-${lang}`);
      await need.locator(".title button").click();
      await expect(need.getByRole("heading", { name: say("home.job") })).toBeVisible();
      await expect(need).toContainText("Upgrade the libraries");
      await expect(mark).toHaveClass(/lucide-circle-alert/);
      if (lang === "vi") expect(await english(page)).toEqual([]);
      await look(`home-job-waits-${lang}`);
    });
  });

test("give a job: the project, where it starts, a refusal, a cut connection, a draft that stays (T-280.7)", async ({}, info) => {
  await withStudio(async (studio) => {
    let projects: PhoneProjectsResult = { projects: [] };
    const free: PhoneJobCheckResult = { ready: true, problems: [], uncommitted: 0, checks: "repo", start: { branch: "main", title: "Fix the login redirect", on_github: true } };
    let check: PhoneJobCheckResult = free;
    let start: unknown = refused("sandbox_broken");
    const now = job({ state: "running", step: "preparing", ended_at: undefined, created_at: new Date().toISOString(), checks: undefined, result: undefined });
    const { page, calls } = await phone(studio, {
      answers: { "job.list": { jobs: [] }, "job.projects": () => projects, "job.check": () => check, "job.start": () => start, "job.get": { job: now, events: [], watch: [], allowed: true } },
    });
    const shot = camera(page, info);
    const wide = () => page.evaluate(() => Array.from(document.querySelectorAll(".page *")).filter((e) => e.getBoundingClientRect().right > innerWidth + 1).length);
    const orders = () => calls.filter((c) => c.method === "job.start").map((c) => c.params as unknown as PhoneJobStartParams);
    await shot("home-without-jobs");
    await page.getByPlaceholder("Start a chat…").click();
    await expect(page.getByText("No project is allowed yet")).toBeVisible();
    await shot("no-project");
    // Allowed in Studio meanwhile: the page notices.
    projects = { projects: [{ id: "p1", name: "shop", model: "opus", effort: "high", codex: { model: "gpt-x" }, agy: { model: "gemini-x", effort: "low" } }, { id: "p2", name: "a-project-with-quite-a-long-name-in-a-folder" }] };
    await expect(page.getByRole("combobox", { name: /^Project/ })).toBeVisible({ timeout: 15_000 });
    await newJob(page);
    await expect(page.getByText("Starts from main: Fix the login redirect")).toBeVisible();
    await expect(page.getByText("Claude · Opus · High")).toBeVisible();
    const goal = page.getByLabel("What should be done?");
    const go = page.getByRole("button", { name: "Start job" });
    await expect(go).toBeDisabled();
    await goal.fill("Add a CSV export to the order list.");
    await page.getByRole("textbox", { name: "Criterion 1" }).fill("pnpm test passes");
    await page.getByRole("textbox", { name: "Criterion 1" }).press("Enter");
    await page.getByRole("textbox", { name: "Criterion 2" }).fill("The export button downloads a file");
    await shot("form");
    // The other AI has a last model of its own, and a check of its own.
    check = { ...free, ready: false, problems: ["ai_signed_out"] };
    await page.getByRole("combobox", { name: /^AI/ }).selectOption("Codex");
    await expect(page.getByText("Codex · gpt-x")).toBeVisible();
    await expect(page.getByText("As the last job with Codex in this project. Off: Codex's default model.")).toBeVisible();
    await expect(page.getByText(/Codex is not signed in inside the sandbox/)).toBeVisible();
    await expect(go).toBeDisabled();
    await shot("form-codex");
    expect(await wide()).toBe(0);
    await page.getByRole("combobox", { name: /^AI/ }).selectOption("Antigravity");
    await expect(page.getByText(/Antigravity · .*Low/)).toBeVisible();
    await expect(page.getByText(/^Antigravity is not signed in inside the sandbox/)).toBeVisible();
    expect(calls.filter((c) => c.method === "job.check").at(-1)!.params).toMatchObject({ project: "p1", cli: "agy" });
    await shot("form-agy");
    expect(await wide()).toBe(0);
    await page.getByRole("combobox", { name: /^AI/ }).selectOption("Codex");
    check = free;
    await page.getByRole("button", { name: "Check again" }).click();
    await expect(go).toBeEnabled();
    expect(calls.filter((c) => c.method === "job.check").at(-1)!.params).toMatchObject({ project: "p1", cli: "codex" });
    expect(await wide()).toBe(0);
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      expect(await faintTexts(page)).toEqual([]);
    }

    // The core says no: the reason, and the next try is a new order.
    await go.click();
    await expect(page.getByRole("alert")).toContainText("The sandbox on the computer does not work right now.");
    await shot("refused");
    // The connection is cut: the same order goes out again by itself.
    start = CUT;
    await go.click();
    await expect.poll(() => orders().length, { timeout: 20_000 }).toBeGreaterThan(2);
    const [first, second, third] = orders();
    expect(second!.request_id).not.toBe(first!.request_id);
    expect(third).toEqual(second);
    expect(second!.cli).toBe("codex");
    expect(second).toMatchObject({ project: "p1", goal: "Add a CSV export to the order list.", criteria: ["pnpm test passes", "The export button downloads a file"] });
    // iPhone closes the app in the middle: the text is there, nothing is sent by itself.
    const before = orders().at(-1)!;
    await page.reload();
    await newJob(page);
    await expect(page.getByText(/This may not have been sent/)).toBeVisible();
    await expect(goal).toHaveValue("Add a CSV export to the order list.");
    const sent = orders().length;
    await expect(page.getByLabel("Connection: open")).toBeVisible();
    await shot("may-not-have-been-sent");
    expect(orders().length).toBe(sent);
    start = { id: "20261223-0800-aaaa" };
    await page.getByRole("button", { name: "Send again" }).click();
    await expect(page.getByText("Getting ready").first()).toBeVisible();
    expect(orders().at(-1)).toEqual(before);
    await page.getByRole("button", { name: "Back", exact: true }).click();

    // What is in the way, and what stays behind.
    check = { ready: false, problems: ["busy"], uncommitted: 0, checks: "repo", job: "20261223-0800-aaaa" };
    await newJob(page);
    await expect(goal, "sent, so gone").toHaveValue("");
    await expect(page.getByText(/Another away job runs or waits for you/)).toBeVisible();
    await shot("busy");
    await page.getByRole("button", { name: "Show that job" }).click();
    await expect(page.getByText("Add CSV export")).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    check = { ready: true, problems: [], uncommitted: 3, checks: "none", start: { title: "Try another layout", on_github: false } };
    await newJob(page);
    await page.getByRole("combobox", { name: /^Project/ }).selectOption({ index: 1 });
    await expect(page.getByText(/can then only be opened in Studio/)).toBeVisible();
    await expect(page.getByText(/Starts from a commit on no branch/)).toBeVisible();
    await expect(page.getByText("Claude · default model")).toBeVisible();
    await shot("warnings");
    expect(await wide()).toBe(0);
  });
});

test("a result to GitHub: what goes there, the PIN, what is refused, and what became of it (T-280.14)", async ({}, info) => {
  await withStudio(async (studio) => {
    const REPO = { repo: "acme/shop", branch: "job/20261223-0800-aaaa", base: "main" };
    const pr = { url: "https://github.com/acme/shop/pull/7", number: 7 };
    const plain: PhonePushPlan = { ready: true, ...REPO, public: false, unpushed: [], more: 0, runs: [], secrets: [], pin: "set", token: "ab".repeat(32), title: "Add CSV export", body: "Add a CSV export to the order list.\n\n**Done when** (what the AI says)\n\n- [x] token: undefined is handled" };
    const stopped = (problem: PhonePushPlan["problem"], over: Partial<PhonePushPlan> = {}): PhonePushPlan => ({ ...plain, ready: false, problem, token: undefined, title: undefined, body: undefined, ...over });
    const at = (result: Json = {}, over: Json = {}): Json => ({ job: job({ result: { ...(job().result as Json), ...result } }), events: EVENTS, watch: [], allowed: true, ...over });
    let now = at();
    let plan: unknown = plain;
    let push: unknown = refused("pin_wrong", { left: 2 });
    const { page, calls } = await phone(studio, {
      answers: { "job.list": () => ({ jobs: [line(now.job as Json)] }), "job.get": () => now, "job.push_check": () => plan, "job.push": () => push },
    });
    const shot = camera(page, info);
    const both = async (name: string) => {
      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ colorScheme });
        expect(await faintTexts(page), name).toEqual([]);
        await shot(`${name}-${colorScheme}`);
      }
      expect(await page.evaluate(() => Array.from(document.querySelectorAll(".page *")).filter((e) => e.getBoundingClientRect().right > innerWidth + 1).length), name).toBe(0);
    };
    const card = page.getByRole("region", { name: "GitHub" });
    const button = (name: string) => card.getByRole("button", { name, exact: true });
    const pin = card.getByLabel("PIN from Studio");
    const count = (method: string) => calls.filter((c) => c.method === method).length;
    const visit = async (get: Json) => {
      now = get;
      if (await page.getByRole("button", { name: "Back", exact: true }).isVisible()) await page.getByRole("button", { name: "Back", exact: true }).click();
      await page.getByRole("button", { name: /Add CSV export/ }).click();
      await expect(card).toBeVisible();
    };
    await visit(at());
    await both("push-start");
    expect(count("job.push_check"), "not asked before the tap").toBe(0);
    await button("Open draft PR…").click();
    await expect(card).toContainText("acme/shop");
    await expect(card).not.toContainText("Public");
    await expect(card.getByText(/GitHub gets the real content/)).toBeVisible();
    await card.getByText("Text of the pull request").click();
    await expect(card.getByText("token: undefined is handled"), "word for word").toBeVisible();
    await expect(button("Push and open draft PR")).toBeDisabled();
    expect(await pin.evaluate((e: HTMLInputElement) => [e.type, e.inputMode, e.autocomplete, getComputedStyle(e).getPropertyValue("-webkit-text-security")])).toEqual(["text", "none", "off", "disc"]);
    // The keys of the page: the phone's own keyboard stays away.
    for (const k of ["3", "0", "9"]) await card.getByRole("button", { name: k, exact: true }).click();
    await card.getByRole("button", { name: "Delete a digit" }).click();
    await expect(pin).toHaveValue("30");
    await pin.fill("");
    await pin.pressSequentially("31a41-59");
    await expect(pin).toHaveValue("314159");
    await both("push-plan");

    // The PIN: wrong, wrong for the last time but one, locked, none.
    await button("Push and open draft PR").click();
    await expect(card.getByRole("alert")).toHaveText("Wrong PIN. 2 tries left, then it is locked.");
    expect(calls.filter((c) => c.method === "job.push").at(-1)!.params).toEqual({ id: "20261223-0800-aaaa", token: plain.token, pin: "314159" });
    await expect(pin, "typed anew").toHaveValue("");
    await both("push-pin-wrong");
    push = refused("pin_wrong", { left: 1 });
    await pin.fill("314159");
    await pin.press("Enter");
    await expect(card.getByRole("alert")).toHaveText("Wrong PIN. 1 try left, then it is locked.");
    push = refused("pin_locked");
    await pin.fill("314159");
    await button("Push and open draft PR").click();
    await expect(card.getByRole("alert")).toContainText("locked after 5 wrong tries. Set a new one in Studio");
    await expect(pin).toHaveCount(0);
    await both("push-pin-locked");
    plan = { ...plain, pin: "none" };
    await button("Check again").click();
    await expect(card.getByRole("alert")).toContainText("There is no PIN yet");
    await expect(pin).toHaveCount(0);
    await both("push-pin-none");
    await button("Close").click();
    await expect(button("Open draft PR…")).toBeVisible();

    // Left while GitHub is asked: the late answer does not open it again.
    let late!: (p: PhonePushPlan) => void;
    plan = new Promise<PhonePushPlan>((r) => (late = r));
    await button("Open draft PR…").click();
    await expect(card.getByRole("status")).toContainText("This sends nothing");
    await shot("push-looking");
    await button("Cancel").click();
    late(plain);
    await page.waitForTimeout(300);
    await expect(card.getByText("acme/shop")).toHaveCount(0);
    await expect(button("Open draft PR…")).toBeVisible();

    // A public repository, a result that is not finished, commits the pull request shows as well.
    plan = { ...plain, public: true, more: 3 };
    await visit(at({ finished: false }));
    await button("Open draft PR…").click();
    await expect(card.getByText("Public: everyone can read it")).toBeVisible();
    await expect(card.getByText("token: undefined is handled"), "open by itself").toBeVisible();
    await expect(card.getByText(/also shows 3 commit/)).toBeVisible();
    await expect(card.getByText("This result is unfinished.")).toBeVisible();
    await both("push-plan-public");
    await button("Cancel").click();

    // What only Studio may push, and what is in the way.
    const sha = "0123456789abcdef".repeat(3).slice(0, 40);
    const mine = Array.from({ length: 10 }, (_, i) => ({ commit: sha, title: `Mine ${i}`, date: AT }));
    for (const [name, p, text] of [
      ["unpushed", stopped("phone_unpushed", { unpushed: mine }), /0123456 Mine 0.*Mine 7.*2 more/s],
      ["runs", stopped("phone_runs", { runs: [".github/workflows/ci.yml", "scripts/a-script-with-quite-a-long-name-in-a-folder.ps1"] }), /run by themselves.*ci\.yml/s],
      ["files", stopped("phone_files"), /more than 300 files/],
      ["secrets", stopped("secrets", { secrets: [{ file: "src/a.ts", line: 3, commit: sha, kind: "API key" }, { commit: sha, kind: "password or key" }, { kind: "password or key" }] }), /src\/a\.ts:3 · API key.*text of commit 0123456.*text of the pull request/s],
      ["refused", stopped("github_failed"), /Check it in Studio to see why/],
      ["offline", stopped("offline", { repo: undefined, branch: undefined, base: undefined, public: undefined }), /could not reach GitHub/],
    ] as const) {
      plan = p;
      await visit(at());
      await button("Open draft PR…").click();
      await expect(card, name).toContainText(text);
      await expect(pin).toHaveCount(0);
      await expect(button("Push and open draft PR")).toHaveCount(0);
      await both(`push-${name}`);
    }
    plan = plain;
    await button("Check again").click();
    await expect(pin).toBeVisible();

    // Another plan by now: why, and the new one.
    push = refused("changed");
    const looked = count("job.push_check");
    await pin.fill("314159");
    await button("Push and open draft PR").click();
    await expect(card.getByRole("alert")).toContainText("Something changed since you looked at it");
    await expect(pin).toHaveValue("");
    expect(count("job.push_check")).toBe(looked + 1);

    // The connection is cut in the middle: the job says what became of it.

    now = at({}, { pushing: true });
    const cut = () => ((push = CUT), pin.fill("314159").then(() => button("Push and open draft PR").click()));
    await cut();
    await expect(card.getByText("Pushing…")).toBeVisible({ timeout: 15_000 });
    await both("push-doing");
    now = at({ push: { ...REPO, pushed: true, pr } });
    await expect(card.getByRole("link", { name: "Pull request #7" })).toHaveAttribute("href", pr.url, { timeout: 15_000 });
    await expect(card.getByRole("button")).toHaveCount(0);
    await both("push-done");

    // It never arrived.
    await visit(at());
    await button("Open draft PR…").click();
    await cut();
    await expect(card.getByText(/so far it knows of no new push/)).toBeVisible({ timeout: 15_000 });
    await shot("push-lost");
    // It came late after all: the page still asks.
    now = at({}, { pushing: true });
    await expect(card.getByText("Pushing…")).toBeVisible({ timeout: 15_000 });
    now = at({ push_error: "offline" });
    await expect(card).toContainText("The last try did not work. The computer could not reach GitHub.", { timeout: 15_000 });
    // The same failure once more: a new one, not "no new push".
    await button("Open draft PR…").click();
    await expect(pin).toBeVisible();
    now = at({ push_error: "offline" }, { events: [...EVENTS, { ts: minutes(80), kind: "problem", text: "not pushed: GitHub could not be reached" }] });
    await cut();
    await expect(card).toContainText("The last try did not work. The computer could not reach GitHub.", { timeout: 15_000 });
    await expect(card).not.toContainText("no new push");
    // Seen on its way (the app came back to the front), then the core is gone: not "no new push".
    await visit(at());
    await button("Open draft PR…").click();
    let end!: (x: unknown) => void;
    push = new Promise((r) => (end = r));
    await pin.fill("314159");
    now = at({ push: REPO }, { pushing: true });
    await button("Push and open draft PR").click();
    await expect(card.getByText("Pushing…")).toBeVisible();
    const seen = count("job.get");
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect.poll(() => count("job.get")).toBeGreaterThan(seen);
    now = at({ push: REPO });
    end(CUT);
    await expect(card).toContainText("The last push did not come to an end", { timeout: 15_000 });
    // Studio opened it while this page was open.
    await visit(at());
    now = at({ push: { ...REPO, pushed: true, pr } });
    await button("Open draft PR…").click();
    await expect(card.getByRole("link", { name: "Pull request #7" })).toBeVisible();
    await expect(pin).toHaveCount(0);
    // It works at once.
    await visit(at());
    await button("Open draft PR…").click();
    push = { ...REPO, pushed: true, pr };
    await pin.fill("314159");
    now = at({ push: { ...REPO, pushed: true, pr } });
    await button("Push and open draft PR").click();
    await expect(card.getByRole("link", { name: "Pull request #7" })).toBeVisible();

    // Found like this: half of it is there, it failed, nobody knows.
    await visit(at({ push: { ...REPO, pushed: true }, push_error: "github_failed" }));
    await expect(card).toContainText("its pull request is not open yet. GitHub refused.");
    await expect(card.getByRole("link")).toHaveAttribute("href", "https://github.com/acme/shop/compare/job/20261223-0800-aaaa?expand=1");
    await both("push-half");
    plan = { ...plain, pushed: true };
    await button("Open draft PR…").click();
    await expect(button("Open draft PR")).toBeVisible();
    await visit(at({ push: REPO, push_error: "push_failed" }));
    await expect(card).toContainText("The last try did not work. The branch could not be pushed.");
    await both("push-failed");
    await visit(at({ push: REPO }));
    await expect(card).toContainText("The last push did not come to an end");
    await both("push-unknown");
    await button("Look again").click();
    await expect(card.getByText(/Only the pull request is missing/)).toBeVisible();

    await visit(at({}, { allowed: false }));
    await expect(card.getByText(/To push from here, allow it in Studio/)).toBeVisible();
    await expect(card.getByRole("button")).toHaveCount(0);
    await both("push-not-allowed");
    // Not over: nothing to push.
    now = at({}, {});
    (now.job as Json).in_sandbox = true;
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: /Add CSV export/ }).click();
    await expect(page.getByText("Its files are still in the sandbox.")).toBeVisible();
    await expect(card).toHaveCount(0);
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
    const back = () => page.getByRole("button", { name: "Back", exact: true }).click();
    // The home screen says that no notice comes, and leads to the settings.
    await page.getByRole("button", { name: "Get a notice when something waits for you" }).click();
    await expect(card).toContainText("Get a notice when a chat waits for you for a minute, and when a job is done, needs you or failed.");
    await shot("notices-off");
    await card.getByRole("button", { name: "Turn on" }).click();
    await expect(card).toContainText("On for this phone.");
    expect(calls.find((c) => c.method === "push.subscribe")!.params).toMatchObject({ subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/e2e" } });
    await card.getByRole("button", { name: "Send a test" }).click();
    await expect(card.getByRole("status")).toContainText("Sent.");
    await shot("notices-on");
    // It was turned on in this visit: the card stays where it was tapped.
    await expect(card.locator("details")).toHaveCount(0);
    answers["push.test"] = { ok: false, error: 'the push service answered 403: {"reason":"BadJwtToken"}' };
    await card.getByRole("button", { name: "Send a test" }).click();
    await expect(card.getByRole("alert")).toContainText("BadJwtToken");
    const revisit = async () => {
      await back();
      await page.getByRole("button", { name: "Settings" }).click();
    };
    // An error keeps the whole card on the next visit too.
    await revisit();
    await expect(card.getByRole("alert")).toContainText("BadJwtToken");
    answers["push.test"] = { ok: true };
    await card.getByRole("button", { name: "Send a test" }).click();
    await expect(card.getByRole("alert")).toHaveCount(0);
    // Then it is one line, with everything still in it.
    await revisit();
    await expect(card.locator("summary")).toHaveText("NoticesOn");
    await expect(card.getByText(/No notice can come while the computer is off or 5ilence is closed/)).toBeHidden();
    await shot("notices-line");
    await back();
    await expect(page.getByRole("button", { name: /Still running/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Get a notice/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Settings" }).click();
    await card.locator("summary").click();
    await expect(card.getByText(/No notice can come while the computer is off or 5ilence is closed/)).toBeVisible();
    await expect(card.getByRole("button", { name: "Send a test" })).toBeVisible();
    await shot("notices-line-open");
    await card.getByRole("button", { name: "Turn off" }).click();
    await expect(card.getByRole("button", { name: "Turn on" })).toBeVisible();
    await expect(card.locator("summary")).toContainText("Off");

    // The app is open and a notice is tapped (`public/sw.js` sends this).
    await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { open: "jobs" } })));
    await expect(page.getByRole("heading", { name: "Ended last" })).toBeVisible();

    const visit = async (query: string, text: string, name: string) => {
      await page.goto(`http://127.0.0.1:${PORT}/?${query}`);
      await page.getByRole("button", { name: "Settings" }).click();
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
