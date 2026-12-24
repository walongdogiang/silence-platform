// The AI of an away job asks, the user answers, and the job goes on where it was (T-280.6).
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CONVERSATION, done, fakeClock, git, order, OUTAGE, over, refusal, report, until, world, type AiScript } from "./jobs.testkit.js";
import { RETRY_MS } from "./runner.js";
import type { JobRecord } from "./types.js";

vi.setConfig({ testTimeout: 150_000 });

type World = ReturnType<typeof world>;
const file = (w: World, id: string) => path.join(w.f.dataDir, "jobs", id, "job.json");
const onDisk = (w: World, id: string) => JSON.parse(readFileSync(file(w, id), "utf8")) as JobRecord;
const result = (w: World, id: string, name = "a.txt") => git(w.root, "show", `refs/silence/jobs/${id}:${name}`);
const forever = () => new Promise<string>(() => {});
const asks = (question = "Comma or semicolon?") => report({ state: "stuck", question, criteria: [{ n: 1, met: false }] }, "Halfway.");

describe.concurrent("a question", () => {
  it("pauses the job; the answer goes into the same conversation and the same files", async () => {
    const w = world();
    const ended: string[] = [];
    let refused: string | null = null;
    const { jobs, ai } = w.make(
      [
        (t) => (t.write("a.txt", "half\n"), t.write("node_modules/x/y.txt", "kept"), asks()),
        async (t) => {
          expect(readFileSync(path.join(t.repo, "node_modules/x/y.txt"), "utf8"), "the folder itself, not a copy of the result").toBe("kept");
          refused = await t.tool("Bash", { command: "git push origin HEAD" });
          t.write("b.txt", "rest\n");
          return done();
        },
      ],
      { onEnd: (s) => ended.push(s) },
    );
    const { id } = await jobs.start(order(w.root));
    const job = await over(jobs, id);
    expect(job).toMatchObject({ state: "needs_you", reason: "question", detail: "Comma or semicolon?", paused: true, in_sandbox: true, result: { finished: false } });
    expect(ended, "the phone is told").toEqual(["needs_you"]);
    expect(result(w, id), "what there is came out").toBe("half");
    expect(await refusal(jobs.start(order(w.root)))).toEqual(["busy"]);

    // Only an answer goes on.
    await expect(jobs.resume(id)).rejects.toThrow("waits for an answer");
    await expect(jobs.resume(id, "  \n")).rejects.toThrow("waits for an answer");
    expect(jobs.list()[0]).toMatchObject({ paused: true, reason: "question" });

    await jobs.resume(id, " A semicolon. Then push it.\n");
    const end = await over(jobs, id);
    expect(end).toMatchObject({ state: "done", in_sandbox: false, result: { finished: true }, answers: [{ question: "Comma or semicolon?", answer: "A semicolon. Then push it." }] });
    for (const k of ["paused", "reason", "detail", "unsent"] as const) expect(end[k], k).toBeUndefined();
    expect(ai.seen.resumed).toEqual([undefined, CONVERSATION]);
    expect(ai.sent.length).toBe(2);
    expect(ai.sent[1]).toContain("Question:\nComma or semicolon?");
    expect(ai.sent[1]).toContain("Answer of the user:\nA semicolon. Then push it.");
    expect(refused, "an answer opens nothing").toContain("5ilence takes the files from this folder itself");
    expect([result(w, id), result(w, id, "b.txt")]).toEqual(["half", "rest"]);
    expect((await jobs.get(id)).events.map((e) => e.text)).toContain("the user answered: A semicolon. Then push it.");
    expect(readFileSync(path.join(w.f.dataDir, "audit.jsonl"), "utf8")).toContain('"why":"answer"');
    expect(JSON.stringify(jobs.list())).not.toMatch(/answers|unsent/);
  });

  it("is still there after 5ilence was closed, and can be asked again and again", async () => {
    const w = world();
    const script: AiScript = [(t) => (t.write("a.txt", "half\n"), asks("First?")), () => asks("Second?"), () => done()];
    const a = w.make(script);
    const { id } = await a.jobs.start(order(w.root));
    await over(a.jobs, id);
    await a.jobs.shutdown();

    const b = w.make([() => asks("Second?")]);
    await b.jobs.recover();
    expect(b.jobs.list()[0]).toMatchObject({ state: "needs_you", reason: "question", detail: "First?", paused: true });
    await b.jobs.resume(id, "one");
    expect(await over(b.jobs, id)).toMatchObject({ reason: "question", detail: "Second?", paused: true });
    await b.jobs.shutdown();

    const c = w.make([() => done()]);
    await c.jobs.resume(id, "two");
    expect(await over(c.jobs, id)).toMatchObject({ state: "done", answers: [{ answer: "one" }, { answer: "two" }] });
    expect(c.ai.sent[0]).toContain("two");
    expect(c.ai.sent[0], "Claude knows the first one").not.toContain("Question:\nFirst?");
  });

  it("can be ended or thrown away instead", async () => {
    for (const how of ["stop", "discard"] as const) {
      const w = world();
      const { jobs } = w.make([(t) => (t.write("a.txt", "half\n"), asks())]);
      const { id } = await jobs.start(order(w.root));
      await over(jobs, id);
      await jobs[how](id);
      if (how === "stop") {
        expect(jobs.list()[0]).toMatchObject({ state: "stopped", in_sandbox: false });
        await expect(jobs.resume(id, "late")).rejects.toThrow("cannot go on");
      } else expect(jobs.list()).toEqual([]);
      expect((await jobs.check(w.root)).ready, how).toBe(true);
    }
  });

  it("is the only thing that takes an answer", async () => {
    const w = world();
    const { jobs } = w.make([(t) => (t.write("a.txt", "x\n"), { words: "Please run /login", error: "authentication_failed" })]);
    const { id } = await jobs.start(order(w.root));
    expect(await over(jobs, id)).toMatchObject({ reason: "auth", paused: true });
    await expect(jobs.resume(id, "hello")).rejects.toThrow("did not ask");
  });
});

