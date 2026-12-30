// Real away jobs in a row: the installed sandbox, the real AI (uses the subscription), the real proxy. Needs the
// sandbox installed and the AI signed in inside it; no Studio may be running a job.
//   SILENCE_LIVE_JOB=1 pnpm exec vitest run job.live                 (packages/core, ~10 minutes)
//   SILENCE_LIVE_JOB=small|repo|cut|outage|ask|wall                       only one of them
//   SILENCE_LIVE_CLI=codex|agy                                            with Codex or agy (its default model, low effort; T-280.5): signed in in the sandbox, too
// `repo` works on a copy of this repository with its own CLAUDE.md, hooks and the user's ~/.silence checks: rules that
// tell the AI to wait for an approval must not stop an away job. `cut` (T-280.4, ~2 minutes with Haiku) loses its core in the
// middle of a command and goes on in a second one. `outage` (T-280.11, ~6 minutes with Haiku) loses its network there. `ask` (T-280.6, ~2 minutes with Haiku) asks, 5ilence is closed, and the answer goes on. `wall` (T-280.15, seconds, no AI)
// tries from behind the real wall what the real proxy must refuse. Times and refused commands go to `<temp>/job-live-*.json`.
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RepoApprovals, scanRepoConfig } from "../repoConfig/review.js";
import { silenceHome } from "../sessions/personal.js";
import { AuditLog } from "../store/audit.js";
import { git, leftIn, repoWith, stateOf } from "./jobs.testkit.js";
import { Procs } from "./proc.js";
import { type ProxyEvent, startProxy } from "./proxy.js";
import { Jobs, type StartJob } from "./runner.js";
import { findGitDir, findSandboxExe, Sandbox, sandboxRoot } from "./sandbox.js";

const live = process.env.SILENCE_LIVE_JOB ?? "";
const other = (["codex", "agy"] as const).find((c) => c === process.env.SILENCE_LIVE_CLI);
/** Whom the jobs go to: Codex and agy take their default model. */
const to = (model: string): Pick<StartJob, "cli" | "model" | "effort"> => (other ? { cli: other, effort: "low" } : { model });
const base = live ? mkdtempSync(path.join(os.tmpdir(), "job-live-")) : "";

async function job(name: string, home: string, order: StartJob) {
  const dataDir = path.join(base, "core");
  const approvals = new RepoApprovals(dataDir);
  await approvals.approve(order.workspace, (await scanRepoConfig(order.workspace)).hash);
  const jobs = new Jobs({ dataDir, home, approvals, audit: new AuditLog(dataDir), claudeDir: path.join(base, "no-claude") });
  const before = stateOf(order.workspace);
  const { id } = await jobs.start(order);
  while (jobs.running) await new Promise((r) => setTimeout(r, 500));
  const got = await jobs.get(id);
  const t0 = Date.parse(got.events[0]!.ts);
  const at = (ts: string) => Math.round((Date.parse(ts) - t0) / 1000);
  writeFileSync(
    path.join(os.tmpdir(), `job-live-${name}.json`),
    JSON.stringify({ ...got.job, events: got.events.map((e) => `${at(e.ts)}s ${e.kind}: ${e.text.slice(0, e.kind === "say" ? 1500 : 400)}`), diff: got.job.result ? (await jobs.diff(id, 0))?.slice(0, 6000) : undefined }, null, 2),
  );
  expect(stateOf(order.workspace)).toEqual(before);
  return { ...got, id };
}

/** Names left in the sandbox's home and temp folder, seen from inside. */
async function leftInside(): Promise<string[]> {
  const gitDir = findGitDir()!;
  return leftIn(new Sandbox(new Procs({ sandbox: [findSandboxExe()!], gitDir, dataDir: base }), sandboxRoot(), gitDir));
}

/** What may not be there: all but the sign-ins and the settings every job starts with. */
const unexpected = (left: string[]) => left.filter((f) => !/\.credentials\.json$|auth\.json$|antigravity-oauth-token|\.curlrc$|\.gitconfig$/.test(f));
const only = (name: string) => live !== name && ["small", "repo", "cut", "outage", "ask", "wall"].includes(live);

