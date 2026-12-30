// A real away job given from the phone app (T-280.15): the page of the phone in a window of a phone's size, the real core,
// the installed sandbox, the real AI (a little of the subscription, ~3 minutes): Claude (Haiku), or with SILENCE_LIVE_CLI=codex
// Codex (its default model, low effort). What it does not cover: a real phone, and Tailscale. Run by hand after changing the phone's jobs or the core's `jobs/`:
//   pnpm --filter @silence/studio exec playwright test --project=live e2e/live/phone-job.spec.ts   (after a build)
// The sandbox is one per PC and a job empties it. So this does not start while the user's own Studio needs it.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { launchStudio, type Studio } from "../fixtures";
import { camera, newJob, openPhone, rpc } from "../phoneApp";
import { usersJobs } from "./usersJobs";

const PORT = 47698;
type Job = { id: string; state: string; step: string; result?: { finished: boolean } };
const codex = process.env.SILENCE_LIVE_CLI === "codex";

let studio: Studio | undefined;
/** The jobs this test started: the clean-up touches no other. */
const started: string[] = [];
test.afterEach(async () => {
  // Also after a failure: nothing of a test stays in the user's sandbox, and its Studio ends.
  try {
    if (studio && started.length) {
      const { win } = studio;
      const ours = async () => (await rpc<{ jobs: Job[] }>(win, "job.list")).jobs.filter((j) => started.includes(j.id));
      for (const j of (await ours()).filter((x) => x.state === "running")) await rpc(win, "job.stop", { id: j.id });
      await expect.poll(async () => (await ours()).some((j) => j.state === "running"), { timeout: 60_000 }).toBe(false);
      for (const j of await ours()) await rpc(win, "job.discard", { id: j.id });
    }
  } finally {
    const s = studio;
    studio = undefined;
    started.length = 0;
    await s?.dispose();
  }
});

test("a real job from the phone, and the project stays as it was", async ({}, info) => {
  test.setTimeout(12 * 60_000);
  expect(usersJobs(), "jobs of the real Studio that need the sandbox: finish or discard them first").toEqual([]);
  studio = await launchStudio({ fakeAi: false, env: { SILENCE_REMOTE_PORT: String(PORT) } });
  const { win, repo } = studio;
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", ...args], { cwd: repo, encoding: "utf8" }).trim();
  mkdirSync(path.join(repo, ".silence"));
  writeFileSync(path.join(repo, ".silence", "verify.yaml"), 'rules:\n  - when: ["**"]\n    run: "node --test"\n');
  writeFileSync(path.join(repo, "sum.mjs"), "export const sum = (a, b) => a - b;\n");
  git("add", ".silence/verify.yaml", "sum.mjs");
  git("commit", "-q", "-m", "sum");
  // What the user can lose or be surprised by: files, HEAD and every ref but the core's own.
  const refs = () => git("for-each-ref").split("\n").filter((l) => !l.includes("\trefs/silence/")).join("\n");
  const now = () => ({ status: git("status", "--porcelain"), head: git("rev-parse", "HEAD"), refs: refs() });
  const before = now();
  const jobs = async () => (await rpc<{ jobs: Job[] }>(win, "job.list")).jobs;

  // The phone takes the model of the last job with this AI in the project: a cheap one, stopped at once.
  const first = await rpc<{ id: string }>(win, "job.start", { workspace: repo, ...(codex ? { cli: "codex", effort: "low" } : { cli: "claude", model: "haiku" }), goal: "Do nothing.", criteria: ["nothing"] });
  started.push(first.id);
  await rpc(win, "job.stop", { id: first.id });
  await expect.poll(async () => (await jobs())[0]?.state, { timeout: 120_000 }).toBe("stopped");
  await rpc(win, "phone.set", { allow: repo });

  const { page, calls } = await openPhone(studio, PORT);
  const shot = camera(page, info);
  await newJob(page);
  if (codex) await page.getByRole("combobox", { name: /^AI/ }).selectOption("Codex");
  await expect(page.getByText(codex ? /Codex · .*Low/ : /Claude · .*Haiku/i)).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("What should be done?").fill("sum() in sum.mjs subtracts. Make it add. Put a test in sum.test.mjs with node:test and node:assert.");
  await page.getByRole("textbox", { name: "Criterion 1" }).fill("node --test passes");
  const go = page.getByRole("button", { name: "Start job" });
  await expect(go).toBeEnabled({ timeout: 60_000 });
  await shot("form");
  await go.click();
  // Its id at once, before anything here can fail: the job is listed before the page has its answer.
  const phones = async () => (await jobs()).find((j) => j.id !== first.id)?.id;
  await expect.poll(phones, { timeout: 120_000 }).toBeTruthy();
  const id = (await phones())!;
  started.push(id);
  await expect(page.getByRole("button", { name: "Stop…" })).toBeVisible({ timeout: 120_000 });
  expect(calls.filter((c) => c.method === "job.start")).toHaveLength(1);
  await shot("running");

  const mine = async () => (await jobs()).find((j) => j.id === id)!;
  // Out of quota, it would wait for hours: end here and say so.
  const where = async () => { const j = await mine(); return j.step === "waiting" ? "waiting" : j.state; };
  await expect.poll(where, { timeout: 480_000 }).not.toBe("running");
  const { events } = await rpc<{ events: Array<{ kind: string; text: string }> }>(win, "job.get", { id });
  expect(await where(), events.map((e) => `${e.kind}: ${e.text}`).join("\n")).toBe("done");
  await expect(page.getByText("Done. The checks passed.")).toBeVisible({ timeout: 30_000 });
  await page.getByText(/^Edited 2 files/).click();
  await page.getByRole("button", { name: /sum\.mjs/ }).click();
  await expect(page.locator("main")).toContainText("export const sum = (a, b) => a + b;");
  await shot("changes");
  expect(now(), "nothing of the project changed").toEqual(before);
  expect(git("show", `refs/silence/jobs/${id}:sum.mjs`)).toContain("a + b");

  for (const j of [id, first.id]) await rpc(win, "job.discard", { id: j });
  expect(await jobs()).toEqual([]);
  expect(git("for-each-ref", "refs/silence/jobs")).toBe("");
  expect(now()).toEqual(before);
});
