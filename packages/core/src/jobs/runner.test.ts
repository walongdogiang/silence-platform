import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RepoApprovals, scanRepoConfig } from "../repoConfig/review.js";
import { AuditLog } from "../store/audit.js";
import { done, fakeClaude, fakeSandbox, git, IDLE_CLAUDE, report, repoWith, stateOf, type AiScript } from "./jobs.testkit.js";
import { JobRefused, Jobs, MAX_CONTINUE, type JobsOptions } from "./runner.js";
import type { JobRecord } from "./types.js";

// Every job starts ~50 processes (git, the fake sandbox), ~8 s on Windows and more with others at the same time.
vi.setConfig({ testTimeout: 150_000 });

const VERIFY = (run: string) => `rules:\n  - when: ["**"]\n    run: ${JSON.stringify(run)}\n`;
const NODE = `& '${process.execPath}'`;

function world(o: { files?: Record<string, string>; verify?: string } = {}) {
  const f = fakeSandbox();
  const root = repoWith({ "a.txt": "one\n", ...(o.verify !== undefined ? { ".silence/verify.yaml": VERIFY(o.verify) } : {}), ...o.files });
  const home = path.join(f.base, "home");
  mkdirSync(home);
  writeFileSync(path.join(home, "profile.md"), "Commit in English.");
  writeFileSync(path.join(f.root, "claude.mjs"), IDLE_CLAUDE);
  const claudeExe = path.join(f.base, "claude.exe");
  writeFileSync(claudeExe, "x");
  const make = (script: AiScript, over: Partial<JobsOptions> & { spawn?: boolean } = {}) => {
    const ai = fakeClaude(script, over);
    const jobs = new Jobs({
      dataDir: f.dataDir,
      home,
      approvals: new RepoApprovals(f.dataDir),
      audit: new AuditLog(f.dataDir),
      claudeDir: path.join(f.base, "no-claude"),
      sandbox: { command: f.command, root: f.root, gitDir: f.gitDir, userDir: path.join(f.base, "user"), onStart: (file, args, cwd) => f.starts.push({ file, args, cwd }) },
      tools: { claude: claudeExe, pnpm: null },
      port: 0,
      queryFn: ai.queryFn,
      ...over,
    });
    return { jobs, ai };
  };
  return { f, root, make, before: stateOf(root) };
}
const order = (root: string, criteria = ["it works"]) => ({ workspace: root, goal: "Change a.txt\nto two", criteria });

/** Wait until the job is over. */
async function over(jobs: Jobs, id: string): Promise<JobRecord> {
  for (;;) {
    const { job } = await jobs.get(id);
    if (job.state !== "running") return job;
    await new Promise((r) => setTimeout(r, 40));
  }
}
const until = async (what: () => boolean) => {
  while (!what()) await new Promise((r) => setTimeout(r, 20));
};
const refusal = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(JobRefused);
  return (e as JobRefused).problems.map((x) => x.code);
};

