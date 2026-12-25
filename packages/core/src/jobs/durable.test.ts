// Away jobs through nights without anybody (T-280.4): the usage limit, restarts, what waits for the user, the budgets, and
// what goes by itself afterwards. Fake sandbox, scripted Claude, a clock that moves only when the test says so.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CONVERSATION, done, fakeClock, git, order, OUTAGE, over, REFUSED, refusal, report, until, world, type AiTurn } from "./jobs.testkit.js";
import { DISK_LOW, DISK_MAX, type Jobs, KEEP_MS, RETRY_MS, TOTAL_MS, WAIT_MS } from "./runner.js";
import type { JobRecord } from "./types.js";

vi.setConfig({ testTimeout: 150_000 });

const HOUR = 60 * 60_000;
const forever = () => new Promise<string>(() => {});
type World = ReturnType<typeof world>;
const file = (w: World, id: string) => path.join(w.f.dataDir, "jobs", id, "job.json");
const onDisk = (w: World, id: string) => JSON.parse(readFileSync(file(w, id), "utf8")) as JobRecord;
const change = (w: World, id: string, to: Partial<Record<keyof JobRecord, unknown>>) => writeFileSync(file(w, id), JSON.stringify({ ...onDisk(w, id), ...to }));
const result = (w: World, id: string, name = "a.txt") => git(w.root, "show", `refs/silence/jobs/${id}:${name}`);
const programs = (w: World) => readdirSync(path.join(w.f.root, "pids"));
const inside = (w: World) => readdirSync(path.join(w.f.root, "tmp"));
const waits = (jobs: Jobs) => until(() => jobs.list()[0]?.step === "waiting" && jobs.list()[0]?.wait !== undefined);
/** What Claude keeps in its home for the next time; the fake one cannot go on without it. */
const remembers = (w: World) => existsSync(path.join(w.f.root, "home", "conversation"));

describe.concurrent("out of quota", () => {
  it("waits until the limit is back and goes on in the same conversation", async () => {
    const w = world();
    const clock = fakeClock();
    const back = clock.now() + 3 * HOUR;
    const { jobs, ai } = w.make([(t) => (t.write("a.txt", "half\n"), { words: "limit reached", quota: true, resetsAt: back }), (t) => (t.write("b.txt", "rest\n"), done())], { clock });
    const { id } = await jobs.start(order(w.root));
    await waits(jobs);
    expect(jobs.list()[0]).toMatchObject({ state: "running", step: "waiting", wait: { until: new Date(back).toISOString(), retry_at: new Date(back + 60_000).toISOString() } });
    expect(jobs.active, "quitting asks").toBe(1);
    await until(() => clock.waiting() > 0);
    expect(programs(w), "nothing of it runs while it waits").toEqual([]);
    await clock.pass(3 * HOUR);
    expect(jobs.list()[0]!.step).toBe("waiting");
    expect(ai.sent.length).toBe(1);
    await clock.pass(60_000);
    const job = await over(jobs, id);
    expect(job).toMatchObject({ state: "done", in_sandbox: false, result: { finished: true }, waited_ms: 3 * HOUR + 60_000 });
    expect(job.wait).toBeUndefined();
    expect(job.worked_ms, "waiting is no work").toBeLessThan(60_000);
    expect(ai.seen.resumed).toEqual([undefined, CONVERSATION]);
    expect(ai.sent[1]).toContain("the usage limit was reached");
    expect(result(w, id)).toBe("half");
    expect(result(w, id, "b.txt")).toBe("rest");
    const cleans = w.f.calls().filter((c) => c.what === "clean").length;
    expect(cleans, "only at both ends").toBe(2);
  });

  it("tries every hour when Claude does not say, pauses after 8 hours, and goes on when the user says so", async () => {
    const w = world();
    const clock = fakeClock();
    const ended: string[] = [];
    let limit = true;
    const { jobs, ai } = w.make([(t) => (t.write("a.txt", "half\n"), limit ? { words: "limit", quota: true } : done())], { clock, onEnd: (s) => ended.push(s) });
    const { id } = await jobs.start(order(w.root));
    for (let hour = 1; hour <= WAIT_MS / RETRY_MS; hour++) {
      await waits(jobs);
      expect(ai.sent.length).toBe(hour);
      expect(jobs.list()[0]!.wait!.until).toBeUndefined();
      await until(() => clock.waiting() > 0);
      await clock.pass(RETRY_MS);
      await until(() => ai.sent.length === hour + 1);
    }
    const job = await over(jobs, id);
    expect(job).toMatchObject({ state: "needs_you", reason: "quota", paused: true, in_sandbox: true, result: { finished: false } });
    expect(ended).toEqual(["needs_you"]);
    expect(result(w, id), "what there is came out").toBe("half");
    expect(remembers(w)).toBe(true);
    expect(programs(w)).toEqual([]);
    expect(jobs.active).toBe(0);
    expect(existsSync(path.join(w.f.base, "user", "job.json"))).toBe(false);

    // It keeps the sandbox: no other job would leave its conversation alone.
    expect(await jobs.check(w.root)).toMatchObject({ ready: false, job: id, problems: [{ code: "busy", message: expect.stringContaining("waits for you") as string }] });
    expect(await refusal(jobs.start(order(w.root)))).toEqual(["busy"]);
    await jobs.recover();
    expect(remembers(w)).toBe(true);

    limit = false;
    await jobs.resume(id);
    const end = await over(jobs, id);
    expect(end).toMatchObject({ state: "done", result: { finished: true }, in_sandbox: false });
    for (const k of ["paused", "reason", "waited_ms"] as const) expect(end[k], k).toBeUndefined();
    expect(ai.seen.resumed.at(-1)).toBe(CONVERSATION);
    expect(inside(w)).toEqual([]);
    expect(remembers(w)).toBe(false);
    await expect(jobs.resume(id)).rejects.toThrow("cannot go on");
  });

  it("asks every hour all the same when the limit comes back later than it may wait", async () => {
    const w = world();
    const clock = fakeClock();
    const back = clock.now() + 60 * HOUR;
    let turn = 0;
    const { jobs } = w.make([(t) => (t.write("a.txt", "two\n"), ++turn === 1 ? { words: "limit", quota: true, resetsAt: back } : done())], { clock });
    const { id } = await jobs.start(order(w.root));
    await waits(jobs);
    expect(jobs.list()[0]!.wait).toMatchObject({ until: new Date(back).toISOString(), retry_at: new Date(clock.now() + HOUR).toISOString() });
    await until(() => clock.waiting() > 0);
    await clock.pass(HOUR);
    expect((await over(jobs, id)).state, "somebody bought more").toBe("done");
  });

  it("sees a limit that Claude calls a finished turn, and none in a turn that said it is done", async () => {
    const w = world();
    const clock = fakeClock();
    let turn = 0;
    const { jobs, ai } = w.make([(t) => (t.write("a.txt", "two\n"), ++turn === 1 ? { words: "usage limit reached", error: "billing_error" } : { words: done(), quota: true })], { clock });
    const { id } = await jobs.start(order(w.root));
    await waits(jobs);
    await until(() => clock.waiting() > 0);
    await clock.pass(HOUR);
    expect(await over(jobs, id)).toMatchObject({ state: "done", result: { finished: true }, waited_ms: HOUR });
    expect(ai.sent.length).toBe(2);
  });

  it("can be stopped, or thrown away, while it waits", async () => {
    for (const how of ["stop", "discard"] as const) {
      const w = world();
      const clock = fakeClock();
      const { jobs } = w.make([(t) => (t.write("a.txt", "half\n"), { quota: true })], { clock });
      const { id } = await jobs.start(order(w.root));
      await waits(jobs);
      await until(() => clock.waiting() > 0);
      if (how === "stop") {
        expect(await jobs.stop(id)).toEqual({ stopping: true });
        expect(await over(jobs, id)).toMatchObject({ state: "stopped", reason: "user", in_sandbox: false, result: { finished: false } });
        expect(result(w, id)).toBe("half");
      } else {
        expect(await jobs.discard(id)).toEqual({});
        expect(jobs.list()).toEqual([]);
        expect(git(w.root, "for-each-ref", "refs/silence")).toBe("");
        expect(existsSync(path.dirname(file(w, id)))).toBe(false);
      }
      expect([programs(w), inside(w), remembers(w)], how).toEqual([[], [], false]);
      expect((await jobs.check(w.root)).ready).toBe(true);
    }
  });
});