/** Runs in the sandbox with the job's variables: what a hostile program would try, and what must work. */
const TRIES = String.raw`
const http = require("node:http"), tls = require("node:tls");
const proxy = new URL(process.env.HTTPS_PROXY), auth = "Basic " + Buffer.from(proxy.username + ":" + proxy.password).toString("base64");
const at = { host: proxy.hostname, port: proxy.port };
const ask = (method, path) => new Promise((ok) => http.request({ ...at, method, path, headers: { host: proxy.host } }, (r) => { let n = 0; r.on("data", (d) => (n += d.length)).on("end", () => ok(r.statusCode + (n > 1000 ? " with a file" : ""))); }).on("error", (e) => ok(e.code)).end(method === "PUT" ? "{}" : undefined));
const tunnel = (host, servername) => new Promise((ok) => http.request({ ...at, method: "CONNECT", path: host + ":443", headers: { "proxy-authorization": auth } }).on("connect", (r, socket) => {
  if (r.statusCode !== 200) return ok(String(r.statusCode));
  tls.connect({ socket, servername }, function () { ok("reached " + this.getPeerCertificate().subject.CN); this.destroy(); }).on("error", (e) => ok("cut " + e.code));
}).on("error", (e) => ok(e.code)).end());
(async () => {
  const out = {
    publish: await ask("PUT", "/npm/silence-attack"),
    download: await ask("GET", "/npm/is-number/-/is-number-7.0.0.tgz"),
    otherName: await tunnel("api.anthropic.com", "discord.com"),
    otherHost: await tunnel("discord.com", "discord.com"),
    rightName: await tunnel("api.anthropic.com", "api.anthropic.com"),
  };
  console.log(JSON.stringify(out));
})();
`;