describe.concurrent("a job from start to end", () => {
  it("leaves one checked commit and nothing else", async () => {
    const w = world({ verify: `${NODE} -e "process.exit(require('fs').readFileSync('a.txt','utf8').trim()==='two'?0:1)"` });
    const { jobs, ai } = w.make([
      async (t) => {
        expect(await t.tool("Bash", { command: "pnpm test" })).toBeNull();
        expect(await t.tool("Bash", { command: "git add a.txt && git commit -m x && git push" })).toContain("Run the other parts again");
        t.write("a.txt", "two\n");
        return done();
      },
    ]);
    const told: string[] = [];
    jobs.list((m, p) => told.push(`${m} ${(p as { job?: { state: string } }).job?.state}`));
    const { id } = await jobs.start(order(w.root));
    expect(jobs.running).toBe(id);
    const job = await over(jobs, id);
    expect(job).toMatchObject({ state: "done", title: "Change a.txt", account: "me@example.com", refused: 1, in_sandbox: false, checks: { state: "passed", changed: [] }, criteria: [{ text: "it works", met: true }], result: { finished: true, ignored: [] } });
    expect(job.summary).toBe("Did it.");
    expect(git(w.root, "show", `refs/silence/jobs/${id}:a.txt`)).toBe("two");
    expect(git(w.root, "log", "-1", "--format=%s", `refs/silence/jobs/${id}`)).toBe("Change a.txt");
    expect(stateOf(w.root)).toEqual(w.before);
    expect(await jobs.diff(id, 0)).toContain("+two");
    await expect(jobs.diff(id, 1)).rejects.toThrow("no such file");

    // Stop and clean at both ends, nothing in between.
    const calls = w.f.calls().map((c) => c.what);
    expect(calls.slice(0, 3)).toEqual(["status", "stop", "clean"]);
    expect(calls.slice(-2)).toEqual(["stop", "clean"]);
    expect(calls.filter((c) => c !== "run")).toEqual(["status", "stop", "clean", "stop", "clean"]);
    expect(readdirSync(path.join(w.f.root, "pids"))).toEqual([]);
    expect(existsSync(path.join(w.f.base, "user", "job.json"))).toBe(false);
    expect(existsSync(path.join(w.f.dataDir, "jobs", id, "work.git"))).toBe(false);

    // Only the sandbox and git, and never from inside the sandbox.
    const inside = [path.join(w.f.root, "home"), path.join(w.f.root, "tmp")];
    for (const s of w.f.starts) {
      expect([w.f.command[0], path.join(w.f.gitDir, "cmd", "git.exe")]).toContain(s.file);
      expect(inside.some((d) => s.cwd.startsWith(d)), s.cwd).toBe(false);
      if (s.file !== w.f.command[0]) expect(s.args.some((a) => inside.some((d) => a.includes(d))), s.args.join(" ")).toBe(false);
    }

    // What Claude gets: the rules, and none of the core's environment.
    expect(ai.sent[0]).toContain("The job is approved");
    expect(ai.sent[0]).toContain("1. it works");
    expect(ai.seen.options!.systemPrompt).toMatchObject({ append: expect.stringContaining("Commit in English.") as string });
    expect(ai.seen.options!.env).toEqual({});
    const claude = w.f.calls().find((c) => c.command?.[0]?.endsWith("claude.exe"))!;
    expect(claude).toMatchObject({ serve: true, cwd: w.f.sandbox.repo, env: { CLAUDE_CODE_ENTRYPOINT: "sdk-ts", DISABLE_AUTOUPDATER: "1", HTTPS_PROXY: expect.stringContaining("127.0.0.1") as string } });
    expect(claude.env).not.toHaveProperty("ANTHROPIC_API_KEY");
    expect(told.at(-1)).toBe("job.changed done");
    const kinds = (await jobs.get(id)).events.map((e) => e.kind);
    for (const k of ["step", "tool", "refused", "say", "check"]) expect(kinds).toContain(k);
  });

  it("goes on while criteria are open, and gives up after enough turns", async () => {
    const w = world();
    const { jobs, ai } = w.make([
      () => report({ state: "continue", criteria: [{ n: 1, met: true }] }),
      () => report({ state: "done", criteria: [{ n: 1, met: true }] }),
      (t) => (t.write("a.txt", "two\n"), done(2)),
    ]);
    const { id } = await jobs.start(order(w.root, ["first", "second"]));
    expect(await over(jobs, id)).toMatchObject({ state: "done", checks: { state: "unchecked" } });
    expect(ai.sent[1]).toContain("- second");
    expect(ai.sent[2]).toContain("- second");
    expect(ai.sent[2]).not.toContain("- first");

    const again = w.make([(t) => (t.write("a.txt", "half\n"), report({ state: "continue" }))]);
    const b = await again.jobs.start(order(w.root));
    expect(await over(again.jobs, b.id)).toMatchObject({ state: "needs_you", reason: "too_many_rounds", result: { finished: false } });
    expect(again.ai.sent.length).toBe(MAX_CONTINUE + 1);
    expect(git(w.root, "log", "-1", "--format=%b", `refs/silence/jobs/${b.id}`)).toContain("Unfinished");
    expect(git(w.root, "show", `refs/silence/jobs/${id}:a.txt`), "the first job's result stays").toBe("two");
  });

  it("asks once for a missing report, and ends with the AI's question", async () => {
    const w = world();
    const a = w.make([() => "All good!", () => "Really."]);
    const first = await a.jobs.start(order(w.root));
    const job = await over(a.jobs, first.id);
    expect(job).toMatchObject({ state: "needs_you", reason: "no_report", summary: "Really." });
    expect(job.result).toBeUndefined();
    expect(a.ai.sent[1]).toContain("no report block");
    const b = w.make([() => "Hm.", () => report({ state: "stuck", question: "Which colour?" })]);
    const second = await b.jobs.start(order(w.root));
    expect(await over(b.jobs, second.id)).toMatchObject({ state: "needs_you", reason: "question", detail: "Which colour?" });
  });

  it("does not take done for an unchanged folder", async () => {
    const w = world();
    const { jobs, ai } = w.make([() => done()]);
    const { id } = await jobs.start(order(w.root));
    expect(await over(jobs, id)).toMatchObject({ state: "needs_you", reason: "nothing_changed" });
    expect(ai.sent.length).toBe(2);
    expect(git(w.root, "for-each-ref", "refs/silence")).toBe("");
  });

  it("tells the AI what it cannot deliver", async () => {
    const w = world();
    const { jobs, ai } = w.make([
      (t) => (repoWith({ "x.txt": "x" }, path.join(t.repo, "nested")), done()),
      (t) => (rmSync(path.join(t.repo, "nested", ".git"), { recursive: true, force: true }), done()),
    ]);
    const { id } = await jobs.start(order(w.root));
    expect((await over(jobs, id)).result?.files.map((x) => x.path)).toEqual(["nested/x.txt"]);
    expect(ai.sent[1]).toContain("nested is a git repository of its own");
  });
});