describe.concurrent("no way to Claude (T-280.11)", () => {
  const QUARTER = HOUR / 4;
  const diskFree = async () => 1e12;
  const next = async (clock: ReturnType<typeof fakeClock>, jobs: Jobs, ms = QUARTER) => {
    await waits(jobs);
    await until(() => clock.waiting() > 0);
    await clock.pass(ms);
  };
  /** A command that runs this long. */
  const command = (t: AiTurn, during?: () => Promise<unknown>) => t.tool("Bash", { command: "pnpm test" }, during);

  it("a network that comes back: tries every 15 minutes and goes on in the same conversation", async () => {
    const w = world();
    const clock = fakeClock();
    let turn = 0;
    const { jobs, ai } = w.make([(t) => (++turn === 1 ? (t.write("a.txt", "half\n"), OUTAGE.network) : turn === 2 ? OUTAGE.network : (t.write("b.txt", "rest\n"), done()))], { clock });
    const { id } = await jobs.start(order(w.root));
    await waits(jobs);
    expect(jobs.list()[0]).toMatchObject({ state: "running", wait: { why: "network", retry_at: new Date(clock.now() + QUARTER).toISOString() } });
    await until(() => clock.waiting() > 0);
    expect(programs(w), "nothing of it runs while it waits").toEqual([]);
    const steps: string[] = [];
    jobs.list((_m, p) => void steps.push(((p as { job: { step: string; wait?: unknown } }).job.wait ? "wait " : "") + (p as { job: { step: string } }).job.step));
    await clock.pass(QUARTER);
    await until(() => ai.sent.length === 2);
    expect(steps[0], "it does not say that it waits while it tries").toBe("preparing");
    await next(clock, jobs);
    const job = await over(jobs, id);
    expect(job).toMatchObject({ state: "done", in_sandbox: false, result: { finished: true }, waited_ms: 2 * QUARTER });
    expect(job.wait).toBeUndefined();
    expect(ai.seen.resumed).toEqual([undefined, CONVERSATION, CONVERSATION]);
    expect(ai.sent[1]).toContain("Claude could not be reached");
    expect([result(w, id), result(w, id, "b.txt")]).toEqual(["half", "rest"]);
    const { events } = await jobs.get(id);
    expect(events.filter((e) => e.kind === "problem" && e.text.includes("ECONNRESET"))).toHaveLength(2);
    expect(events.some((e) => e.kind === "say" && e.text.includes("API Error")), "not the AI's words").toBe(false);
  });

  it("one that does not: pauses after 8 hours with the tries in them, and goes on when the user says so", async () => {
    const w = world();
    const clock = fakeClock();
    let down = true;
    // Claude's own tries take their time, too.
    const { jobs, ai } = w.make([async (t) => (t.write("a.txt", "half\n"), down ? (await clock.pass(7 * QUARTER), OUTAGE.network) : done())], { clock, diskFree });
    const start = clock.now();
    const { id } = await jobs.start(order(w.root));
    for (let n = 1; n <= 4; n++) {
      await next(clock, jobs);
      await until(() => ai.sent.length === n + 1 || jobs.list()[0]!.state !== "running");
    }
    const job = await over(jobs, id);
    expect(job).toMatchObject({ state: "needs_you", reason: "network", paused: true, in_sandbox: true, result: { finished: false } });
    expect(job.worked_ms, "none of it was work").toBe(0);
    expect(clock.now() - start).toBeLessThanOrEqual(10 * HOUR);
    expect(result(w, id)).toBe("half");
    expect([remembers(w), programs(w)]).toEqual([true, []]);
    down = false;
    await jobs.resume(id);
    expect(await over(jobs, id)).toMatchObject({ state: "done", result: { finished: true } });
    expect(ai.seen.resumed.at(-1)).toBe(CONVERSATION);
    expect(ai.sent.at(-1)).toContain("Claude could not be reached");
  });

  it("an overloaded Claude, or one that does not answer: says so, and goes on", async () => {
    for (const how of ["overloaded", "silent"] as const) {
      const w = world();
      const clock = fakeClock();
      let turn = 0;
      const { jobs } = w.make([(t) => (t.write("a.txt", "two\n"), ++turn === 1 ? OUTAGE[how] : done())], { clock });
      const { id } = await jobs.start(order(w.root));
      await waits(jobs);
      expect(jobs.list()[0]!.wait, how).toMatchObject({ why: "overloaded" });
      await next(clock, jobs);
      expect((await over(jobs, id)).state).toBe("done");
    }
  });

  it("a request the API refused is asked once more, not waited for (T-307)", async () => {
    const w = world();
    let turn = 0;
    const { jobs, ai } = w.make([(t) => (t.write("a.txt", "two\n"), ++turn === 1 ? REFUSED : done())]);
    const { id } = await jobs.start(order(w.root));
    expect(await over(jobs, id)).toMatchObject({ state: "done", result: { finished: true } });
    expect(ai.sent).toHaveLength(2);
    const { events } = await jobs.get(id);
    expect(events.some((e) => e.kind === "problem" && e.text.includes("400 messages"))).toBe(true);
    expect(events.filter((e) => e.kind === "say" && !e.text.trim())).toEqual([]);
    // It refuses again: the job says what Claude said.
    const w2 = world();
    const { jobs: other } = w2.make([() => REFUSED]);
    const { id: second } = await other.start(order(w2.root));
    expect(await over(other, second)).toMatchObject({ state: "needs_you", reason: "no_report", summary: expect.stringContaining("400 messages: something is wrong") as string });
  });

  it("shares the 8 hours with the usage limit, and names what was last", async () => {
    const w = world();
    const clock = fakeClock();
    let turn = 0;
    const { jobs } = w.make([() => (++turn === 1 ? { quota: true, resetsAt: clock.now() + 7.75 * HOUR } : OUTAGE.overloaded)], { clock });
    const { id } = await jobs.start(order(w.root));
    await waits(jobs);
    expect(jobs.list()[0]!.wait!.why, "the limit").toBeUndefined();
    await next(clock, jobs, 7.75 * HOUR + 60_000);
    await until(() => jobs.list()[0]!.wait?.why === "overloaded");
    await next(clock, jobs, QUARTER - 60_000);
    expect(await over(jobs, id)).toMatchObject({ state: "needs_you", reason: "overloaded", paused: true, waited_ms: WAIT_MS });
  });

  it("does not use up the 4 hours of work, also when the first failure takes an hour, in a subagent, or while the PC sleeps", async () => {
    for (const how of ["plain", "subagent", "sleep"] as const) {
      const w = world();
      const clock = fakeClock();
      let turn = 0;
      const { jobs } = w.make(
        [
          async (t) => {
            t.write("a.txt", "two\n");
            if (++turn > 1) return command(t).then(() => done());
            expect(await command(t, () => clock.pass(3.5 * HOUR))).toBeNull();
            if (how === "subagent") void t.tool("Task", { description: "look", prompt: "look", subagent_type: "general-purpose" }, forever);
            if (how === "subagent") await new Promise((r) => setTimeout(r, 200));
            if (how === "sleep") clock.sleep(7 * HOUR);
            else await clock.pass(HOUR);
            return OUTAGE.network;
          },
        ],
        { clock, diskFree },
      );
      const { id } = await jobs.start(order(w.root));
      await waits(jobs);
      const spent = how === "sleep" ? 2 * 60_000 : HOUR;
      expect(onDisk(w, id), how).toMatchObject({ worked_ms: 3.5 * HOUR, waited_ms: spent });
      await next(clock, jobs);
      expect(await over(jobs, id), how).toMatchObject({ state: "done", waited_ms: spent + QUARTER });
    }
  });

  it("a restart in the middle of a try: that time was no work either", async () => {
    const w = world();
    const clock = fakeClock();
    let silent = false;
    const a = w.make([async (t) => (t.write("a.txt", "half\n"), await command(t, () => clock.pass(3.5 * HOUR)), (silent = true), forever())], { clock, diskFree });
    const { id } = await a.jobs.start(order(w.root));
    await until(() => silent);
    await clock.pass(HOUR);
    expect(a.jobs.list()[0]!.state, "4 hours are over, but Claude owes an answer").toBe("running");
    await a.jobs.shutdown();
    const b = w.make([async (t) => (await command(t, () => clock.pass(5 * 60_000)), done())], { clock, diskFree });
    await b.jobs.recover();
    expect(await over(b.jobs, id)).toMatchObject({ state: "done", waited_ms: HOUR, worked_ms: 3.5 * HOUR + 5 * 60_000 });
  });

  it("while it waits: a restart goes on waiting", async () => {
    const w = world();
    const clock = fakeClock();
    const a = w.make([(t) => (t.write("a.txt", "two\n"), OUTAGE.network)], { clock });
    const { id } = await a.jobs.start(order(w.root));
    await waits(a.jobs);
    await until(() => clock.waiting() > 0);
    await a.jobs.shutdown();
    const b = w.make([() => done()], { clock });
    await b.jobs.recover();
    await until(() => b.jobs.list()[0]!.step === "waiting" && clock.waiting() > 1);
    expect(b.jobs.list()[0]!.wait).toMatchObject({ why: "network" });
    expect(b.ai.sent).toEqual([]);
    await clock.pass(QUARTER);
    expect((await over(b.jobs, id)).state).toBe("done");
  });

  it("checks that failed because the network was gone do not end the job", async () => {
    const w = world({ verify: "if (-not (Test-Path up.txt)) { Write-Output ENOTFOUND; exit 1 }" });
    const clock = fakeClock();
    let turn = 0;
    const { jobs, ai } = w.make([(t) => (t.write("a.txt", "two\n"), ++turn === 2 ? OUTAGE.network : (turn === 3 && t.write("up.txt", "x"), done()))], { clock });
    const { id } = await jobs.start(order(w.root));
    await next(clock, jobs);
    expect(await over(jobs, id)).toMatchObject({ state: "done", checks: { state: "passed" } });
    expect(ai.sent[1]).toContain("ENOTFOUND");
    expect(ai.sent[2]).toContain("Claude could not be reached");
  });

  it("a cut Claude recovers from does not cost the report", async () => {
    const w = world();
    const { jobs, ai } = w.make([(t) => (t.write("a.txt", "two\n"), { words: done(), replayed: 'Did it.\n```json\n{"state": "do' })]);
    const { id } = await jobs.start(order(w.root));
    expect((await over(jobs, id)).state).toBe("done");
    expect(ai.sent).toHaveLength(1);
  });
});

