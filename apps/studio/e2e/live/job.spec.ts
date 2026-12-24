// Real away jobs through the screen (T-280.9): the installed sandbox, the real Claude (Haiku, a little of the
// subscription, ~5 minutes). Run by hand after changing the page, main's part or the core's `jobs/`:
//   pnpm --filter @silence/studio exec playwright test --project=live e2e/live/job.spec.ts        (after a build)
// The sandbox is one per PC and a job empties it. So this does not start while the user's own Studio has a job running
// or files of a job still in there.
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { launchStudio, type Studio } from "../fixtures";

/** Jobs of the user's Studio that hold the sandbox (the core's own data folder, never one of a test). */
function usersJobs(): string[] {
  const dir = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "silence", "core", "jobs");
  let ids: string[];
  try {
    ids = readdirSync(dir);
  } catch {
    return [];
  }
  return ids.filter((id) => {
    try {
      const j = JSON.parse(readFileSync(path.join(dir, id, "job.json"), "utf8")) as { state?: string; in_sandbox?: boolean };
      return j.state === "running" || j.in_sandbox === true;
    } catch {
      return false;
    }
  });
}

let studio: Studio | undefined;
test.afterEach(async () => {
  await studio?.dispose();
  studio = undefined;
});

test("real Claude: a job from the form to a branch, and one that is stopped", async ({}, info) => {
  test.setTimeout(15 * 60_000);
  expect(usersJobs(), "jobs of the real Studio that need the sandbox: finish or discard them first").toEqual([]);
  studio = await launchStudio({ fakeAi: false });
  const { app, win, repo } = studio;
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", ...args], { cwd: repo, encoding: "utf8" }).trim();
  mkdirSync(path.join(repo, ".silence"));
  writeFileSync(path.join(repo, ".silence", "verify.yaml"), 'rules:\n  - when: ["**"]\n    run: "node --test"\n');
  writeFileSync(path.join(repo, "sum.mjs"), "export const sum = (a, b) => a - b;\n");
  git("add", ".silence/verify.yaml", "sum.mjs");
  git("commit", "-q", "-m", "sum");
  const before = { head: git("rev-parse", "HEAD"), refs: git("for-each-ref") };
  // Requests to stay awake that main holds (as in `delete-running.spec.ts`).
  await app.evaluate(({ powerSaveBlocker }) => {
    const g = globalThis as unknown as { awake: number };
    g.awake = 0;
    const [start, stop] = [powerSaveBlocker.start.bind(powerSaveBlocker), powerSaveBlocker.stop.bind(powerSaveBlocker)];
    powerSaveBlocker.start = (type) => (g.awake++, start(type));
    powerSaveBlocker.stop = (id) => (g.awake--, stop(id));
  });
  const awake = () => app.evaluate(() => (globalThis as unknown as { awake: number }).awake);
  const shot = (name: string) => win.screenshot({ path: info.outputPath(`${name}.png`) });

  await win.getByRole("button", { name: "Away jobs" }).click();
  const page = win.getByRole("region", { name: "Away jobs" });
  const detail = page.getByRole("article");
  const give = async (goal: string, criterion: string) => {
    await expect(page.getByText("Ready. The job starts from the last commit.")).toBeVisible({ timeout: 60_000 });
    await page.getByLabel("What should be done?").fill(goal);
    await page.getByLabel("Criterion 1").fill(criterion);
    const model = page.getByRole("combobox", { name: "Model", exact: true });
    const haiku = await model.locator("option", { hasText: /haiku/i }).first().getAttribute("value");
    expect(haiku, "Haiku is in the list: never a job with a dearer model by accident").toBeTruthy();
    await model.selectOption(haiku!);
    await page.getByRole("button", { name: "Start job" }).click();
    await expect(detail.getByRole("button", { name: "Stop…" })).toBeVisible({ timeout: 120_000 });
  };

  await give("sum() in sum.mjs subtracts. Make it add. Put a test in sum.test.mjs with node:test and node:assert.", "node --test passes");
  await expect.poll(awake).toBe(1);
  await expect(detail.getByText("AI is working").first()).toBeVisible({ timeout: 180_000 });
  await expect(detail.getByRole("region", { name: "Latest activity" }).getByText("Ran").first()).toBeVisible({ timeout: 180_000 });
  await shot("running");
  await expect(detail.getByText("Done. The checks passed.")).toBeVisible({ timeout: 420_000 });
  await expect.poll(awake).toBe(0);
  await expect(detail.getByRole("region", { name: "Read these files first" }).getByText("sum.test.mjs")).toBeVisible();
  const files = detail.getByRole("region", { name: /^Changed files/ });
  await expect(files.getByText("export const sum = (a, b) => a + b;")).toBeVisible();
  await expect(files.getByText(/could not be read|not shown/)).toHaveCount(0);
  await shot("done");

  await detail.getByRole("button", { name: "Create branch…" }).click();
  await win.getByLabel("Branch name").fill("job/live");
  await win.getByRole("dialog").getByRole("button", { name: "Create branch" }).click();
  await expect(detail.getByText("Taken as the new branch job/live.")).toBeVisible();
  expect(git("show", "job/live:sum.mjs")).toContain("a + b");
  expect(git("rev-parse", "HEAD")).toBe(before.head);
  expect(git("status", "--porcelain")).toBe("");
  await detail.getByRole("button", { name: "Discard…" }).click();
  await win.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
  await expect(page.getByText("No jobs yet.")).toBeVisible({ timeout: 30_000 });
  expect(git("for-each-ref", "refs/silence/jobs")).toBe("");
  expect(git("rev-parse", "job/live^")).toBe(before.head);
  git("branch", "-D", "job/live");

  await give("First write the word one into the new file note.txt. Then write a story of 300 words into story.txt, sentence by sentence, each with a command of its own.", "story.txt has 300 words");
  await expect(detail.getByRole("region", { name: "Latest activity" }).getByText("Ran").first()).toBeVisible({ timeout: 240_000 });
  await detail.getByRole("button", { name: "Stop…" }).click();
  await win.getByRole("alertdialog").getByRole("button", { name: "Stop job" }).click();
  await expect(detail.getByText(/^You stopped this job\./)).toBeVisible({ timeout: 180_000 });
  await expect.poll(awake).toBe(0);
  await shot("stopped");
  await detail.getByRole("button", { name: "Discard…" }).click();
  await win.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
  await expect(page.getByText("No jobs yet.")).toBeVisible({ timeout: 60_000 });
  expect(git("for-each-ref", "refs/silence/jobs")).toBe("");
  expect(git("for-each-ref", "refs/heads")).toBe(before.refs.split("\n").filter((l) => l.includes("refs/heads/")).join("\n"));
});