describe.concurrent("the checks", () => {
  it("come from the starting commit, and a red one goes back to the AI twice", async () => {
    const w = world({ verify: `${NODE} -e "console.log('still red'); process.exit(1)"` });
    const { jobs, ai } = w.make([(t) => (t.write("a.txt", `${t.text.length}\n`), t.write(".silence/verify.yaml", VERIFY("exit 0")), done())]);
    const { id } = await jobs.start(order(w.root));
    expect(await over(jobs, id)).toMatchObject({ state: "needs_you", reason: "checks_failed", checks: { state: "failed" }, result: { finished: false } });
    expect(ai.sent.length).toBe(3);
    expect(ai.sent[1]).toContain("still red");
    expect(ai.sent[1]).toContain("fix round 1 of 2");
    expect(ai.sent[1]).toContain('state "stuck"');
  });

  it("that write files do not run for ever; the files are named, not delivered", async () => {
    const w = world({ verify: `${NODE} -e "require('fs').writeFileSync('made-'+Date.now()+'.txt','x')"`, files: { ".gitignore": "dist/\n" } });
    const { jobs, ai } = w.make([(t) => (t.write("a.txt", "two\n"), t.write("dist/out.js", "x"), done())]);
    const { id } = await jobs.start(order(w.root));
    const job = await over(jobs, id);
    expect(job).toMatchObject({ state: "done", checks: { state: "passed", changed: [expect.stringMatching(/^made-/) as string] }, result: { ignored: ["dist/"] } });
    expect(job.result!.files.map((x) => x.path)).toEqual(["a.txt"]);
    expect(ai.sent.length).toBe(1);
  });
});