describe.concurrent("a restart", () => {
  /** A job whose core is gone in the middle of a turn; `crash`: without a word, the disk is as it was in that moment. */
  async function cut(w: World, clock = fakeClock(), crash = false) {
    let working = false;
    const a = w.make([(t) => (t.write("a.txt", "half\n"), (working = true), forever())], { clock });
    const { id } = await a.jobs.start(order(w.root));
    await until(() => working);
    const before = readFileSync(file(w, id), "utf8");
    const t0 = Date.now();
    await a.jobs.shutdown();
    expect(Date.now() - t0, "Studio waits 3 s").toBeLessThan(2000);
    expect(await refusal(a.jobs.start(order(w.root)))).toEqual(["busy"]);
    if (crash) {
      writeFileSync(file(w, id), before);
      writeFileSync(path.join(w.f.base, "user", "job.json"), JSON.stringify({ pid: 2 ** 31 - 4 }));
    } else expect(onDisk(w, id)).toMatchObject({ closed: true });
    return { id, clock };
  }

  it("goes on by itself once, with the files brought out first; the second time it waits for the user", async () => {
    const w = world();
    const { id, clock } = await cut(w, fakeClock(), true);
    let working = false;
    const b = w.make([(t) => (expect(existsSync(path.join(t.repo, "a.txt"))).toBe(true), expect(result(w, id)).toBe("half"), t.write("a.txt", "more\n"), (working = true), forever())], { clock });
    expect(b.jobs.list()[0], "the PC stays awake for it from the start").toMatchObject({ id, state: "running" });
    expect(b.jobs.cutOff, "no news for the phone").toEqual([]);
    const going = b.jobs.recover();
    expect(b.jobs.active).toBe(1);
    expect(await refusal(b.jobs.start(order(w.root)))).toEqual(["busy"]);
    await going;
    await until(() => working);
    expect(b.ai.seen.resumed).toEqual([CONVERSATION]);
    expect(b.ai.sent[0]).toContain("restarted");
    await b.jobs.shutdown();

    // Not closed by the user this time: the core died.
    change(w, id, { closed: undefined });
    const c = w.make([() => done()], { clock });
    expect(c.jobs.cutOff).toEqual(["needs_you"]);
    expect(c.jobs.list()[0]).toMatchObject({ state: "needs_you", reason: "core_stopped", paused: true });
    await c.jobs.recover();
    expect(result(w, id), "collected all the same").toBe("more");
    expect(remembers(w)).toBe(true);
    expect(c.ai.sent).toEqual([]);
    expect(c.jobs.list()[0]!.rescuing).toBeUndefined();
    const calls = w.f.calls().length;
    const d = w.make([() => done()], { clock });
    await d.jobs.recover();
    expect(w.f.calls().length, "it only waits").toBe(calls);

    await d.jobs.resume(id);
    expect(await over(d.jobs, id)).toMatchObject({ state: "done", result: { finished: true } });
    expect(result(w, id)).toBe("more");
    expect(inside(w)).toEqual([]);
  });

  it("while it waits for the limit: it goes on waiting, until the same time", async () => {
    const w = world();
    const clock = fakeClock();
    const back = clock.now() + 2 * HOUR;
    const a = w.make([(t) => (t.write("a.txt", "two\n"), { quota: true, resetsAt: back })], { clock });
    const { id } = await a.jobs.start(order(w.root));
    await waits(a.jobs);
    await until(() => clock.waiting() > 0);
    await a.jobs.shutdown();
    expect(onDisk(w, id)).toMatchObject({ state: "running", wait: { until: new Date(back).toISOString() } });
    const b = w.make([() => done()], { clock });
    expect(b.jobs.list()[0]!.wait).toBeDefined();
    await b.jobs.recover();
    await until(() => b.jobs.list()[0]!.step === "waiting" && clock.waiting() > 1);
    expect(b.ai.sent).toEqual([]);
    await clock.pass(2 * HOUR + 60_000);
    expect(await over(b.jobs, id)).toMatchObject({ state: "done", waited_ms: 2 * HOUR + 60_000 });
  });

  it("right after Stop: the job does not go on, its files come out", async () => {
    const w = world();
    const clock = fakeClock();
    let working = false;
    const a = w.make([(t) => (t.write("a.txt", "half\n"), (working = true), forever())], { clock });
    const { id } = await a.jobs.start(order(w.root));
    await until(() => working);
    void a.jobs.stop(id);
    await a.jobs.shutdown();
    expect(onDisk(w, id)).toMatchObject({ state: "running", ending: { state: "stopped", reason: "user" } });
    const b = w.make([() => done()], { clock });
    expect(b.jobs.list()[0]).toMatchObject({ state: "stopped", reason: "user", in_sandbox: true });
    expect(b.jobs.cutOff).toEqual([]);
    const saving = b.jobs.recover();
    expect(b.jobs.list()[0]).toMatchObject({ rescuing: true });
    expect((await b.jobs.check(w.root)).problems).toEqual([{ code: "busy", message: "5ilence is taking the files of an earlier job out of the sandbox" }]);
    expect(b.jobs.active, "quitting stops no job").toBe(0);
    await saving;
    expect(b.jobs.list()[0]!.rescuing).toBeUndefined();
    expect(b.jobs.list()[0]).toMatchObject({ in_sandbox: false, result: { finished: false } });
    expect(result(w, id)).toBe("half");
    expect(b.ai.sent).toEqual([]);
    expect([programs(w), inside(w)]).toEqual([[], []]);
  });

  it("before the AI began: the job starts anew", async () => {
    const w = world();
    const { id, clock } = await cut(w);
    // As if the core went while the code was being copied in.
    rmSync(path.join(w.f.sandbox.repo, ".git", "HEAD"));
    change(w, id, { session: undefined, base: undefined, step: "copying" });
    const b = w.make([(t) => (t.write("a.txt", "two\n"), done())], { clock });
    await b.jobs.recover();
    expect(await over(b.jobs, id)).toMatchObject({ state: "done" });
    expect(b.ai.seen.resumed).toEqual([undefined]);
    expect(b.ai.sent[0]).toContain("Done when:");
    expect(result(w, id)).toBe("two");
  });

  it("with files but no conversation to go on in (a job of an older version): they come out, and it is over", async () => {
    const w = world();
    const { id, clock } = await cut(w);
    change(w, id, { session: undefined });
    const b = w.make([() => done()], { clock });
    await b.jobs.recover();
    expect(await over(b.jobs, id)).toMatchObject({ state: "interrupted", reason: "core_stopped", in_sandbox: false, result: { finished: false } });
    expect(b.ai.sent).toEqual([]);
    expect(result(w, id)).toBe("half");
  });

  it("loses nothing when going on fails, three times", async () => {
    const w = world();
    const { id, clock } = await cut(w);
    w.f.behave({ run: { code: 23526, match: "--resume" } });
    const b = w.make([() => done()], { clock });
    await b.jobs.recover();
    for (const n of [1, 2]) {
      await until(() => clock.waiting() > 1); // the sweep, and the next try
      expect(b.ai.seen.resumed.length, "each try asks the sandbox twice").toBe(2 * n);
      expect(b.jobs.list()[0]!.state).toBe("running");
      await clock.pass(5 * 60_000);
    }
    expect(await over(b.jobs, id)).toMatchObject({ state: "needs_you", reason: "wall", paused: true, in_sandbox: true, result: { finished: false }, detail: expect.stringContaining("unplug it") as string });
    expect(result(w, id)).toBe("half");
    expect(remembers(w)).toBe(true);
    // With the user there, it says so at once.
    await b.jobs.resume(id);
    expect(await over(b.jobs, id)).toMatchObject({ reason: "wall", paused: true });
    w.f.behave({});
    await b.jobs.resume(id);
    expect((await over(b.jobs, id)).state).toBe("done");
  });

  it("on a busy PC, that takes a second try", async () => {
    const w = world();
    const { id, clock } = await cut(w);
    w.f.behave({ stop: { code: 1, times: 1 } });
    const b = w.make([() => done()], { clock });
    await b.jobs.recover();
    await until(() => clock.waiting() > 1);
    expect(b.jobs.list()[0]).toMatchObject({ state: "running", step: "preparing" });
    expect((await b.jobs.get(id)).events.at(-1)!.text).toContain("trying again in 5 minutes: the sandbox failed: stop");
    await clock.pass(5 * 60_000);
    expect((await over(b.jobs, id)).state).toBe("done");
  });

  it("and another one before the core took the job up: that was not its one restart", async () => {
    const w = world();
    const { id, clock } = await cut(w);
    const b = w.make([() => done()], { clock });
    expect(onDisk(w, id).restarts).toBe(1);
    await b.jobs.shutdown();
    expect(onDisk(w, id)).toMatchObject({ state: "running", closed: true });
    expect(onDisk(w, id).restarts).toBeUndefined();
    const c = w.make([() => done()], { clock });
    await c.jobs.recover();
    expect((await over(c.jobs, id)).state).toBe("done");
  });

  it("waits for the user, not for nothing, when a new conversation cannot be opened either", async () => {
    const w = world();
    const { id, clock } = await cut(w);
    change(w, id, { restarts: 1 });
    rmSync(path.join(w.f.root, "home", "conversation"));
    const b = w.make([() => done()], { clock });
    await b.jobs.recover();
    // The old conversation is asked for, then the sandbox fails (twice: it is always tried again at once).
    w.f.behave({ run: { code: 23526, match: "--from-the-sdk", skip: 1, times: 2 } });
    await b.jobs.resume(id);
    expect(await over(b.jobs, id)).toMatchObject({ state: "needs_you", reason: "wall", paused: true, in_sandbox: true, session: CONVERSATION });
    await b.jobs.resume(id);
    expect((await over(b.jobs, id)).state).toBe("done");
    expect(b.ai.sent).toHaveLength(1);
    expect(b.ai.sent[0]).toContain("the work of an earlier session");
  });

  it("goes on in a new conversation when the old one is gone", async () => {
    const w = world();
    const { id, clock } = await cut(w);
    rmSync(path.join(w.f.root, "home", "conversation"));
    const b = w.make([(t) => (expect(readFileSync(path.join(t.repo, "a.txt"), "utf8")).toBe("half\n"), t.write("b.txt", "rest\n"), done())], { clock });
    await b.jobs.recover();
    expect(await over(b.jobs, id)).toMatchObject({ state: "done", session: CONVERSATION });
    expect(b.ai.seen.resumed).toEqual([CONVERSATION, undefined]);
    expect(b.ai.sent[0]).toContain("the work of an earlier session");
    expect(b.ai.sent[0]).toContain("Change a.txt");
    expect(result(w, id)).toBe("half");
  });

  it("in the middle of collecting: what git left there does not stop the next time", async () => {
    const w = world();
    const { id, clock } = await cut(w);
    writeFileSync(path.join(w.f.sandbox.job, "out.idx.lock"), "");
    mkdirSync(path.join(w.f.sandbox.repo, ".git", "refs", "silence"), { recursive: true });
    writeFileSync(path.join(w.f.sandbox.repo, ".git", "refs", "silence", "out.lock"), "");
    for (const ref of ["out-1", "final"]) writeFileSync(path.join(path.dirname(file(w, id)), "work.git", "refs", "heads", `${ref}.lock`), "");
    mkdirSync(path.join(w.root, ".git", "refs", "silence", "jobs"), { recursive: true });
    writeFileSync(path.join(w.root, ".git", "refs", "silence", "jobs", `${id}.lock`), "");
    change(w, id, { ending: { state: "needs_you", reason: "time" } });
    const b = w.make([() => done()], { clock });
    await b.jobs.recover();
    expect(b.jobs.list()[0]).toMatchObject({ state: "needs_you", reason: "time", in_sandbox: false });
    expect(result(w, id)).toBe("half");
  });

  it("after which the AI undoes its work: nothing is left to take", async () => {
    const w = world();
    const { id, clock } = await cut(w);
    const b = w.make([(t) => (expect(result(w, id)).toBe("half"), t.write("a.txt", "one\n"), done())], { clock });
    await b.jobs.recover();
    const job = await over(b.jobs, id);
    expect(job).toMatchObject({ state: "needs_you", reason: "nothing_changed" });
    expect(job.result).toBeUndefined();
    expect(git(w.root, "for-each-ref", "refs/silence")).toBe("");
  });

  it("with the project's folder gone: it waits, and goes on when the folder is back", async () => {
    const w = world();
    const { id, clock } = await cut(w);
    renameSync(w.root, `${w.root}-moved`);
    const b = w.make([() => done()], { clock });
    await b.jobs.recover();
    expect(b.jobs.list()[0]).toMatchObject({ state: "needs_you", reason: "core_stopped", paused: true, detail: expect.stringContaining("not there any more") as string });
    expect(await refusal(b.jobs.resume(id))).toEqual(["not_git"]);
    renameSync(`${w.root}-moved`, w.root);
    await b.jobs.resume(id);
    expect((await over(b.jobs, id)).state).toBe("done");
    expect(result(w, id)).toBe("half");
  });

  it("whatever the record says: what becomes of it", () => {
    const w = world();
    const at = "2026-12-24T20:00:00.000Z";
    const base = { v: 1, root: w.root, project: "p", title: "t", goal: "g", criteria: [], state: "running", step: "working", created_at: at, refused: 0, usage: { input: 0, output: 0, usd: 0 }, base: "x", in_sandbox: true, session: CONVERSATION };
    const res = (finished: boolean) => ({ ref: "r", commit: "c", files: [], ignored: [], finished });
    const after = (over: Record<string, unknown>, off = false) => {
      const dir = path.join(w.f.dataDir, "jobs");
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(path.join(dir, "j1"), { recursive: true });
      writeFileSync(file(w, "j1"), JSON.stringify({ id: "j1", ...base, ...over }));
      const { jobs } = w.make([() => done()], off ? { off } : {});
      const { state, reason, paused, in_sandbox } = jobs.list()[0]!;
      expect(onDisk(w, "j1"), "said and written").toMatchObject({ state, ...(in_sandbox === undefined ? {} : { in_sandbox }) });
      return [state, reason, paused, in_sandbox, jobs.cutOff];
    };
    const wait = { since: at, retry_at: at };
    expect(after({})).toEqual(["running", undefined, undefined, true, []]);
    expect(after({ wait, step: "waiting" })).toEqual(["running", undefined, undefined, true, []]);
    expect(after({ result: res(false) })).toEqual(["running", undefined, undefined, true, []]);
    expect(after({ restarts: 1 })).toEqual(["needs_you", "core_stopped", true, true, ["needs_you"]]);
    expect(after({ restarts: 1, closed: true })).toEqual(["needs_you", "core_stopped", true, true, []]);
    // Its commit is out: what the checks left in the sandbox must not be collected over it.
    expect(after({ result: res(true) })).toEqual(["done", undefined, undefined, false, ["done"]]);
    expect(onDisk(w, "j1").uncleaned).toBe(true);
    expect(after({ ending: { state: "stopped", reason: "user" } })).toEqual(["stopped", "user", undefined, true, []]);
    expect(after({ ending: { state: "needs_you", reason: "quota", paused: true } })).toEqual(["needs_you", "quota", true, true, ["needs_you"]]);
    expect(after({ session: undefined, in_sandbox: undefined, base: undefined, step: "preparing" })).toEqual(["running", undefined, undefined, undefined, []]);
    // The disk has the text without its secret, and no conversation knows it.
    expect(after({ session: undefined, goal: "use [REDACTED]" })).toEqual(["interrupted", "core_stopped", undefined, true, ["interrupted"]]);
    expect(after({ goal: "use [REDACTED]" })[0]).toBe("running");
    expect(after({}, true)).toEqual(["interrupted", "core_stopped", undefined, true, ["interrupted"]]);
    // The power went while the record was written.
    after({});
    renameSync(file(w, "j1"), `${file(w, "j1")}.new`);
    writeFileSync(file(w, "j1"), "\0".repeat(200));
    expect(w.make([() => done()]).jobs.list()).toHaveLength(1);
  });

  it("in a core without the sandbox: nothing is touched", async () => {
    const w = world();
    const { id, clock } = await cut(w);
    const calls = w.f.calls().length;
    const b = w.make([() => done()], { clock, off: true });
    await b.jobs.recover();
    expect(b.jobs.list()[0]).toMatchObject({ id, state: "interrupted", reason: "core_stopped", in_sandbox: true });
    expect(w.f.calls().length).toBe(calls);
  });
});