describe.concurrent("an answer that may not have arrived", () => {
  it("is said again after the usage limit, an outage and a restart, until a turn ended", async () => {
    const w = world();
    const clock = fakeClock();
    const a = w.make([(t) => (t.write("a.txt", "half\n"), asks()), () => ({ words: "limit", quota: true }), () => OUTAGE.network, forever], { clock });
    const { id } = await a.jobs.start(order(w.root));
    await over(a.jobs, id);
    await a.jobs.resume(id, "a semicolon");
    for (let n = 2; n <= 3; n++) {
      await until(() => a.ai.sent.length === n && a.jobs.list()[0]?.wait !== undefined);
      await until(() => clock.waiting() > 0);
      await clock.pass(RETRY_MS);
    }
    await until(() => a.ai.sent.length === 4);
    for (const text of a.ai.sent.slice(1)) expect(text).toContain("Answer of the user:\na semicolon");
    expect(onDisk(w, id).unsent).toBe(true);
    await a.jobs.shutdown();

    const b = w.make([() => report({ state: "continue", criteria: [] }), () => done()], { clock });
    await b.jobs.recover();
    expect(await over(b.jobs, id)).toMatchObject({ state: "done" });
    expect(b.ai.sent[0]).toContain("restarted");
    expect(b.ai.sent[0]).toContain("Answer of the user:\na semicolon");
    expect(b.ai.sent[1], "it has it now").not.toContain("Answer of the user");
    expect(onDisk(w, id).unsent).toBeUndefined();
  });

  it("is kept when the job could not go on, and goes along with Continue", async () => {
    const w = world();
    const { jobs, ai } = w.make([(t) => (t.write("a.txt", "half\n"), asks()), () => done()]);
    const { id } = await jobs.start(order(w.root));
    await over(jobs, id);
    w.f.behave({ run: { code: 23526, match: "claude.exe" } });
    await jobs.resume(id, "a semicolon");
    expect(await over(jobs, id)).toMatchObject({ state: "needs_you", reason: "wall", paused: true, unsent: true });
    w.f.behave({});
    await jobs.resume(id);
    expect((await over(jobs, id)).state).toBe("done");
    expect(ai.sent.at(-1)).toContain("Answer of the user:\na semicolon");
  });

  it("goes into a new conversation, with the ones before, when Claude lost the old one", async () => {
    const w = world();
    const { jobs, ai } = w.make([(t) => (t.write("a.txt", "half\n"), asks("First?")), () => asks("Second?"), () => done()]);
    const { id } = await jobs.start(order(w.root));
    await over(jobs, id);
    await jobs.resume(id, "one");
    await over(jobs, id);
    writeFileSync(path.join(w.f.root, "claude.mjs"), readFileSync(path.join(w.f.root, "claude.mjs"), "utf8").replace('!existsSync(talk)', "true"));
    await jobs.resume(id, "two");
    await over(jobs, id);
    const last = ai.sent.at(-1)!;
    expect(last).toContain("work of an earlier session");
    for (const x of ["First?", "one", "Second?", "two"]) expect(last).toContain(x);
  });

  it("may not hold a password: on the disk only its mask would stand", async () => {
    const w = world();
    const { jobs, ai } = w.make([(t) => (t.write("a.txt", "half\n"), asks("Which login?")), () => done()]);
    const { id } = await jobs.start(order(w.root));
    await over(jobs, id);
    await expect(jobs.resume(id, `Use password=${"hunter2".repeat(2)}`)).rejects.toThrow("Say it in other words: Use [REDACTED]");
    // As it was when the record cannot be written.
    const { store } = jobs as unknown as { store: { save: (r: unknown) => void } };
    const save = store.save.bind(store);
    store.save = () => {
      throw new Error("disk full");
    };
    await expect(jobs.resume(id, "fine")).rejects.toThrow("disk full");
    store.save = save;
    expect((await jobs.get(id)).job).toMatchObject({ paused: true, reason: "question", detail: "Which login?" });
    expect((await jobs.get(id)).job.answers).toBeUndefined();
    expect(jobs.list()[0]).toMatchObject({ paused: true, reason: "question" });
    expect(readFileSync(path.join(w.f.dataDir, "jobs", id, "events.jsonl"), "utf8")).not.toContain("hunter2");
    await jobs.resume(id, "The one of the test account.");
    expect((await over(jobs, id)).state).toBe("done");
    expect(ai.sent.length).toBe(2);
  });
});

describe.concurrent("a job that needs no change", () => {
  it("ends when the AI says so twice; a question about it is one, and its answer ends it", async () => {
    const w = world();
    const { jobs, ai } = w.make([() => done(), () => asks("It works already. Is there more?"), () => report({ state: "done", criteria: [{ n: 1, met: true }] }, "Nothing to do.")]);
    const { id } = await jobs.start(order(w.root));
    expect(await over(jobs, id)).toMatchObject({ reason: "question", paused: true });
    expect((await jobs.get(id)).left_ms).toBeGreaterThan(3.9 * 3_600_000);
    await jobs.resume(id, "No, that is fine.");
    const job = await over(jobs, id);
    expect(job).toMatchObject({ state: "needs_you", reason: "nothing_changed", detail: "Nothing to do.", in_sandbox: false });
    expect(job.paused).toBeUndefined();
    expect(ai.sent.length, "not asked about once more").toBe(3);
    expect((await jobs.get(id)).left_ms).toBeUndefined();
    expect((await jobs.check(w.root)).ready).toBe(true);
  });
});