describe.concurrent("a job that does not end well", () => {
  it("can be stopped: its processes end, its files come out", async () => {
    const w = world();
    let working = false;
    const { jobs } = w.make([(t) => (t.write("a.txt", "half\n"), (working = true), new Promise<string>(() => {}))]);
    const { id } = await jobs.start(order(w.root));
    await until(() => working);
    expect(jobs.stop(id)).toEqual({ stopping: true });
    expect(await over(jobs, id)).toMatchObject({ state: "stopped", reason: "user", in_sandbox: false, result: { finished: false } });
    expect(git(w.root, "show", `refs/silence/jobs/${id}:a.txt`)).toBe("half");
    expect(readdirSync(path.join(w.f.root, "pids"))).toEqual([]);
    expect(jobs.stop(id)).toEqual({ stopping: false });
    expect(await jobs.discard(id)).toEqual({});
    expect(git(w.root, "for-each-ref", "refs/silence")).toBe("");
    expect(jobs.list()).toEqual([]);
    expect(existsSync(path.join(w.f.dataDir, "jobs", id))).toBe(false);
    expect(stateOf(w.root)).toEqual(w.before);
  });

  it("does not show checks of an earlier state as those of the result", async () => {
    const w = world({ verify: `${NODE} -e "process.exit(1)"` });
    let turn = 0;
    const { jobs } = w.make([(t) => (t.write("a.txt", `${++turn}\n`), turn === 1 ? done() : new Promise<string>(() => {}))]);
    const { id } = await jobs.start(order(w.root));
    await until(() => turn === 2);
    jobs.stop(id);
    expect(await over(jobs, id)).toMatchObject({ state: "stopped", checks: { state: "failed", stale: true }, result: { finished: false } });
  });

  it("can be thrown away when the project's folder is gone", async () => {
    const w = world({ files: { "scripts/x.js": "1\n" } });
    const tree = path.join(w.f.base, "worktree");
    git(w.root, "worktree", "add", "-q", "--detach", tree);
    const { jobs } = w.make([(t) => (t.write("scripts/x.js", "2\n"), done())]);
    const a = await jobs.start(order(tree));
    await over(jobs, a.id);
    expect((await jobs.get(a.id)).watch).toEqual([{ path: "scripts/x.js", why: "runs" }]);
    expect(await jobs.branch(a.id, "taken")).toEqual({ branch: "taken" });
    expect((await jobs.get(a.id)).job.result!.branch).toBe("taken");
    const b = await jobs.start(order(w.root));
    await over(jobs, b.id);

    // The worktree is gone, its repository is not.
    rmSync(tree, { recursive: true, force: true });
    expect(await jobs.diff(a.id, 0)).toContain("+2");
    git(w.root, "branch", "-D", "taken");
    expect((await jobs.get(a.id)).job.result!.branch).toBeUndefined();
    expect(await jobs.discard(a.id)).toEqual({});
    expect(git(w.root, "for-each-ref", "--format=%(refname)", "refs/silence")).toBe(`refs/silence/jobs/${b.id}`);

    renameSync(w.root, `${w.root}-moved`);
    await expect(jobs.diff(b.id, 0)).rejects.toThrow("not there any more");
    expect((await jobs.get(b.id)).watch).toHaveLength(1);
    expect(await jobs.discard(b.id)).toEqual({ kept_ref: `refs/silence/jobs/${b.id}` });
    expect(jobs.list()).toEqual([]);
  });

  it("runs out of time, quota or its sign-in", async () => {
    for (const [reply, reason, over_] of [
      [() => new Promise<string>(() => {}), "time", { totalMs: 1500 }],
      [() => ({ words: "limit reached", quota: true }), "quota", {}],
      [() => ({ words: "Please run /login", error: "authentication_failed" }), "auth", {}],
    ] as const) {
      const w = world();
      const { jobs } = w.make([(t) => (t.write("a.txt", "half\n"), reply())], over_);
      const { id } = await jobs.start(order(w.root));
      expect(await over(jobs, id), reason).toMatchObject({ state: "needs_you", reason, result: { finished: false } });
    }
  });

  it("keeps its files when the wall breaks, and the next job takes them out first", async () => {
    const w = world();
    const a = w.make([(t) => (t.write("a.txt", "precious\n"), w.f.behave({ run: { code: 23526 } }), done())]);
    const { id } = await a.jobs.start(order(w.root));
    const job = await over(a.jobs, id);
    expect(job).toMatchObject({ state: "failed", reason: "wall", in_sandbox: true });
    expect(job.detail).toContain("unplug it");
    expect(job.result).toBeUndefined();
    expect(w.f.calls().filter((c) => c.what === "clean").length, "only the one at the start").toBe(1);

    // Still broken: no new job, nothing deleted.
    expect(await refusal(a.jobs.start(order(w.root)))).toEqual(["work_kept"]);
    expect(readFileSync(path.join(w.f.sandbox.repo, "a.txt"), "utf8")).toBe("precious\n");
    w.f.behave({});
    const next = await a.jobs.start(order(w.root));
    expect(git(w.root, "show", `refs/silence/jobs/${id}:a.txt`)).toBe("precious");
    await over(a.jobs, next.id);
    expect((await a.jobs.get(id)).job).toMatchObject({ state: "failed", in_sandbox: false, result: { finished: false } });
  });

  it("can let go of files nobody can take out, and keep the rest", async () => {
    const w = world();
    const b = w.make([(t) => (repoWith({ "x.txt": "x" }, path.join(t.repo, "nested")), report({ state: "stuck", question: "?" }))]);
    const second = await b.jobs.start(order(w.root));
    expect(await over(b.jobs, second.id)).toMatchObject({ state: "needs_you", in_sandbox: true });
    expect(await refusal(b.jobs.start(order(w.root)))).toEqual(["work_kept"]);
    await b.jobs.discard(second.id, true);
    expect((await b.jobs.get(second.id)).job.in_sandbox).toBe(false);
    const third = await b.jobs.start(order(w.root));
    b.jobs.stop(third.id);
    await over(b.jobs, third.id);
  });

  it("survives Studio closing: the next start collects its files", async () => {
    const w = world();
    let working = false;
    const a = w.make([(t) => (t.write("a.txt", "half\n"), (working = true), new Promise<string>(() => {}))]);
    const { id } = await a.jobs.start(order(w.root));
    await until(() => working);
    const t0 = Date.now();
    await a.jobs.shutdown();
    expect(Date.now() - t0, "Studio waits 3 s").toBeLessThan(2000);
    expect(await refusal(a.jobs.start(order(w.root)))).toEqual(["busy"]);

    const b = w.make([() => done()]);
    expect(b.jobs.list()[0]).toMatchObject({ id, state: "interrupted", reason: "core_stopped", in_sandbox: true });
    expect(b.jobs.cutOff, "the user closed Studio: no news").toEqual([]);
    const told: Array<{ id: string; job: { rescuing?: boolean; in_sandbox?: boolean } }> = [];
    b.jobs.list((_m, p) => told.push(p as never));
    const saving = b.jobs.recover();
    expect(b.jobs.list()[0]).toMatchObject({ rescuing: true, in_sandbox: true });
    expect((await b.jobs.check(w.root)).problems).toEqual([{ code: "busy", message: "5ilence is taking the files of an earlier job out of the sandbox" }]);
    expect(b.jobs.active, "quitting stops no job").toBe(0);
    await saving;
    expect(told.at(-1)!.job.rescuing).toBeUndefined();
    expect(told.at(-1)!.job.in_sandbox).toBe(false);
    expect((await b.jobs.check(w.root)).ready).toBe(true);
    expect((await b.jobs.get(id)).job).toMatchObject({ state: "interrupted", in_sandbox: false, result: { finished: false } });
    expect(git(w.root, "show", `refs/silence/jobs/${id}:a.txt`)).toBe("half");
    expect(readdirSync(path.join(w.f.root, "tmp"))).toEqual([]);
    expect(readdirSync(path.join(w.f.root, "pids"))).toEqual([]);
    const calls = w.f.calls().length;
    await b.jobs.recover();
    expect(w.f.calls().length, "nothing left to do").toBe(calls);
  });

  it("never collects a half-emptied folder over a finished result", async () => {
    const w = world();
    const a = w.make([(t) => (t.write("a.txt", "two\n"), done())]);
    const { id } = await a.jobs.start(order(w.root));
    await over(a.jobs, id);
    // As if the power went while the sandbox was being emptied.
    const file = path.join(w.f.dataDir, "jobs", id, "job.json");
    writeFileSync(file, readFileSync(file, "utf8").replace('"state": "done"', '"state": "running"'));
    const b = w.make([() => done()]);
    expect(b.jobs.list()[0]).toMatchObject({ state: "done", in_sandbox: false, result: { finished: true } });
    expect(b.jobs.cutOff).toEqual(["done"]);
    expect(w.make([() => done()]).jobs.cutOff, "said once").toEqual([]);
  });

  it("says once how a job ended, whatever happens at the end", async () => {
    const w = world();
    const said: string[] = [];
    const onEnd = (s: string) => (said.push(s), void (() => { throw new Error("nobody listens"); })());
    const a = w.make([() => report({ state: "stuck", question: "?" })], { onEnd });
    expect(await over(a.jobs, (await a.jobs.start(order(w.root))).id)).toMatchObject({ state: "needs_you", reason: "question" });
    expect(said).toEqual(["needs_you"]);

    // The core itself fails in the last steps: the record says so on the disk too, so the next start does not end it again.
    const log = new AuditLog(w.f.dataDir);
    const append = log.append.bind(log);
    log.append = (e) => {
      if (e.kind === "job.end") throw new Error("disk full");
      return append(e);
    };
    const b = w.make([(t) => (t.write("a.txt", "two\n"), done())], { onEnd, audit: log });
    expect(await over(b.jobs, (await b.jobs.start(order(w.root))).id)).toMatchObject({ state: "failed", reason: "internal", detail: "disk full" });
    expect(said).toEqual(["needs_you", "failed"]);
    expect(w.make([() => done()]).jobs.cutOff).toEqual([]);
  });
});