describe.concurrent("a job that waits for the user", () => {
  async function signedOut(w: World, clock = fakeClock()) {
    let out = true;
    const m = w.make([(t: AiTurn) => (t.write("a.txt", "half\n"), out ? { words: "Please run /login", error: "authentication_failed" } : done())], { clock });
    const { id } = await m.jobs.start(order(w.root));
    expect(await over(m.jobs, id)).toMatchObject({ state: "needs_you", reason: "auth", paused: true, result: { finished: false } });
    return { ...m, id, clock, signIn: () => (out = false) };
  }

  it("goes on after a new sign-in", async () => {
    const w = world();
    const { jobs, ai, id, signIn } = await signedOut(w);
    await jobs.resume(id);
    expect(await over(jobs, id), "still signed out: it waits again").toMatchObject({ state: "needs_you", reason: "auth", paused: true });
    signIn();
    await jobs.resume(id);
    expect(await over(jobs, id)).toMatchObject({ state: "done" });
    expect(ai.sent[1]).toContain("sign-in");
    expect(ai.seen.resumed).toEqual([undefined, CONVERSATION, CONVERSATION]);
  });

  it("can be ended, which frees the sandbox and keeps the result", async () => {
    const w = world();
    const { jobs, id } = await signedOut(w);
    expect(onDisk(w, id).detail, "nothing about the user's own Claude").toBeUndefined();
    // No moment on the disk in which it is paused but has no files any more.
    const seen: string[] = [];
    jobs.list(() => void seen.push(`${String(onDisk(w, id).paused)} ${String(onDisk(w, id).in_sandbox)}`));
    expect(await jobs.stop(id)).toEqual({ stopping: true });
    expect(seen).toContain("undefined false");
    expect(seen).not.toContain("true false");
    const job = jobs.list()[0]!;
    expect(job).toMatchObject({ state: "stopped", reason: "user", in_sandbox: false, result: { finished: false } });
    expect(job.paused).toBeUndefined();
    expect(result(w, id)).toBe("half");
    expect([inside(w), remembers(w)]).toEqual([[], false]);
    expect((await jobs.check(w.root)).ready).toBe(true);
  });

  it("can be thrown away, and nothing of it stays", async () => {
    const w = world();
    const { jobs, id } = await signedOut(w);
    expect(await jobs.discard(id)).toEqual({});
    expect([programs(w), inside(w), remembers(w)]).toEqual([[], [], false]);
    expect(git(w.root, "for-each-ref", "refs/silence")).toBe("");
    expect(existsSync(path.dirname(file(w, id)))).toBe(false);
  });

  it("never takes files of another job for its own", async () => {
    const w = world();
    const { jobs, id } = await signedOut(w);
    // As if another core had emptied the sandbox and started a job on the same commit there.
    writeFileSync(path.join(w.f.sandbox.repo, ".git", "5ilence-job"), "20261224-0000-abcd\n");
    writeFileSync(path.join(w.f.sandbox.repo, "a.txt"), "of another job\n");
    change(w, id, { collected: undefined });
    const b = w.make([() => done()]);
    await b.jobs.recover();
    expect(result(w, id)).toBe("half");
    expect((await b.jobs.get(id)).events.at(-1)!.text).toContain("does not hold the files of this job");
    await jobs.shutdown();
  });

  it("keeps the sandbox from a second Studio on this PC, whose data are elsewhere", async () => {
    const w = world();
    const { jobs, id } = await signedOut(w);
    const elsewhere = path.join(w.f.base, "core-2");
    mkdirSync(elsewhere);
    const b = w.make([(t) => (t.write("a.txt", "two\n"), done())], { dataDir: elsewhere });
    expect((await b.jobs.check(w.root)).problems).toEqual([{ code: "busy", message: expect.stringContaining(`"Change a.txt" of another 5ilence`) as string }]);
    const calls = w.f.calls().filter((c) => c.what !== "status").length;
    expect(await refusal(b.jobs.start(order(w.root)))).toEqual(["busy"]);
    expect(w.f.calls().filter((c) => c.what !== "status").length, "nothing was stopped or emptied").toBe(calls);
    expect(remembers(w)).toBe(true);
    // Ended over there: free for everybody.
    await jobs.stop(id);
    const { id: mine } = await b.jobs.start(order(w.root));
    expect((await over(b.jobs, mine)).state).toBe("done");
    expect(existsSync(path.join(w.f.base, "user", "held.json"))).toBe(false);
  });
});

