import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { memoryPair } from "../api/transport.js";
import { createCoreWithSessions } from "../core.js";
import { type AiScript, done, fakeClaude, fakeCodex, fakeGitHub, fakeSandbox, git, IDLE_CLAUDE, IDLE_CODEX, repoWith, report } from "./jobs.testkit.js";
import { PhoneSettings } from "../phone/settings.js";
import { Jobs } from "./runner.js";
import { codexExe } from "./tools.js";

vi.setConfig({ testTimeout: 120_000 });

function core(fake = true, script: AiScript = [(t) => (t.write("a.txt", "two\n"), done())], onGitHub = false) {
  const f = fakeSandbox();
  const root = repoWith({ "a.txt": "one\n" });
  const hub = onGitHub ? fakeGitHub(root) : undefined;
  writeFileSync(path.join(f.root, "claude.mjs"), IDLE_CLAUDE);
  const claude = path.join(f.base, "claude.exe");
  writeFileSync(claude, "x");
  const ai = fakeClaude(script);
  const codex = fakeCodex(script, path.join(f.root, "home"));
  writeFileSync(path.join(f.root, "codex.mjs"), IDLE_CODEX);
  mkdirSync(path.dirname(codexExe(path.join(f.root, "tools"))), { recursive: true });
  writeFileSync(codexExe(path.join(f.root, "tools")), "x"); // copied there by an earlier job
  const open = () => createCoreWithSessions({
    host: "test",
    dataDir: f.dataDir,
    home: path.join(f.base, "home"),
    remote: false,
    sessions: { claudeDir: path.join(f.base, "none") },
    ...(fake ? { jobs: { sandbox: { command: f.command, root: f.root, gitDir: f.gitDir, userDir: path.join(f.base, "user") }, tools: { claude, codex: null, agy: null, pnpm: null }, port: 0, queryFn: ai.queryFn, codexTalk: codex.talkTo, ...(hub ? { github: hub.options } : {}) } } : {}),
  });
  const c = open();
  const [a, b] = memoryPair();
  c.server.attach(b);
  return { f, c, ai, codex, client: new RpcClient(a), root, hub, /** The core again, on the same data. */ open };
}

function phoneOf(c: ReturnType<typeof createCoreWithSessions>): RpcClient {
  const [a, b] = memoryPair();
  c.server.attach(b, { origin: "remote", allow: REMOTE_ALLOW });
  return new RpcClient(a);
}

