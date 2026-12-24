import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { memoryPair } from "../api/transport.js";
import { createCoreWithSessions } from "../core.js";
import { type AiScript, done, fakeClaude, fakeGitHub, fakeSandbox, git, IDLE_CLAUDE, repoWith, report } from "./jobs.testkit.js";

vi.setConfig({ testTimeout: 120_000 });

function core(fake = true, script: AiScript = [(t) => (t.write("a.txt", "two\n"), done())], onGitHub = false) {
  const f = fakeSandbox();
  const root = repoWith({ "a.txt": "one\n" });
  const hub = onGitHub ? fakeGitHub(root) : undefined;
  writeFileSync(path.join(f.root, "claude.mjs"), IDLE_CLAUDE);
  const claude = path.join(f.base, "claude.exe");
  writeFileSync(claude, "x");
  const ai = fakeClaude(script);
  const c = createCoreWithSessions({
    host: "test",
    dataDir: f.dataDir,
    home: path.join(f.base, "home"),
    remote: false,
    sessions: { claudeDir: path.join(f.base, "none") },
    ...(fake ? { jobs: { sandbox: { command: f.command, root: f.root, gitDir: f.gitDir, userDir: path.join(f.base, "user") }, tools: { claude, pnpm: null }, port: 0, queryFn: ai.queryFn, ...(hub ? { github: hub.options } : {}) } } : {}),
  });
  const [a, b] = memoryPair();
  c.server.attach(b);
  return { f, c, ai, client: new RpcClient(a), root, hub };
}