describe.concurrent("the budgets", () => {
  it("four hours of work, over waits and restarts", async () => {
    const w = world();
    const clock = fakeClock();
    let turn = 0;
    // Working is a command that runs: an answer Claude owes may be an outage.
    const works = (t: AiTurn) => t.tool("Bash", { command: "pnpm test" }, forever).then(String);
    const a = w.make([(t) => (t.write("a.txt", "half\n"), ++turn, turn === 1 ? { quota: true } : works(t))], { clock, diskFree: async () => 1e12 });
    const { id } = await a.jobs.start(order(w.root));
    await waits(a.jobs);
    await until(() => clock.waiting() > 0);
    await clock.pass(HOUR);
    await until(() => turn === 2);
    await clock.pass(3 * HOUR);
    expect(onDisk(w, id).worked_ms, "noted for a power cut").toBe(3 * HOUR);
    await a.jobs.shutdown();
    let going = false;
    const b = w.make([(t) => ((going = true), works(t))], { clock, diskFree: async () => 1e12 });
    await b.jobs.recover();
    await until(() => going);
    await clock.pass(HOUR - 60_000);
    expect(b.jobs.list()[0]!.state).toBe("running");
    await clock.pass(60_000);
    const job = await over(b.jobs, id);
    expect(job).toMatchObject({ state: "needs_you", reason: "time", worked_ms: TOTAL_MS, in_sandbox: false, result: { finished: false } });
    expect(job.paused).toBeUndefined();
  });

  it("and two more at most for a Claude that owes an answer and never ends its turn", async () => {
    const w = world();
    const clock = fakeClock();
    let asked = false;
    const { jobs } = w.make([(t) => (t.write("a.txt", "half\n"), (asked = true), forever())], { clock, diskFree: async () => 1e12 });
    const { id } = await jobs.start(order(w.root));
    await until(() => asked);
    await clock.pass(TOTAL_MS + HOUR);
    expect(jobs.list()[0]!.state).toBe("running");
    await clock.pass(HOUR);
    expect(await over(jobs, id)).toMatchObject({ state: "needs_you", reason: "time", in_sandbox: false, result: { finished: false } });
  });

  it("packages of earlier jobs, also after a restart, and they go before a full drive ends a job", async () => {
    const w = world();
    const clock = fakeClock();
    const asked: string[] = [];
    const fetchFn = (async (url: string) => (asked.push(url), new Response("bytes", { headers: { "content-type": "application/octet-stream", "content-length": "5" } }))) as unknown as typeof fetch;
    const kept = () => readdirSync(path.join(w.f.dataDir, "packages")).length;
    /** What an install in the sandbox does. */
    const install = async (t: AiTurn) => {
      const { env } = w.f.calls().filter((c) => c.command?.[0]?.endsWith("claude.exe")).at(-1)!;
      expect(await (await fetch(`${env!.npm_config_registry}a/-/a-1.0.0.tgz`)).text()).toBe("bytes");
      t.write("a.txt", "two\n");
    };
    for (let i = 0; i < 2; i++) {
      const { jobs } = w.make([async (t) => (await install(t), done())], { fetchFn });
      expect(await over(jobs, (await jobs.start(order(w.root))).id)).toMatchObject({ state: "done" });
      expect([asked.length, kept()]).toEqual([1, 1]);
    }
    let ready = false;
    let filled = false;
    const { jobs } = w.make([async (t) => (await install(t), (ready = true), forever())], { fetchFn, clock, diskFree: async () => (filled && kept() ? DISK_LOW - 1 : 100 * 1024 ** 3) });
    const { id } = await jobs.start(order(w.root));
    await until(() => ready);
    filled = true;
    await clock.pass(60_000);
    await until(() => kept() === 0);
    // Counted: the job was not ended for the full drive.
    await until(() => w.f.calls().some((c) => c.command?.some((x) => x.includes("du -skc"))));
    expect(jobs.list().find((j) => j.id === id)!.state).toBe("running");
    await jobs.stop(id);
    await over(jobs, id);
    expect(asked).toHaveLength(1);
  });

  it("the disk, counted inside the sandbox and only when the drive says so", async () => {
    const w = world();
    const clock = fakeClock();
    let free = 100 * 1024 ** 3;
    let working = false;
    const { jobs } = w.make([(t) => (t.write("a.txt", "half\n"), (working = true), forever())], { clock, diskFree: async () => free });
    const { id } = await jobs.start(order(w.root));
    await until(() => working);
    const counts = () => w.f.calls().filter((c) => c.command?.some((x) => x.includes("du -skc"))).length;
    await clock.pass(60_000);
    await until(() => counts() === 1);
    await new Promise((r) => setTimeout(r, 1500));
    await clock.pass(5 * 60_000);
    expect(counts(), "the drive has as much as before").toBe(1);
    // Something else filled the drive: counted, and the job goes on.
    free -= DISK_MAX;
    await clock.pass(60_000);
    await until(() => counts() === 2);
    await new Promise((r) => setTimeout(r, 1500));
    expect(jobs.list()[0]!.state).toBe("running");
    w.f.behave({ answer: { match: "du -skc", text: `${DISK_MAX / 1024}\ttotal` } });
    free -= DISK_MAX;
    await clock.pass(60_000);
    expect(await over(jobs, id)).toMatchObject({ state: "needs_you", reason: "disk", detail: "it used 20 of 20 GB", in_sandbox: false, result: { finished: false } });
    expect(inside(w)).toEqual([]);

    // Hardly anything left on the drive, whoever took it.
    w.f.behave({});
    working = false;
    free = DISK_LOW - 1;
    const { id: next } = await jobs.start(order(w.root));
    await until(() => working);
    await clock.pass(60_000);
    expect(await over(jobs, next)).toMatchObject({ state: "needs_you", reason: "disk", detail: expect.stringContaining("less than 2 GB free") as string });
  });
});