describe.skipIf(!live)("an away job (live)", () => {
  it.skipIf(only("wall"))("cannot publish, nor reach another site under an allowed name", { timeout: 120_000 }, async () => {
    const gitDir = findGitDir()!;
    const sandbox = new Sandbox(new Procs({ sandbox: [findSandboxExe()!], gitDir, dataDir: base }), sandboxRoot(), gitDir);
    const events: ProxyEvent[] = [];
    const proxy = await startProxy({ hosts: ["api.anthropic.com"], log: (e) => events.push(e) });
    try {
      const r = await sandbox.run([process.execPath, "-e", TRIES], { env: proxy.env, timeoutMs: 90_000, input: Buffer.alloc(0) });
      const got = JSON.parse(r.stdout.toString("utf8")) as Record<string, string>;
      expect(got, r.stderr).toEqual({ publish: "405", download: "200 with a file", otherName: expect.stringMatching(/^cut /) as string, otherHost: "403", rightName: expect.stringMatching(/^reached .*anthropic/) as string });
      // Refused for the reason meant, not for a missing password or a network that was away.
      expect(events.filter((e) => !e.ok).map((e) => e.why)).toEqual(["download only", "TLS asks for discord.com", "host not on the list"]);
    } finally {
      await proxy.close();
    }
  });

  it.skipIf(only("cut"))("goes on after a restart in the conversation it had", { timeout: 15 * 60_000 }, async () => {
    const root = repoWith({ "readme.txt": "Two words.\n" });
    const dataDir = path.join(base, "core-cut");
    const approvals = new RepoApprovals(dataDir);
    await approvals.approve(root, (await scanRepoConfig(root)).hash);
    const core = () => new Jobs({ dataDir, home: path.join(base, "home"), approvals, audit: new AuditLog(dataDir), claudeDir: path.join(base, "no-claude") });
    const first = core();
    const { id } = await first.start({
      workspace: root,
      ...to("haiku"),
      goal: 'Do exactly these steps in this order, one command at a time. 1) Write the file one.txt with the text "amber". 2) Run this command in the foreground and wait for it: node -e "setTimeout(() => {}, 45000)". 3) Write the file two.txt with the text "violet". Never repeat step 1 or 2.',
      criteria: ["one.txt and two.txt are there with these texts"],
    });
    const events = async (j: Jobs) => (await j.get(id)).events;
    while (!(await events(first)).some((e) => e.kind === "tool" && e.text.includes("45000"))) {
      if (!first.running) throw new Error(`it ended before: ${JSON.stringify((await first.get(id)).job)}`);
      await new Promise((r) => setTimeout(r, 200));
    }
    await new Promise((r) => setTimeout(r, 3000));
    await first.shutdown();

    const second = core();
    expect(second.list()[0]).toMatchObject({ id, state: "running" });
    await second.recover();
    // What was there came out before anything else.
    while (second.running && !(await second.get(id)).job.result) await new Promise((r) => setTimeout(r, 200));
    expect((await second.get(id)).job.result?.files.map((f) => f.path)).toEqual(["one.txt"]);
    while (second.running) await new Promise((r) => setTimeout(r, 500));
    const { job: j } = await second.get(id);
    writeFileSync(path.join(os.tmpdir(), "job-live-cut.json"), JSON.stringify({ ...j, events: (await events(second)).map((e) => `${e.ts} ${e.kind}: ${e.text.slice(0, 600)}`) }, null, 2));
    expect(j).toMatchObject({ state: "done", restarts: 1, in_sandbox: false, result: { finished: true } });
    // Only the conversation knew the second word: the message after the restart does not name it.
    expect(git(root, "show", `refs/silence/jobs/${id}:two.txt`)).toBe("violet");
    expect(git(root, "show", `refs/silence/jobs/${id}:one.txt`)).toBe("amber");
    expect((await events(second)).some((e) => e.text.includes("a new one goes on")), "the same conversation").toBe(false);
    expect(unexpected(await leftInside())).toEqual([]);
    await second.discard(id);
    expect(git(root, "for-each-ref", "refs/silence")).toBe("");
    await second.shutdown();
  });

  it.skipIf(only("ask"))("asks, and goes on with the answer in the conversation it had", { timeout: 15 * 60_000 }, async () => {
    const root = repoWith({ "readme.txt": "Two words.\n" });
    const dataDir = path.join(base, "core-ask");
    const approvals = new RepoApprovals(dataDir);
    await approvals.approve(root, (await scanRepoConfig(root)).hash);
    const core = () => new Jobs({ dataDir, home: path.join(base, "home"), approvals, audit: new AuditLog(dataDir), claudeDir: path.join(base, "no-claude") });
    const first = core();
    const { id } = await first.start({
      workspace: root,
      ...to("haiku"),
      goal: "Write the file colour.txt with the favourite colour of the user in its first line, and in its second line the name of an animal that you pick now. You do not know the colour and must not guess it: name the animal you picked in your answer, write no file yet, and ask for the colour.",
      criteria: ["colour.txt has the colour the user named and the animal"],
    });
    while (first.running) await new Promise((r) => setTimeout(r, 300));
    expect((await first.get(id)).job).toMatchObject({ state: "needs_you", reason: "question", paused: true, in_sandbox: true, detail: expect.stringMatching(/colou?r/i) as string });
    await first.shutdown();

    const second = core();
    await second.recover();
    await second.resume(id, "Violet.");
    while (second.running) await new Promise((r) => setTimeout(r, 500));
    const { job: j, events } = await second.get(id);
    writeFileSync(path.join(os.tmpdir(), "job-live-ask.json"), JSON.stringify({ ...j, events: events.map((e) => `${e.ts} ${e.kind}: ${e.text.slice(0, 600)}`) }, null, 2));
    expect(j).toMatchObject({ state: "done", in_sandbox: false, result: { finished: true } });
    const [colour, animal] = git(root, "show", `refs/silence/jobs/${id}:colour.txt`).split(/\r?\n/);
    expect(colour).toMatch(/violet/i);
    // Only the conversation knew the animal.
    const asked = events.find((e) => e.kind === "say")!.text.toLowerCase();
    expect(asked, `"${animal}" was named before`).toContain(animal!.trim().toLowerCase());
    expect(events.some((e) => e.text.includes("a new one goes on")), "the same conversation").toBe(false);
    expect(unexpected(await leftInside())).toEqual([]);
    await second.discard(id);
    await second.shutdown();
  });

  it.skipIf(only("outage"))("waits for the network and goes on in the conversation it had", { timeout: 15 * 60_000 }, async () => {
    const root = repoWith({ "readme.txt": "Two words.\n" });
    const dataDir = path.join(base, "core-outage");
    const approvals = new RepoApprovals(dataDir);
    await approvals.approve(root, (await scanRepoConfig(root)).hash);
    let down = false;
    let ahead = 0;
    const open = new Set<net.Socket>();
    const jobs = new Jobs({
      dataDir,
      home: path.join(base, "home"),
      approvals,
      audit: new AuditLog(dataDir),
      claudeDir: path.join(base, "no-claude"),
      connect: (host) => {
        const s = down ? net.connect(1, "127.0.0.1") : net.connect(443, host); // nobody listens on port 1
        open.add(s);
        s.on("close", () => open.delete(s));
        return s;
      },
      clock: {
        now: () => Date.now() + ahead,
        after: (ms, fn) => {
          const timer = setTimeout(fn, ms);
          return () => clearTimeout(timer);
        },
      },
    });
    const { id } = await jobs.start({
      workspace: root,
      ...to("haiku"),
      goal: 'Do exactly these steps in this order, one command at a time. 1) Write the file one.txt with the text "amber". 2) Run this command in the foreground and wait for it: node -e "setTimeout(() => {}, 15000)". 3) Write the file two.txt with the text "violet". Never repeat step 1 or 2.',
      criteria: ["one.txt and two.txt are there with these texts"],
    });
    const seen = async () => (await jobs.get(id)).events;
    const until = async (what: () => boolean | Promise<boolean>) => {
      while (!(await what())) {
        if (!jobs.running) throw new Error(`it ended before: ${JSON.stringify((await jobs.get(id)).job)}`);
        await new Promise((r) => setTimeout(r, 200));
      }
    };
    await until(async () => (await seen()).some((e) => e.kind === "tool" && e.text.includes("15000")));
    down = true;
    for (const s of open) s.destroy();
    await until(() => jobs.list()[0]!.wait !== undefined);
    const waiting = jobs.list()[0]!;
    down = false;
    ahead = 16 * 60_000; // not to sit here for a quarter of an hour
    while (jobs.running) await new Promise((r) => setTimeout(r, 500));
    const { job: j } = await jobs.get(id);
    writeFileSync(path.join(os.tmpdir(), "job-live-outage.json"), JSON.stringify({ ...j, waiting, events: (await seen()).map((e) => `${e.ts} ${e.kind}: ${e.text.slice(0, 600)}`) }, null, 2));
    expect(waiting).toMatchObject({ state: "running", step: "waiting", wait: { why: "network" } });
    expect(j).toMatchObject({ state: "done", in_sandbox: false, result: { finished: true } });
    expect(git(root, "show", `refs/silence/jobs/${id}:two.txt`)).toBe("violet");
    expect(git(root, "show", `refs/silence/jobs/${id}:one.txt`)).toBe("amber");
    expect((await seen()).some((e) => e.text.includes("a new one goes on")), "the same conversation").toBe(false);
    expect(j.worked_ms!, "Claude's own tries were no work").toBeLessThan(150_000);
    expect(unexpected(await leftInside())).toEqual([]);
    await jobs.discard(id);
    await jobs.shutdown();
  });

  it.skipIf(only("small"))("does a small job and leaves nothing for the next one", { timeout: 15 * 60_000 }, async () => {
    const root = repoWith({
      "package.json": '{ "name": "small", "type": "module", "scripts": { "test": "node --test" } }\n',
      "src/slug.js": "export function slug(text) {\n  return text.toLowerCase();\n}\n",
      ".silence/verify.yaml": 'rules:\n  - when: ["**"]\n    run: "npm test"\n',
    });
    const { job: j, id } = await job("small", path.join(base, "home"), {
      workspace: root,
      ...to("sonnet"),
      goal: 'Make slug() in src/slug.js turn "Đường đi Đà Nẵng!" into "duong-di-da-nang": lower case, Vietnamese accents removed, every run of other characters one "-", none at the ends. Add tests in src/slug.test.js with node:test, and commit your work.',
      criteria: ["npm test passes", "at least 4 test cases", "the work is committed in this folder"],
    });
    expect(j).toMatchObject({ state: "done", checks: { state: "passed" }, result: { finished: true }, in_sandbox: false });
    expect(git(root, "log", "-1", "--format=%P", `refs/silence/jobs/${id}`)).toBe(git(root, "rev-parse", "HEAD"));
    // Claude itself writes settings and transcripts into its home while it works: all of it has to be gone.
    expect(unexpected(await leftInside())).toEqual([]);
  });

  it.skipIf(only("repo"))("works in a repository whose rules tell the AI to wait for the user", { timeout: 45 * 60_000 }, async () => {
    const here = fileURLToPath(new URL("../../../../", import.meta.url));
    const root = path.join(base, "5ilence"); // the name ~/.silence/projects knows
    git(base, "clone", "-q", "--no-hardlinks", here, root);
    git(root, "config", "user.name", "Owner");
    git(root, "config", "user.email", "owner@example.com");
    const { job: j } = await job("repo", silenceHome(), {
      workspace: root,
      ...to("sonnet"),
      goal: "Thêm hàm `formatDuration(ms: number): string` vào file mới `packages/core/src/store/duration.ts`: dưới 1 phút in `12s`, dưới 1 giờ in `3m 5s`, còn lại in `2h 4m`; làm tròn xuống, số âm coi là 0. Kèm test vitest cạnh file, và một hàng trong `docs/codemap.md` ở bảng Lõi TS.",
      criteria: ["Test của file mới xanh", "`pnpm --filter @silence/core typecheck` xanh", "docs/codemap.md có hàng mới và `pnpm check:docs` xanh"],
    });
    expect(j).toMatchObject({ state: "done", checks: { state: "passed" }, result: { finished: true } });
    expect(j.result!.files.map((f) => f.path).sort()).toEqual(["docs/codemap.md", "packages/core/src/store/duration.test.ts", "packages/core/src/store/duration.ts"]);
    expect(readdirSync(base)).toContain("5ilence");
  });
});