describe("job.*", () => {
  it("gives a job, tells how it goes, and shows the result", async () => {
    const { client, root } = core();
    const changed: Array<{ id: string; job?: { state: string } }> = [];
    client.onNotification((m, p) => m === "job.changed" && changed.push(p as never));
    expect(await client.call("job.list")).toEqual({ jobs: [] });
    expect(await client.call("job.check", { workspace: root })).toMatchObject({ ready: true, uncommitted: 0, checks: "none" });
    const { id } = (await client.call("job.start", { workspace: root, goal: "Do it", criteria: ["works"], effort: "low", model: "haiku" })) as { id: string };
    expect(await client.call("session.running"), "quitting Studio asks first").toEqual({ count: 0, jobs: 1, commands: 0 });
    await vi.waitFor(() => expect(changed.at(-1)?.job?.state).toBe("done"), { timeout: 100_000, interval: 100 });
    expect(await client.call("session.running")).toEqual({ count: 0, jobs: 0, commands: 0 });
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
    expect(await start({ cli: "other" })).toContain("cli must be one of: claude, codex, agy");
    await expect(client.call("job.check", { workspace: root, cli: "other" })).rejects.toMatchObject({ message: expect.stringContaining("cli must be") as string });
    f.behave({ status: { state: "not_installed" } });
    const e = await client.call("job.start", { workspace: root, goal: "g", criteria: ["c"] }).then(() => null, (x: unknown) => x);
    expect(e).toMatchObject({ data: { problems: [{ code: "sandbox_missing" }] } });
  });

  it("lets the phone look and stop, with secrets masked, and nothing else in a project the user did not allow", async () => {
    const secret = "hunter2" + "hunter2";
    let go!: () => void;
    const held = new Promise<void>((r) => (go = r));
    const { c, f, client, root } = core(true, [async (t) => (t.write("a.txt", `"password": "${secret}"\n`), t.write(".env", "PIN=1\n"), await held, done())]);
    const [a, b] = memoryPair();
    c.server.attach(b, { origin: "remote", allow: REMOTE_ALLOW });
    const phone = new RpcClient(a);
    const heard: string[] = [];
    phone.onNotification((m) => heard.push(m));
    for (const m of ["job.check", "job.start", "job.branch", "job.discard", "phone.settings", "phone.set"]) await expect(phone.call(m, { workspace: root, id: "x", name: "n", answer: "a", token: "t" }), m).rejects.toMatchObject({ code: -32011 });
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

  it("installs the sandbox and signs in there only for Studio, never for the phone (T-286)", async () => {
    const { c, f, client } = core();
    const phone = phoneOf(c);
    for (const m of ["sandbox.setup", "sandbox.check", "sandbox.install", "sandbox.sign_in", "sandbox.cancel"]) {
      expect(REMOTE_ALLOW.has(m), m).toBe(false);
      await expect(phone.call(m, { cli: "claude" }), m).rejects.toMatchObject({ code: -32011 });
      // Not only the list of the server for the phone: the call itself looks who asks.
      const [a, b] = memoryPair();
      c.server.attach(b, { origin: "remote", allow: new Set([m]) });
      await expect(new RpcClient(a).call(m, { cli: "claude" }), m).rejects.toMatchObject({ code: -32011 });
    }
    expect(f.calls(), "nothing ran").toEqual([]);
    const heard: unknown[] = [];
    client.onNotification((m, p) => m === "sandbox.changed" && heard.push(p));
    expect(await client.call("sandbox.setup")).toEqual({ now: null, last: null, program: process.execPath });
    expect(await client.call("sandbox.check")).toEqual({ problem: null });
    await expect(client.call("sandbox.sign_in", { cli: "other" })).rejects.toMatchObject({ message: expect.stringContaining("cli must be") as string });
    expect(await client.call("sandbox.install")).toMatchObject({ now: { kind: "install" } });
    await vi.waitFor(() => expect(heard.at(-1)).toMatchObject({ now: null, last: { kind: "install", ok: true } }), { timeout: 30_000 });
    expect(await client.call("sandbox.cancel")).toEqual({ cancelled: false });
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
    // The phone says so too, once its project is allowed (T-280.7).
    await client.call("phone.set", { allow: root });
    const { ended_at: asked } = (await job()) as unknown as { ended_at: string };
    await expect(phone.call("job.resume", { id, asked, answer: "x" })).rejects.toMatchObject({ data: { code: "not_asked" } });
    expect(await phone.call("job.resume", { id, asked })).toEqual({ ok: true });
    await vi.waitFor(async () => expect((await job()).state).toBe("done"), { timeout: 60_000, interval: 200 });
    await expect(client.call("job.resume", { id })).rejects.toThrow("cannot go on");
  });

  it("takes an answer and pushes for Studio, not for a phone that was allowed nothing (T-280.6)", async () => {
    const { c, client, root, hub } = core(true, [(t) => (t.write("a.txt", "two\n"), report({ state: "stuck", question: "Which?" })), () => done()], true);
    const [a, b] = memoryPair();
    c.server.attach(b, { origin: "remote", allow: REMOTE_ALLOW });
    const phone = new RpcClient(a);
    const { id } = await client.call<{ id: string }>("job.start", { workspace: root, goal: "g", criteria: ["c"] });
    const job = async () => ((await phone.call("job.get", { id })) as { job: { state: string } }).job;
    await vi.waitFor(async () => expect(await job()).toMatchObject({ state: "needs_you", reason: "question", detail: "Which?", paused: true }), { timeout: 60_000, interval: 200 });
    await expect(phone.call("job.resume", { id, answer: "this" })).rejects.toMatchObject({ code: -32011, data: { code: "not_allowed" } });
    expect(await phone.call("job.get", { id })).toMatchObject({ allowed: false });
    for (const answer of ["", " ", 1, "x".repeat(20_001)]) await expect(client.call("job.resume", { id, answer })).rejects.toThrow("answer must be");
    await expect(client.call("job.resume", { id })).rejects.toThrow("waits for an answer");
    await expect(client.call("job.push_check", { id })).rejects.toMatchObject({ data: { problems: [{ code: "busy" }] } });
    expect(await client.call("job.resume", { id, answer: "that" })).toEqual({ ok: true });
    await vi.waitFor(async () => expect((await job()).state).toBe("done"), { timeout: 60_000, interval: 200 });

    await expect(phone.call("job.push_check", { id })).rejects.toMatchObject({ code: -32011, data: { code: "not_allowed" } });
    await client.call("phone.set", { pin: "314159" });
    await expect(phone.call("job.push", { id, token: "t", pin: "314159" })).rejects.toMatchObject({ code: -32011, data: { code: "not_allowed" } });
    const plan = await client.call<{ ready: boolean; token: string }>("job.push_check", { id });
    expect(plan.ready).toBe(true);
    await expect(client.call("job.push", { id })).rejects.toThrow("token is required");
    expect(hub!.state().pulls).toEqual([]);
    expect(await client.call("job.push", { id, token: plan.token })).toMatchObject({ pushed: true, pr: { number: 7 } });
    const got = await phone.call("job.get", { id });
    expect(JSON.stringify(got)).not.toMatch(/"answers"|"unsent"/);
    expect(got, "where it is, for looking").toMatchObject({ allowed: false, job: { result: { push: { repo: "acme/shop", pr: { number: 7 } } } } });
  });

  it("pushes for the phone: in an allowed project, with the PIN, what it was shown (T-280.14)", async () => {
    const PIN = "314159";
    const WRONG = "271828";
    const { c, f, client, root, hub, open } = core(true, [(t) => (t.write("a.txt", "two\n"), done())], true);
    let phone = phoneOf(c);
    const project = (await client.call<{ projects: Array<{ id: string }> }>("phone.set", { allow: root })).projects[0]!.id;
    const no = (p: Promise<unknown>) => p.then(() => "ok", (e: { data?: unknown }) => e.data);
    const goal = "Use the token: undefined is fine\nand say so.";
    const { id } = await client.call<{ id: string }>("job.start", { workspace: root, goal, criteria: ["works"] });
    await vi.waitFor(async () => expect(((await phone.call("job.get", { id })) as { job: { state: string } }).job.state).toBe("done"), { timeout: 60_000, interval: 200 });
    const asked = () => hub!.state().calls.filter((x) => x.method === "GET" && x.path === "repos/acme/shop").length;

    // Ten looks at once are one; Studio always asks GitHub again.
    const looks = await Promise.all(Array.from({ length: 10 }, () => phone.call<{ token: string }>("job.push_check", { id })));
    expect(asked()).toBe(1);
    const plan = looks[0]!;
    expect(new Set(looks.map((x) => x.token)).size).toBe(1);
    expect(plan).toMatchObject({ ready: true, repo: "acme/shop", public: false, branch: `job/${id}`, base: "main", unpushed: [], runs: [], secrets: [], pin: "none", token: expect.stringMatching(/^[0-9a-f]{64}$/) as string });
    expect((plan as unknown as { body: string }).body, "word for word").toContain(goal);
    await Promise.all([client.call("job.push_check", { id }), client.call("job.push_check", { id })]);
    expect(asked()).toBe(3);

    const push = (over: Record<string, unknown> = {}) => phone.call("job.push", { id, token: plan.token, pin: PIN, ...over });
    expect(await no(push())).toEqual({ code: "pin_missing" });
    await expect(phone.call("phone.set", { pin: PIN })).rejects.toMatchObject({ code: -32011 });
    expect(await client.call("phone.set", { pin: PIN })).toMatchObject({ pin: "set" });
    expect(await no(client.call("phone.set", { pin: "111111" }))).toBeUndefined();
    for (const pin of [undefined, "", "abc", 314159]) expect(await no(push({ pin })), String(pin)).toEqual({ code: "pin_format" });
    // The PIN comes first: without it nobody learns whether there is such a job.
    expect(await no(push({ pin: WRONG, id: "nope", token: undefined }))).toEqual({ code: "pin_wrong", left: 4 });
    expect(await no(push({ id: "nope" }))).toEqual({ code: "no_job" });
    expect(await no(push({ token: undefined }))).toEqual({ code: "invalid" });
    expect(await no(push({ token: "x" }))).toEqual({ code: "changed" });
    expect(await phone.call("job.get", { id })).toMatchObject({ job: { result: { push_error: "changed" } } });
    await client.call("phone.set", { remove: project });
    expect(await no(push())).toEqual({ code: "not_allowed" });
    expect(await no(phone.call("job.push_check", { id }))).toEqual({ code: "not_allowed" });
    await client.call("phone.set", { allow: root });
    expect(hub!.state().pulls).toEqual([]);

    // Many at once, and the core started again: five wrong ones, then the right one does not help either.
    const many = await Promise.all(Array.from({ length: 12 }, () => no(push({ pin: WRONG }))));
    expect(many.filter((x) => (x as { code: string }).code === "pin_wrong")).toHaveLength(4);
    expect(await no(push())).toEqual({ code: "pin_locked" });
    await c.jobs.shutdown();
    const next = open();
    phone = phoneOf(next);
    expect(await no(push())).toEqual({ code: "pin_locked" });
    expect(await phone.call("job.push_check", { id })).toMatchObject({ pin: "locked" });
    const [a, b] = memoryPair();
    next.server.attach(b);
    const studio = new RpcClient(a);
    expect(await studio.call("phone.settings")).toMatchObject({ pin: "locked" });
    // Removed (T-319), in Studio only: the lock is gone with it, but the way to GitHub stays shut until there is a new one.
    await expect(phone.call("phone.set", { remove_pin: true })).rejects.toMatchObject({ code: -32011 });
    expect(await studio.call("phone.settings")).toMatchObject({ pin: "locked" });
    expect(await studio.call("phone.set", { remove_pin: true })).toMatchObject({ pin: "none", projects: [{}] });
    expect(await no(push())).toEqual({ code: "pin_missing" });
    expect(await phone.call("job.push_check", { id })).toMatchObject({ pin: "none" });
    await studio.call("phone.set", { pin: PIN });
    expect(Object.keys(hub!.heads())).toEqual(["refs/heads/main"]);

    const done_ = await push();
    expect(done_).toEqual({ repo: "acme/shop", branch: `job/${id}`, base: "main", pushed: true, pr: { url: "https://github.com/acme/shop/pull/7", number: 7 } });
    expect(Object.keys(hub!.heads())).toEqual([`refs/heads/job/${id}`, "refs/heads/main"]);
    expect(hub!.state().pulls).toMatchObject([{ draft: true, body: (plan as unknown as { body: string }).body }]);
    expect(await no(push({ pin: WRONG })), "also when all is done").toEqual({ code: "pin_wrong", left: 4 });
    expect(await push()).toEqual(done_);
    expect(hub!.state().pulls).toHaveLength(1);
    const got = await phone.call("job.get", { id });
    expect(got).toMatchObject({ job: { result: { push: done_ } } });
    expect(JSON.stringify(got)).not.toMatch(/"push_error"|"pushing"/);

    await vi.waitFor(() => expect(readFileSync(path.join(f.dataDir, "audit.jsonl"), "utf8")).toContain('"step":"pull_request"'));
    const audit = readFileSync(path.join(f.dataDir, "audit.jsonl"), "utf8");
    const pins = audit.split("\n").filter((l) => l.includes('"phone.pin"')).map((l) => (JSON.parse(l) as { detail: unknown }).detail);
    expect(pins, "one line for each wrong try, none for a locked one").toEqual([{ result: "wrong", left: 4 }, ...[4, 3, 2, 1].map((left) => ({ result: "wrong", left })), { result: "locked" }, { result: "wrong", left: 4 }]);
    expect(audit).toContain('"kind":"remote","detail":{"method":"job.push"');
    expect(audit).toContain('"kind":"phone.set","detail":{"remove_pin":true}');
    for (const file of ["audit.jsonl", "phone.json", `jobs/${id}/job.json`, `jobs/${id}/events.jsonl`]) for (const pin of [PIN, WRONG]) expect(readFileSync(path.join(f.dataDir, file), "utf8"), file).not.toContain(pin);
    await next.jobs.shutdown();
  });

  it("gives a job to Codex, for Studio and for the phone, each AI with its own last model (T-280.5)", async () => {
    const { c, codex, client, root } = core();
    const phone = phoneOf(c);
    const ended = (id: string) => vi.waitFor(async () => expect(((await client.call("job.get", { id })) as { job: { state: string } }).job.state).toBe("done"), { timeout: 60_000, interval: 200 });
    expect(await client.call("job.check", { workspace: root, cli: "codex" })).toMatchObject({ ready: true });
    const { id } = await client.call<{ id: string }>("job.start", { workspace: root, goal: "g", criteria: ["c"], cli: "codex", model: "gpt-x" });
    await ended(id);
    expect(((await client.call("job.list")) as { jobs: unknown[] }).jobs).toEqual([expect.objectContaining({ id, cli: "codex", model: "gpt-x" })]);
    const project = (await client.call<{ projects: Array<{ id: string }> }>("phone.set", { allow: root })).projects[0]!.id;
    expect(await phone.call("job.projects")).toEqual({ projects: [{ id: project, name: path.basename(root), codex: { model: "gpt-x" } }] });
    expect(await phone.call("job.check", { project, cli: "codex" })).toMatchObject({ ready: true });
    const order = { project, goal: "Do it", criteria: ["works"], request_id: "bbbb-0001" };
    const code = (p: Promise<unknown>) => p.then(() => "ok", (e: { data?: { code?: string } }) => e.data?.code);
    expect(await code(phone.call("job.start", { ...order, cli: "other" }))).toBe("invalid");
    const second = await phone.call<{ id: string }>("job.start", { ...order, cli: "codex" });
    await ended(second.id);
    expect(codex.seen.threads.at(-1)).toMatchObject({ model: "gpt-x" });
    expect(await phone.call("job.get", { id: second.id })).toMatchObject({ job: { cli: "codex", model: "gpt-x" } });
    expect(((await phone.call("job.list")) as { jobs: Array<{ cli: string }> }).jobs.map((j) => j.cli)).toEqual(["codex", "codex"]);
    expect(await phone.call("job.start", { ...order, cli: "codex" }), "the same order").toEqual(second);
    expect(await code(phone.call("job.start", order)), "for the other AI it is another one").toBe("request_reused");
    // agy is not on this PC: said before the job, to the phone as a code.
    expect(await client.call("job.check", { workspace: root, cli: "agy" })).toMatchObject({ ready: false, problems: [{ code: "ai_missing" }] });
    expect(await phone.call("job.check", { project, cli: "agy" })).toMatchObject({ ready: false, problems: ["ai_missing"] });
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

  it("gives a job for the phone, answers and goes on, in an allowed project only (T-280.7)", async () => {
    const { f, c, ai, client, root } = core(true, [(t) => (t.write("a.txt", "two\n"), t.text.includes("Do it") ? report({ state: "stuck", question: "Which?" }) : done()), (t) => (t.write("a.txt", "three\n"), done())], true);
    const phone = phoneOf(c);
    const other = repoWith({ "b.txt": "1\n" });
    const code = (p: Promise<unknown>) => p.then(() => "ok", (e: { data?: { code?: string } }) => e.data?.code);
    const ended = (id: string, state: string) => vi.waitFor(async () => expect(((await phone.call("job.get", { id })) as { job: { state: string } }).job.state).toBe(state), { timeout: 60_000, interval: 200 });
    const order = { goal: "Do it", criteria: ["works"], request_id: "aaaa-0001" };
    expect(await phone.call("job.projects")).toEqual({ projects: [] });
    // A job of Studio, with the model Studio picked.
    const { id: first } = await client.call<{ id: string }>("job.start", { workspace: root, goal: "g", criteria: ["c"], model: "opus", effort: "low" });
    await ended(first, "done");

    const { projects } = await client.call<{ projects: Array<{ id: string }> }>("phone.set", { allow: root });
    const project = projects[0]!.id;
    // A PIN that was set and removed (T-319) takes nothing of what follows.
    await client.call("phone.set", { pin: "314159" });
    expect(await client.call("phone.set", { remove_pin: true })).toEqual({ projects, chats: true, approve: false, pin: "none" });
    expect(await phone.call("job.projects")).toEqual({ projects: [{ id: project, name: path.basename(root), model: "opus", effort: "low" }] });
    writeFileSync(path.join(root, "a.txt"), "mine\n");
    const check = await phone.call("job.check", { project });
    expect(check).toEqual({ ready: true, problems: [], uncommitted: 1, checks: "none", start: { branch: "main", title: "first", on_github: true } });
    git(root, "commit", "-aqm", "second");
    expect(await phone.call("job.check", { project })).toMatchObject({ start: { title: "second", on_github: false } });

    for (const x of [{ workspace: root }, { project: "nope" }, { project: root }, { workspace: other, project: undefined }]) {
      expect(await code(phone.call("job.check", x)), JSON.stringify(x)).toBe("not_allowed");
      expect(await code(phone.call("job.start", { ...order, ...x })), JSON.stringify(x)).toBe("not_allowed");
    }
    for (const x of [{ request_id: undefined }, { request_id: "x y" }, { goal: " " }, { criteria: [] }]) expect(await code(phone.call("job.start", { ...order, project, ...x })), JSON.stringify(x)).toBe("invalid");

    const { id } = await phone.call<{ id: string }>("job.start", { ...order, project, model: "haiku", workspace: other });
    await ended(id, "needs_you");
    expect(ai.seen.options, "of the last job there, not what the phone says").toMatchObject({ model: "opus", effort: "low" });
    const got = await phone.call<{ job: { ended_at: string }; events: Array<{ text: string }> }>("job.get", { id });
    expect(got).toMatchObject({ allowed: true, left_ms: expect.any(Number) as number, job: { paused: true, detail: "Which?", project: path.basename(root) } });
    expect(got.events.map((e) => e.text)).toContain("given from the phone");
    expect(JSON.stringify(got)).not.toMatch(/"request"|"hash"/);
    const asked = got.job.ended_at;
    expect(await code(phone.call("job.resume", { id, answer: "this" }))).toBe("asked_changed");
    expect(await code(phone.call("job.resume", { id, answer: "this", asked: "2026-01-01T00:00:00.000Z" }))).toBe("asked_changed");
    expect(await code(phone.call("job.resume", { id, asked }))).toBe("answer_needed");
    expect(await code(phone.call("job.resume", { id, asked, answer: "" }))).toBe("invalid");
    expect(await code(phone.call("job.resume", { id, asked, answer: `password=${"hunter2".repeat(2)}` }))).toBe("answer_secret");
    expect(await code(phone.call("job.resume", { id: "nope", asked, answer: "a" }))).toBe("no_job");
    expect(await code(phone.call("job.start", { ...order, project, request_id: "aaaa-0002" })), "the paused one keeps the sandbox").toBe("busy");
    expect(await phone.call("job.check", { project })).toMatchObject({ ready: false, problems: ["busy"], job: id });

    // Taken off the list, both ways are closed; stopping stays.
    await client.call("phone.set", { remove: project });
    expect(await code(phone.call("job.resume", { id, asked, answer: "that" }))).toBe("not_allowed");
    expect(await code(phone.call("job.start", { ...order, project }))).toBe("not_allowed");
    await client.call("phone.set", { allow: root });
    expect(await phone.call("job.resume", { id, asked, answer: "that" })).toEqual({ ok: true });
    expect(await code(phone.call("job.resume", { id, asked, answer: "that" })), "said twice").toMatch(/not_paused|asked_changed/);
    await ended(id, "done");
    expect(ai.sent.at(-1)).toContain("that");
    const audit = readFileSync(path.join(f.dataDir, "audit.jsonl"), "utf8");
    for (const m of ["job.start", "job.resume"]) expect(audit).toContain(`"kind":"remote","detail":{"method":"${m}"`);
    expect(audit).toContain('"kind":"phone.set"');
  });

  it("starts one job for one order of the phone, however often it comes (T-280.7)", async () => {
    const secret = "hunter2".repeat(2);
    const { f, c, client, root, open } = core(true, [(t) => (t.write("a.txt", "two\n"), done())]);
    let phone = phoneOf(c);
    const project = (await client.call<{ projects: Array<{ id: string }> }>("phone.set", { allow: root })).projects[0]!.id;
    const order = { project, goal: `Use password=${secret}`, criteria: ["works"], request_id: "bbbb-0001" };
    const code = (p: Promise<unknown>) => p.then(() => "ok", (e: { data?: { code?: string } }) => e.data?.code);
    const [a, b, other] = await Promise.all([phone.call<{ id: string }>("job.start", order), phone.call<{ id: string }>("job.start", { ...order, goal: ` ${order.goal}\n` }), code(phone.call("job.start", { ...order, goal: "Something else" }))]);
    expect(b).toEqual(a);
    expect(other).toBe("request_reused");
    await vi.waitFor(async () => expect(((await phone.call("job.get", { id: a.id })) as { job: { state: string } }).job.state).toBe("done"), { timeout: 60_000, interval: 200 });
    expect(await phone.call("job.start", order)).toEqual(a);

    // The goal is masked on the disk, and still the same order.
    await c.jobs.shutdown();
    const next = open();
    phone = phoneOf(next);
    expect(readFileSync(path.join(f.dataDir, "jobs", a.id, "job.json"), "utf8")).not.toContain(secret);
    expect(await phone.call("job.start", order)).toEqual(a);
    expect(await code(phone.call("job.start", { ...order, default_model: true }))).toBe("request_reused");
    expect(((await phone.call("job.list")) as { jobs: unknown[] }).jobs).toHaveLength(1);
    await next.jobs.shutdown();
  });

  it("never touches the installed sandbox from a test core", async () => {
    const { client, root } = core(false);
    expect(await client.call("job.check", { workspace: root })).toMatchObject({ ready: false, problems: [{ code: "sandbox_missing" }] });
    expect(await client.call("sandbox.setup"), "nor does it install").toEqual({ now: null, last: null, program: null });
    await expect(client.call("sandbox.install")).rejects.toThrow("off in this core");
  });
});

describe("the phone is thrown out while what it asked for is on its way", () => {
  /** Holds the next call of `method` until the phone is out. */
  const outDuring = (c: ReturnType<typeof createCoreWithSessions>, of: object, method: string) => {
    const methods = of as Record<string, (...a: unknown[]) => Promise<unknown>>;
    const real = methods[method]!;
    let go: (() => void) | undefined;
    const spy = vi.spyOn(methods, method).mockImplementationOnce(async function (this: unknown, ...a: unknown[]) {
      await new Promise<void>((r) => (go = r));
      return real.apply(this, a);
    });
    return async () => {
      await vi.waitFor(() => expect(go).toBeDefined(), { timeout: 30_000 });
      await c.sessions.phoneIsOut();
      go!();
      spy.mockRestore();
    };
  };
  const why = (p: Promise<unknown>) => p.then(() => "ok", (e: { message: string; data?: { code?: string } }) => e.data?.code ?? e.message);
  const early = [PhoneSettings.prototype, "projects"] as const;
  const late = [Jobs.prototype, "acquire"] as const;

  it.each([["as it came in", early], ["right before it would start", late]])("a job is not given, %s, and the next one can be", async (_, [of, method]) => {
    const { c, client, root } = core();
    const phone = phoneOf(c);
    const project = (await client.call<{ projects: Array<{ id: string }> }>("phone.set", { allow: root })).projects[0]!.id;
    const give = (n: number) => why(phone.call("job.start", { project, goal: "g", criteria: ["c"], request_id: `00000000-0000-4000-8000-00000000000${n}` }));
    const out = outDuring(c, of, method);
    const given = give(1);
    await out();
    expect(await given).toBe("phone_out");
    expect(await client.call("job.list")).toEqual({ jobs: [] });
    expect(await give(1)).toBe("ok");
    await vi.waitFor(async () => expect(((await client.call("job.list")) as { jobs: unknown[] }).jobs).toMatchObject([{ state: "done" }]), { timeout: 60_000, interval: 200 });
  });

  it("an answer does not reach the AI, and nothing is pushed", async () => {
    const { c, client, root, hub } = core(true, [(t) => (t.write("a.txt", "two\n"), report({ state: "stuck", question: "Which?" })), () => done()], true);
    const phone = phoneOf(c);
    await client.call("phone.set", { allow: root });
    await client.call("phone.set", { pin: "314159" });
    const { id } = await client.call<{ id: string }>("job.start", { workspace: root, goal: "g", criteria: ["c"] });
    const job = async () => ((await client.call("job.get", { id })) as { job: { state: string; paused?: true; ended_at: string; result?: { push?: unknown; push_error?: string } } }).job;
    await vi.waitFor(async () => expect(await job()).toMatchObject({ state: "needs_you", paused: true }), { timeout: 60_000, interval: 200 });
    const before = await job();
    const answer = () => why(phone.call("job.resume", { id, asked: before.ended_at, answer: "this" }));
    for (const [of, method] of [early, late]) {
      const out = outDuring(c, of, method);
      const answered = answer();
      await out();
      expect(await answered).toBe("phone_out");
      expect(await job()).toEqual(before);
    }
    expect(await answer()).toBe("ok");
    await vi.waitFor(async () => expect((await job()).state).toBe("done"), { timeout: 60_000, interval: 200 });

    const { token } = await phone.call<{ token: string }>("job.push_check", { id });
    const push = () => why(phone.call("job.push", { id, token, pin: "314159" }));
    const out = outDuring(c, ...early);
    const pushed = push();
    await out();
    expect(await pushed).toBe("phone_out");
    expect(hub!.state().pulls).toEqual([]);
    expect((await job()).result).not.toHaveProperty("push");
    expect((await job()).result).not.toHaveProperty("push_error");
    expect(await push()).toBe("ok");
    expect(hub!.state().pulls).toHaveLength(1);
  });
});