describe.concurrent("getting ready", () => {
  it("that fails or is stopped while the code is copied leaves nothing to save", async () => {
    const w = world();
    const { jobs } = w.make([(t) => (t.write("a.txt", "two\n"), done())]);
    w.f.behave({ run: { code: 23525, match: "git init" } });
    const { id } = await jobs.start(order(w.root));
    const job = await over(jobs, id);
    expect(job).toMatchObject({ state: "failed", reason: "sandbox", in_sandbox: false });
    expect(job.result).toBeUndefined();
    w.f.behave({});
    // The note of whose files are inside is held by another program.
    const note = path.join(w.f.base, "user", "held.json");
    rmSync(note, { force: true });
    mkdirSync(path.join(note, "busy"), { recursive: true });
    const failing = await jobs.start(order(w.root));
    expect((await over(jobs, failing.id)).detail, "not by the cleaning, which worked").not.toContain("clean");
    rmSync(note, { recursive: true });
    const next = await jobs.start(order(w.root));
    expect((await over(jobs, next.id)).state).toBe("done");
  });
});

describe.concurrent("a disk that takes nothing", () => {
  it("gives no job, and the next one can start", async () => {
    const w = world();
    const { jobs } = w.make([(t) => (t.write("a.txt", "two\n"), done())]);
    writeFileSync(path.join(w.f.dataDir, "jobs"), ""); // no folder can be made there
    await expect(jobs.start(order(w.root))).rejects.toThrow();
    expect([jobs.list(), jobs.active, jobs.running]).toEqual([[], 0, null]);
    rmSync(path.join(w.f.dataDir, "jobs"));
    const { id } = await jobs.start(order(w.root));
    expect((await over(jobs, id)).state).toBe("done");
  });
});