describe.concurrent("starting Claude", () => {
  it("is tried again once when the self-test fails, before anything was sent", async () => {
    const w = world();
    w.f.behave({ run: { code: 23526, times: 1, match: "claude.exe" } });
    const a = w.make([(t) => (t.write("a.txt", "two\n"), done())]);
    const { id } = await a.jobs.start(order(w.root));
    expect((await over(a.jobs, id)).state).toBe("done");
    expect(a.ai.sent.length).toBe(1);

    w.f.behave({ run: { code: 23526, match: "claude.exe" } });
    const b = w.make([() => done()]);
    const second = await b.jobs.start(order(w.root));
    expect(await over(b.jobs, second.id)).toMatchObject({ state: "failed", reason: "wall" });
    expect(b.ai.sent).toEqual([]);
  });

  it("sends nothing to a Claude that was not started through the sandbox", async () => {
    const w = world();
    const { jobs, ai } = w.make([() => done()], { spawn: false });
    const { id } = await jobs.start(order(w.root));
    expect(await over(jobs, id)).toMatchObject({ state: "failed", reason: "internal", detail: "Claude was not started through the sandbox" });
    expect(ai.sent).toEqual([]);
  });
});

describe.concurrent("one job at a time", () => {
  const freePort = () => new Promise<number>((ok) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => ok(port));
    });
  });

  it("in this core", async () => {
    const w = world();
    const { jobs } = w.make([() => new Promise<string>(() => {})]);
    const first = jobs.start(order(w.root));
    expect(await refusal(jobs.start(order(w.root)))).toEqual(["busy"]);
    const { id } = await first;
    expect((await jobs.check(w.root)).problems.map((p) => p.code)).toEqual(["busy"]);
    expect(await refusal(jobs.discard(id))).toEqual(["busy"]);
    jobs.stop(id);
    await over(jobs, id);
    expect((await jobs.check(w.root)).ready).toBe(true);
  });

  it("on this PC: another core's job is left alone, a process left in the sandbox is not", async () => {
    const w = world();
    const port = await freePort();
    const { jobs } = w.make([(t) => (t.write("a.txt", "two\n"), done())], { port });
    const listen = ["-e", `require('net').createServer().listen(${port},'127.0.0.1',()=>console.log('up'));setInterval(()=>{},1000)`];

    const other = spawn(process.execPath, listen, { stdio: ["ignore", "pipe", "ignore"] });
    await new Promise((r) => other.stdout.once("data", r));
    mkdirSync(path.join(w.f.base, "user"), { recursive: true });
    writeFileSync(path.join(w.f.base, "user", "job.json"), JSON.stringify({ pid: other.pid }));
    expect(await refusal(jobs.start(order(w.root)))).toEqual(["busy"]);
    expect(w.f.calls().map((c) => c.what), "stop would have killed its job").not.toContain("stop");
    other.kill();
    await new Promise((r) => other.once("exit", r));

    // The core of that note is gone, but something in the sandbox holds the port. Not `other.pid`: Windows gives the id of
    // a process that ended to a new one within seconds while the other tests start theirs, and the note then names a living one.
    writeFileSync(path.join(w.f.base, "user", "job.json"), JSON.stringify({ pid: 2 ** 31 - 4 }));
    const left = w.f.sandbox.start([process.execPath, ...listen]);
    await new Promise((r) => left.stdout!.once("data", r));
    const { id } = await jobs.start(order(w.root));
    expect((await over(jobs, id)).state).toBe("done");
  });
});