describe("job.*", () => {
  it("gives a job, tells how it goes, and shows the result", async () => {
    const { client, root } = core();
    const changed: Array<{ id: string; job?: { state: string } }> = [];
    client.onNotification((m, p) => m === "job.changed" && changed.push(p as never));
    expect(await client.call("job.list")).toEqual({ jobs: [] });
    expect(await client.call("job.check", { workspace: root })).toMatchObject({ ready: true, uncommitted: 0, checks: "none" });
    const { id } = (await client.call("job.start", { workspace: root, goal: "Do it", criteria: ["works"], effort: "low", model: "haiku" })) as { id: string };
    expect(await client.call("session.running"), "quitting Studio asks first").toEqual({ count: 0, jobs: 1 });
    await vi.waitFor(() => expect(changed.at(-1)?.job?.state).toBe("done"), { timeout: 100_000, interval: 100 });
    expect(await client.call("session.running")).toEqual({ count: 0, jobs: 0 });
    const got = (await client.call("job.get", { id })) as { job: { result: { commit: string } }; watch: unknown[] };
    expect(got.watch).toEqual([]);
    expect(await client.call("job.diff", { id, index: 0 })).toEqual({ diff: expect.stringContaining("+two") as string });
    await expect(client.call("job.diff", { id, index: "0" })).rejects.toMatchObject({ message: "index is required" });
    expect(await client.call("job.branch", { id, name: "job/do-it" })).toEqual({ branch: "job/do-it" });
    await expect(client.call("job.branch", { id, name: "Main" })).rejects.toMatchObject({ message: expect.stringContaining("already there") as string });
    expect(git(root, "rev-parse", `refs/silence/jobs/${id}`)).toBe(got.job.result.commit);
    expect(((await client.call("job.list")) as { jobs: unknown[] }).jobs).toEqual([expect.objectContaining({ id, state: "done", model: "haiku", effort: "low", checks: "unchecked", result: expect.objectContaining({ files: 1, finished: true }) as unknown })]);
    expect(await client.call("job.discard", { id })).toEqual({ ok: true });
    expect(git(root, "rev-parse", "job/do-it"), "the branch stays").toBe(got.job.result.commit);
    expect(changed.at(-1)).toEqual({ id, gone: true });
    expect(git(root, "for-each-ref", "refs/silence")).toBe("");
  });

  it("refuses orders that make no sense, and says why a job cannot start", async () => {
    const { client, root, f } = core();
    const start = (o: Record<string, unknown>) => client.call("job.start", { workspace: root, goal: "g", criteria: ["c"], ...o }).then(() => "ok", (e: { message: string }) => e.message);
    expect(await start({ criteria: [] })).toContain("1 to 5");
    expect(await start({ criteria: ["1", "2", "3", "4", "5", "6"] })).toContain("1 to 5");
    expect(await start({ criteria: ["a", " "] })).toContain("1 to 5");
    expect(await start({ goal: "  " })).toContain("goal");
    expect(await start({ effort: "extreme" })).toContain("effort");
    f.behave({ status: { state: "not_installed" } });
    const e = await client.call("job.start", { workspace: root, goal: "g", criteria: ["c"] }).then(() => null, (x: unknown) => x);
    expect(e).toMatchObject({ data: { problems: [{ code: "sandbox_missing" }] } });
  });

  it("lets the phone look and stop, with secrets masked, and nothing else", async () => {
    const secret = "hunter2" + "hunter2";
    let go!: () => void;
    const held = new Promise<void>((r) => (go = r));
    const { c, f, client, root } = core(true, [async (t) => (t.write("a.txt", `"password": "${secret}"\n`), t.write(".env", "PIN=1\n"), await held, done())]);
    const [a, b] = memoryPair();
    c.server.attach(b, { origin: "remote", allow: REMOTE_ALLOW });
    const phone = new RpcClient(a);
    const heard: string[] = [];
    phone.onNotification((m) => heard.push(m));
    for (const m of ["job.check", "job.start", "job.branch", "job.discard", "job.resume", "job.push_check", "job.push"]) await expect(phone.call(m, { workspace: root, id: "x", name: "n", answer: "a", token: "t" }), m).rejects.toMatchObject({ code: -32011 });
    const { id } = await client.call<{ id: string }>("job.start", { workspace: root, goal: `Use password=${secret}`, criteria: ["works"] });

    const list = await phone.call("job.list");
    expect(list).toEqual({ jobs: [expect.objectContaining({ id, state: "running", title: "Use [REDACTED]" })] });
    await vi.waitFor(async () => expect(((await phone.call("job.get", { id })) as { job: { step: string } }).job.step).toBe("working"), { timeout: 60_000, interval: 200 });
    go();
    await vi.waitFor(async () => expect(((await phone.call("job.get", { id })) as { job: { state: string } }).job.state).toBe("done"), { timeout: 100_000, interval: 200 });

    const got = await phone.call<{ job: { result: { files: Array<{ path: string }> } } }>("job.get", { id });
    expect(git(root, "log", "-1", "--format=%B", `refs/silence/jobs/${id}`), "others read it once it is pushed").toContain("Use [REDACTED]");
    const files = got.job.result.files.map((x) => x.path);
    expect(files.sort()).toEqual([".env", "a.txt"]);
    const at = (name: string) => got.job.result.files.findIndex((x) => x.path === name);
    expect(await phone.call("job.diff", { id, index: at(".env") })).toEqual({ secret_file: true });
    expect(await phone.call("job.diff", { id, index: at("a.txt") })).toEqual({ diff: expect.stringContaining('+"password": [REDACTED]') as string, masked: true });
    expect(await client.call("job.diff", { id, index: at("a.txt") }), "Studio sees it").toEqual({ diff: expect.stringContaining(secret) as string });
    for (const x of [list, got]) for (const no of [secret, "me@example.com", '"root"', '"git_dir"']) expect(JSON.stringify(x), no).not.toContain(no);
    await expect(phone.call("job.get", { id: "nope" })).rejects.toThrow("no such job");
    expect(await phone.call("job.stop", { id })).toEqual({ stopping: false });
    await vi.waitFor(() => expect(readFileSync(path.join(f.dataDir, "audit.jsonl"), "utf8")).toContain('"job.stop"'));
    expect(heard, "nothing is pushed over the socket").toEqual([]);
  });

  it("goes on with a paused job, and only with one (T-280.4)", async () => {
    let out = true;
    const { c, client, root } = core(true, [(t) => (t.write("a.txt", "two\n"), out ? { words: "Please run /login", error: "authentication_failed" } : done())]);
    const [a, b] = memoryPair();
    c.server.attach(b, { origin: "remote", allow: REMOTE_ALLOW });
    const phone = new RpcClient(a);
    const { id } = await client.call<{ id: string }>("job.start", { workspace: root, goal: "g", criteria: ["c"] });
    const job = async () => ((await phone.call("job.get", { id })) as { job: { state: string; paused?: true } }).job;
    await vi.waitFor(async () => expect(await job()).toMatchObject({ state: "needs_you", reason: "auth", paused: true }), { timeout: 60_000, interval: 200 });
    expect(JSON.stringify(await client.call("job.list")), "the core's own notes stay there").not.toMatch(/session|_ms|restarts|collected/);
    await expect(client.call("job.start", { workspace: root, goal: "g", criteria: ["c"] })).rejects.toMatchObject({ data: { problems: [{ code: "busy" }] } });
    out = false;
    expect(await client.call("job.resume", { id })).toEqual({ ok: true });
    await vi.waitFor(async () => expect((await job()).state).toBe("done"), { timeout: 60_000, interval: 200 });
    await expect(client.call("job.resume", { id })).rejects.toThrow("cannot go on");
  });

  it("takes an answer and pushes for Studio, never for the phone (T-280.6)", async () => {
    const { c, client, root, hub } = core(true, [(t) => (t.write("a.txt", "two\n"), report({ state: "stuck", question: "Which?" })), () => done()], true);
    const [a, b] = memoryPair();
    // Even a list that lets it through: the call itself looks who asks.
    c.server.attach(b, { origin: "remote", allow: new Set([...REMOTE_ALLOW, "job.resume", "job.push_check", "job.push"]) });
    const phone = new RpcClient(a);
    const { id } = await client.call<{ id: string }>("job.start", { workspace: root, goal: "g", criteria: ["c"] });
    const job = async () => ((await phone.call("job.get", { id })) as { job: { state: string } }).job;
    await vi.waitFor(async () => expect(await job()).toMatchObject({ state: "needs_you", reason: "question", detail: "Which?", paused: true }), { timeout: 60_000, interval: 200 });
    await expect(phone.call("job.resume", { id, answer: "this" })).rejects.toMatchObject({ code: -32011 });
    for (const answer of ["", " ", 1, "x".repeat(20_001)]) await expect(client.call("job.resume", { id, answer })).rejects.toThrow("answer must be");
    await expect(client.call("job.resume", { id })).rejects.toThrow("waits for an answer");
    await expect(client.call("job.push_check", { id })).rejects.toMatchObject({ data: { problems: [{ code: "busy" }] } });
    expect(await client.call("job.resume", { id, answer: "that" })).toEqual({ ok: true });
    await vi.waitFor(async () => expect((await job()).state).toBe("done"), { timeout: 60_000, interval: 200 });

    for (const m of ["job.push_check", "job.push"]) await expect(phone.call(m, { id, token: "t" }), m).rejects.toMatchObject({ code: -32011 });
    const plan = await client.call<{ ready: boolean; token: string }>("job.push_check", { id });
    expect(plan.ready).toBe(true);
    await expect(client.call("job.push", { id })).rejects.toThrow("token is required");
    expect(hub!.state().pulls).toEqual([]);
    expect(await client.call("job.push", { id, token: plan.token })).toMatchObject({ pushed: true, pr: { number: 7 } });
    const got = JSON.stringify(await phone.call("job.get", { id }));
    expect(got).not.toMatch(/"push"|"answers"|"unsent"/);
  });

  it("stops a running job for the phone", async () => {
    const { c, client, root } = core(true, [() => new Promise<string>(() => {})]);
    const [a, b] = memoryPair();
    c.server.attach(b, { origin: "remote", allow: REMOTE_ALLOW });
    const phone = new RpcClient(a);
    const { id } = await client.call<{ id: string }>("job.start", { workspace: root, goal: "g", criteria: ["c"] });
    await vi.waitFor(async () => expect(((await phone.call("job.get", { id })) as { job: { step: string } }).job.step).toBe("working"), { timeout: 60_000, interval: 200 });
    expect(await phone.call("job.stop", { id })).toEqual({ stopping: true });
    await vi.waitFor(async () => expect(((await phone.call("job.get", { id })) as { job: { state: string } }).job.state).toBe("stopped"), { timeout: 60_000, interval: 200 });
  });

  it("never touches the installed sandbox from a test core", async () => {
    const { client, root } = core(false);
    expect(await client.call("job.check", { workspace: root })).toMatchObject({ ready: false, problems: [{ code: "sandbox_missing" }] });
  });
});