describe.concurrent("afterwards", () => {
  it("a job goes after 14 days, with its result; one that can go on stays", async () => {
    const w = world();
    const clock = fakeClock();
    const a = w.make([(t) => (t.write("a.txt", "two\n"), done())], { clock });
    const old = await a.jobs.start(order(w.root));
    await over(a.jobs, old.id);
    expect(a.jobs.list()[0]!.expires_at).toBe(new Date(Date.parse(onDisk(w, old.id).ended_at!) + KEEP_MS).toISOString());
    await clock.pass(HOUR);
    const b = w.make([(t) => (t.write("a.txt", "half\n"), { error: "authentication_failed" })], { clock });
    const paused = await b.jobs.start(order(w.root));
    await over(b.jobs, paused.id);
    expect(b.jobs.list()[0]!.expires_at).toBeUndefined();
    await b.jobs.recover();
    await clock.pass(KEEP_MS - 2 * HOUR);
    expect(b.jobs.list().length).toBe(2);
    await clock.pass(6 * HOUR);
    await until(() => b.jobs.list().length === 1);
    expect(b.jobs.list()[0]!.id).toBe(paused.id);
    expect(git(w.root, "for-each-ref", "--format=%(refname)", "refs/silence")).toBe(`refs/silence/jobs/${paused.id}`);
    await b.jobs.shutdown();
    expect(clock.waiting(), "no timer keeps a closed core busy").toBe(0);
  });

  it("what could not be emptied goes with the job, or at the next start", async () => {
    for (const how of ["discard", "restart"] as const) {
      const w = world();
      let last = false;
      const a = w.make([(t) => (t.write("a.txt", "two\n"), (last = true), w.f.behave({ clean: { code: 3 } }), done())]);
      const { id } = await a.jobs.start(order(w.root));
      expect(await over(a.jobs, id)).toMatchObject({ state: "done", in_sandbox: false, uncleaned: true });
      expect(last).toBe(true);
      expect(inside(w)).toEqual(["job"]);
      await expect(a.jobs.discard(id), "never gone with something left behind").rejects.toThrow("could not delete");
      expect(a.jobs.list().length).toBe(1);
      w.f.behave({});
      if (how === "discard") {
        await a.jobs.discard(id);
        expect(a.jobs.list()).toEqual([]);
      } else {
        const b = w.make([() => done()]);
        await b.jobs.recover();
        expect(b.jobs.list()[0]).toMatchObject({ id, state: "done" });
        expect(onDisk(w, id).uncleaned).toBeUndefined();
      }
      expect(inside(w), how).toEqual([]);
    }
  });
});