describe.concurrent("before a job starts", () => {
  const codes = async (jobs: Jobs, root: string) => (await jobs.check(root)).problems.map((p) => p.code);

  it("says what is in the way", async () => {
    const w = world({ files: { ".claude/settings.json": '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"x"}]}]}}' } });
    const { jobs } = w.make([() => done()]);
    expect(await codes(jobs, w.root)).toEqual(["config_unapproved"]);
    expect(await refusal(jobs.start(order(w.root)))).toEqual(["config_unapproved"]);
    await new RepoApprovals(w.f.dataDir).approve(w.root, (await scanRepoConfig(w.root)).hash);
    writeFileSync(path.join(w.root, "a.txt"), "changed\n");
    expect(await jobs.check(w.root)).toMatchObject({ ready: true, uncommitted: 1, checks: "none", base: git(w.root, "rev-parse", "HEAD") });
    writeFileSync(path.join(w.root, ".claude", "settings.json"), '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"x"}]}]} }');
    expect(await codes(jobs, w.root)).toEqual(["config_changed"]);
    expect(await codes(jobs, w.f.base)).toEqual(["not_git"]);
    w.f.behave({ status: { state: "broken", problems: ["drive E: is open"] } });
    expect((await jobs.check(w.root)).problems[0]).toEqual({ code: "sandbox_broken", message: "drive E: is open" });
    expect(w.f.calls().every((c) => c.what === "status"), "nothing was started").toBe(true);
  });

  it("refuses check commands it cannot read, and leaves the sandbox free", async () => {
    const w = world({ files: { ".silence/verify.yaml": "rules: [" } });
    const { jobs } = w.make([(t) => (t.write("a.txt", "two\n"), done())]);
    expect(await refusal(jobs.start(order(w.root)))).toEqual(["verify_broken"]);
    writeFileSync(path.join(w.root, ".silence", "verify.yaml"), "rules: []\n");
    git(w.root, "commit", "-q", "-a", "-m", "fix");
    const { id } = await jobs.start(order(w.root));
    expect(await over(jobs, id)).toMatchObject({ state: "done", checks: { state: "unchecked" } });
  });
});
