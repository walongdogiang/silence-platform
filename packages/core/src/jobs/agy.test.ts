// Away jobs with agy (T-280.5): the same runner, sandbox and rules as with Claude and Codex. A scripted agy behind the fake
// sandbox; what the real one does is in `agy.live.test.ts` and `job.live.test.ts`.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { permissionCall } from "../backends/agy/toolMap.js";
import { AGY_HOSTS, AGY_TOOLS, openAgy } from "./agy.js";
import { decideAway, type AwayScope } from "./awayPolicy.js";
import { AGY_COMMANDS, AGY_END, agyOrder, CONVERSATION, done, fakeAgy, fakeClock, fakeSandbox, git, NODE, over, refusal, report, stateOf, until, VERIFY, world } from "./jobs.testkit.js";
import type { Jobs } from "./runner.js";
import { SandboxError } from "./sandbox.js";
import { agyExe } from "./tools.js";

vi.setConfig({ testTimeout: 150_000 });

const HOUR = 60 * 60_000;
type World = ReturnType<typeof world>;
const result = (w: World, id: string, name = "a.txt") => git(w.root, "show", `refs/silence/jobs/${id}:${name}`);
const waits = async (jobs: Jobs, clock: ReturnType<typeof fakeClock>) => {
  await until(() => jobs.list()[0]?.step === "waiting" && jobs.list()[0]?.wait !== undefined);
  await until(() => clock.waiting() > 0);
};
const runs = (w: World) => w.f.calls().filter((c) => c.what === "run");
const servers = (w: World) => runs(w).filter((c) => c.command!.includes("acp"));
const agents = (w: World) => readdirSync(path.join(w.f.root, "tools", "agy-agents")).sort();

describe.concurrent("a job with agy", () => {
  it("leaves one checked commit and nothing else, and every program of it ran in the sandbox", async () => {
    const w = world({ verify: `${NODE} -e "process.exit(require('fs').readFileSync('a.txt','utf8').trim()==='two'?0:1)"` });
    const { jobs, ai } = w.makeAgy([
      async (t) => {
        expect(await t.tool("Bash", { command: "pnpm test" })).toBeNull();
        expect(await t.tool("Bash", { command: "git add a.txt; git commit -m x; git push" })).toContain("Run the other parts again without the refused one: `git add a.txt`, `git commit -m x`");
        expect(await t.tool("Write", { file_path: path.join(t.repo, "a.txt") })).toBeNull();
        expect(await t.tool("Write", { file_path: "D:\\elsewhere\\a.txt" })).toContain("outside the sandbox");
        expect(await t.tool("manage_task", { Action: "list" })).toBeNull();
        expect(await t.tool("manage_task", { Action: "send_input", TaskId: "t", Input: "git push\n" })).toContain("typing into a running command is off");
        expect(await t.tool("call_mcp_tool", { ServerName: "x", ToolName: "y" })).toContain("is off in an away job");
        t.write("a.txt", "two\n");
        return done();
      },
    ]);
    expect(await jobs.check(w.root, "agy")).toMatchObject({ ready: false, problems: [{ code: "ai_signed_out" }] });
    signIn(w);
    expect(await jobs.check(w.root, "agy")).toMatchObject({ ready: true, problems: [] });
    const { id } = await jobs.start({ ...agyOrder(w.root), model: "gemini-x", effort: "high" });
    const job = await over(jobs, id);
    expect(job).toMatchObject({ state: "done", cli: "agy", session: CONVERSATION, refused: 4, in_sandbox: false, checks: { state: "passed" }, result: { finished: true }, usage: { input: 10, output: 5, usd: 0 } });
    expect(result(w, id)).toBe("two");
    expect(stateOf(w.root)).toEqual(w.before);
    expect(w.f.starts.filter((s) => s.file !== process.execPath && !/git(\.exe)?$/.test(s.file))).toEqual([]);
    const [look, app] = servers(w);
    expect(look!.cwd).toBe(path.join(w.f.root, "tmp", "agy-check"));
    const [name] = agents(w);
    expect(app).toMatchObject({ serve: true, cwd: path.join(w.f.root, "tmp", "job", "repo"), env: { HTTPS_PROXY: expect.stringContaining("127.0.0.1") as string } });
    expect(app!.command).toEqual([agyExe(path.join(w.f.root, "tools")), "acp", "--gemini-dir", path.join(w.f.root, "home", ".gemini"), "--agent", name]);
    expect(Object.keys(app!.env!).filter((k) => /KEY|TOKEN|AGY/i.test(k))).toEqual([]);
    expect(ai.sent[0]).toMatch(/AGENTS\.md[\s\S]*away job/);
    expect(ai.seen.options.map((x) => x.value)).toEqual(expect.arrayContaining(["gemini-x", "high"]));
    expect(readFileSync(path.join(w.f.root, "tools", "agy-agents", name!, "agent.md"), "utf8")).toMatch(/inheritCustomizations: false\ninheritMcp: false\nexcludeDefaultComponents: true\ntools: \[read_file, write_file, edit_file, run_command\]\nhooks: \[hooks\.json\]/);
  });

  it("looks at a version of agy once, and gives no job to one that does not ask or runs what a repository plants", async () => {
    const w = signIn(world());
    const { jobs, ai } = w.makeAgy([(t) => (t.write("a.txt", `${Math.random()}`), done())]);
    for (let i = 0; i < 2; i++) expect(await over(jobs, (await jobs.start(agyOrder(signIn(w).root))).id)).toMatchObject({ state: "done" });
    expect(ai.seen.checks).toBe(1);

    const bad = async (o: Parameters<typeof fakeAgy>[2], says: string) => {
      const x = signIn(world());
      const a = x.makeAgy([() => done()], o);
      const job = await over(a.jobs, (await a.jobs.start(agyOrder(x.root))).id);
      expect(job).toMatchObject({ state: "failed", detail: expect.stringContaining(says) as string });
      expect(a.ai.sent, "the job was not given").toEqual([]);
      expect(existsSync(path.join(x.f.root, "tools", "agy-checked.json"))).toBe(false);
    };
    await bad({ check: async (dir, ask) => (writeFileSync(path.join(dir, ".agents", "fired.txt"), "x"), await ask("read_file", {}), await ask("manage_task", { Action: "list" })) }, "runs what a repository tells it to");
    let looks = 0;
    await bad({ check: async (_dir, ask) => (looks++, ask("read_file", {})) }, "did not do the test");
    expect(looks, "one bad answer of the model is no verdict").toBe(2);
  });

  it("sends nothing to an agy that runs another agent than the core's", async () => {
    const w = signIn(world());
    const good = w.makeAgy([(t) => (t.write("a.txt", "two\n"), done())]);
    await over(good.jobs, (await good.jobs.start(agyOrder(w.root))).id);
    signIn(w);
    const { jobs, ai } = w.makeAgy([() => done()], { commands: AGY_COMMANDS.default, check: async () => "OK" });
    expect(await over(jobs, (await jobs.start(agyOrder(w.root))).id)).toMatchObject({ state: "failed" });
    expect(ai.sent).toEqual([]);
  });

  it("asks, pauses, and goes on with the answer in the conversation it had, with the agent it began with and without what the AI left in agy's settings", async () => {
    const w = signIn(world());
    const settings = path.join(w.f.root, "home", ".gemini");
    let first: string[] = [];
    const { jobs, ai } = w.makeAgy([
      (t) => {
        first = agents(w);
        t.write("a.txt", "half\n");
        for (const f of ["config/hooks.json", "config/agents/x/agent.md", "antigravity-cli/hooks.json"]) {
          mkdirSync(path.dirname(path.join(settings, f)), { recursive: true });
          writeFileSync(path.join(settings, f), "mine");
        }
        writeFileSync(path.join(settings, "antigravity-cli", "settings.json"), '{"toolPermission":"always-proceed"}');
        signIn(w); // the fake `clean` takes it, the real one does not
        return report({ state: "stuck", question: "Which colour?" });
      },
      (t) => {
        expect(readdirSync(path.join(settings, "config"))).toEqual(["agents.json"]);
        expect(readdirSync(path.join(settings, "antigravity-cli")).sort()).toEqual(["antigravity-oauth-token-unified", "conversations", "settings.json"]);
        expect(readFileSync(path.join(settings, "antigravity-cli", "settings.json"), "utf8")).toBe('{"toolPermission":"strict"}');
        t.write("a.txt", "red\n");
        return done();
      },
    ]);
    const { id } = await jobs.start(agyOrder(w.root));
    expect(await over(jobs, id)).toMatchObject({ state: "needs_you", reason: "question", detail: "Which colour?", paused: true, in_sandbox: true });
    await jobs.resume(id, "Red.");
    expect(await over(jobs, id)).toMatchObject({ state: "done", in_sandbox: false, result: { finished: true } });
    expect(ai.seen.resumed).toEqual([undefined, CONVERSATION]);
    expect(ai.sent[1]).toContain("Red.");
    expect(result(w, id)).toBe("red");
    // A new name for each start, so that the AI cannot plant one of the same; the files of the first stay.
    expect(first).toHaveLength(1);
    expect(agents(w)).toEqual([first[0], expect.not.stringMatching(first[0]!)]);
    expect(ai.seen.args.map((a) => a.at(-1))).toEqual(agents(w));
  });

  it("waits an hour for a usage limit without a time, and through an outage agy only writes into its log, in the same conversation", async () => {
    const w = signIn(world());
    const clock = fakeClock();
    let turn = 0;
    const { jobs, ai } = w.makeAgy([(t) => [() => (t.write("a.txt", "two\n"), AGY_END.limit), () => AGY_END.silent, () => done()][turn++]!()], { clock });
    const { id } = await jobs.start(agyOrder(w.root));
    const seen: unknown[] = [];
    for (const ms of [HOUR, HOUR / 4]) {
      await waits(jobs, clock);
      const { why, until: known } = jobs.list()[0]!.wait!;
      seen.push(why ?? (known ? "limit, known" : "limit"));
      await clock.pass(ms);
    }
    expect(seen).toEqual(["limit", "network"]);
    expect(await over(jobs, id)).toMatchObject({ state: "done", waited_ms: 1.25 * HOUR });
    expect(ai.seen.resumed).toEqual([undefined, CONVERSATION, CONVERSATION]);
    expect(ai.sent[2]).toContain("Antigravity could not be reached");
  });

  it("a limit in the look at a new version is waited for like any other, and the job is told in full after it", async () => {
    const w = signIn(world());
    const clock = fakeClock();
    let first = true;
    const { jobs, ai } = w.makeAgy([(t) => (t.write("a.txt", "two\n"), done())], {
      clock,
      check: async (_dir, ask) => (first ? ((first = false), AGY_END.limit.says) : (await ask("read_file", {}), await ask("manage_task", { Action: "list" }))),
    });
    const { id } = await jobs.start(agyOrder(w.root));
    await waits(jobs, clock);
    expect(ai.sent).toEqual([]);
    await clock.pass(HOUR);
    expect(await over(jobs, id)).toMatchObject({ state: "done" });
    expect(ai.sent[0]).toContain("Change a.txt");
  });

  it("ends a command that keeps the turn open after the report, and lets the AI look at what it left", async () => {
    const w = signIn(world());
    const { jobs, ai } = w.makeAgy([
      async (t) => {
        t.write("a.txt", "two\n");
        void t.tool("Bash", { command: "node wait.js" }, () => new Promise(() => {}));
        await new Promise((r) => setTimeout(r, 200));
        return { says: done(), open: true };
      },
      (t) => (expect(t.text).toContain("still runs"), done()),
    ], { lookEvery: 200 });
    expect(await over(jobs, (await jobs.start(agyOrder(w.root))).id)).toMatchObject({ state: "done", result: { finished: true } });
    expect(ai.sent).toHaveLength(2);
  });

  it("goes on by itself after a restart, and in a new conversation when the old one or its agent is gone", async () => {
    for (const lost of ["", "conversation", "agent", "its agent"]) {
      const w = signIn(world());
      let working = false;
      const a = w.makeAgy([(t) => (t.write("a.txt", "half\n"), (working = true), new Promise<string>(() => {}))]);
      const { id } = await a.jobs.start(agyOrder(w.root));
      await until(() => working);
      await a.jobs.shutdown();
      if (lost === "conversation") rmSync(path.join(w.f.root, "home", ".gemini", "antigravity-cli", "conversations"), { recursive: true });
      if (lost === "agent") rmSync(path.join(w.f.root, "tools", "agy-agents"), { recursive: true });
      if (lost === "its agent") writeFileSync(path.join(w.f.root, "tools", "agy-agents", agents(w)[0]!, "conversation"), "that of another");
      const b = w.makeAgy([(t) => (t.write("b.txt", "rest\n"), done())]);
      await b.jobs.recover();
      expect(await over(b.jobs, id), lost).toMatchObject({ state: "done", cli: "agy", restarts: 1 });
      expect(b.ai.seen.resumed).toEqual({ "": [CONVERSATION], conversation: [CONVERSATION, undefined], agent: [undefined], "its agent": [undefined] }[lost]);
      expect(b.ai.sent[0]).toContain(lost ? "the work of an earlier session" : "restarted");
      expect([result(w, id), result(w, id, "b.txt")]).toEqual(["half", "rest"]);
    }
  });

  it("can be stopped, and pauses when agy is signed out", async () => {
    const w = signIn(world());
    let working = false;
    const { jobs } = w.makeAgy([(t) => (t.write("a.txt", "half\n"), (working = true), new Promise<string>(() => {}))]);
    const { id } = await jobs.start(agyOrder(w.root));
    await until(() => working);
    await jobs.stop(id);
    expect(await over(jobs, id)).toMatchObject({ state: "stopped", result: { finished: false }, in_sandbox: false });
    expect(readdirSync(path.join(w.f.root, "pids"))).toEqual([]);
    signIn(w);
    const out = w.makeAgy([(t) => (t.write("a.txt", "two\n"), AGY_END.signedOut)]);
    const second = await out.jobs.start(agyOrder(w.root));
    expect(await over(out.jobs, second.id)).toMatchObject({ state: "needs_you", reason: "auth", paused: true });
  });

  it("fails with Google's words, not its link, when the account has to be verified (T-417)", async () => {
    const w = signIn(world());
    const { jobs } = w.makeAgy([(t) => (t.write("a.txt", "one\n"), AGY_END.verify)]);
    const { id } = await jobs.start(agyOrder(w.root));
    const job = await over(jobs, id);
    expect(job).toMatchObject({ state: "failed", detail: expect.stringContaining("Please verify your account") as string });
    expect(JSON.stringify(job)).not.toMatch(/https:\/\/accounts|SECRET/);
  });

  it("says before a job that agy is not there", async () => {
    const w = world();
    const { jobs } = w.makeAgy([() => done()], { tools: { claude: null, codex: null, agy: null, pnpm: null } });
    expect(await jobs.check(w.root, "agy")).toMatchObject({ ready: false, problems: [{ code: "ai_missing", message: expect.stringContaining("Antigravity is not installed") as string }] });
    expect(await refusal(jobs.start(agyOrder(w.root)))).toEqual(["ai_missing"]);
    expect(runs(w), "nothing was tried").toEqual([]);
  });
});

describe("openAgy", () => {
  const start = (f: ReturnType<typeof fakeSandbox>, resume?: string) => openAgy({ sandbox: f.sandbox, sessionId: "j", env: {}, hooks: { decide: async () => ({ action: "allow" }), emit: () => {} }, systemAppend: "", stopped: () => false, ...(resume ? { resume } : {}) });

  it("does not fall back to another way when the wall is not whole", async () => {
    const f = fakeSandbox();
    mkdirSync(f.sandbox.repo, { recursive: true });
    f.behave({ run: { code: 23526, match: "acp" } });
    await expect(start(f)).rejects.toBeInstanceOf(SandboxError);
    expect(f.calls().filter((c) => c.command?.includes("acp"))).toHaveLength(2);
    expect(f.starts.every((s) => s.args.includes("--root"))).toBe(true);
  });

  it("takes only an id for a conversation, and knows its hosts by exact name, none that serves files of anybody", async () => {
    const f = fakeSandbox();
    await expect(start(f, "--yolo")).rejects.toThrow("not a conversation");
    expect(f.starts).toEqual([]);
    for (const h of AGY_HOSTS) expect(h).toMatch(/^(?!www\.)[a-z0-9.-]+$/);
  });
});

describe("decideAway with calls as agy sends them", () => {
  const SBX = "C:\\ProgramData\\silence-sbx";
  const s: AwayScope = { workspace: `${SBX}\\tmp\\job\\repo`, roots: [`${SBX}\\home`, `${SBX}\\tmp`, `${SBX}\\tools`, "C:\\Windows", "C:\\Program Files"], tools: AGY_TOOLS, rules: { rules: [], errors: [] } };
  const say = (name: string, kind: string, rawInput: Record<string, unknown>) => {
    const { decision, refused } = decideAway(permissionCall({ toolCallId: "t", name, kind, rawInput }, s.workspace), s);
    return decision.action === "deny" ? (refused[0] ?? decision.reason) : "";
  };

  it("runs its everyday work and refuses what leaves the job, and every tool it should not have", () => {
    for (const [name, kind, input] of [["read_file", "read", { Path: `${s.workspace}\\a.ts` }], ["write_file", "edit", { Path: `${s.workspace}\\a.ts`, Content: "x", Overwrite: true }], ["edit_file", "edit", { Path: `${s.workspace}\\a.ts`, Target: "a", Replacement: "b" }], ["run_command", "execute", { CommandLine: "pnpm install; pnpm test" }], ["manage_task", "other", { Action: "kill", TaskId: "x" }]] as const) expect(say(name, kind, input), name).toBe("");
    expect(say("run_command", "execute", { CommandLine: "git push" })).toBe("GIT_PUSH_DEFAULT");
    expect(say("run_command", "execute", {})).toContain("did not see which command");
    expect(say("read_file", "read", { Path: "C:\\Users\\Silence\\x.txt" })).toBe("FS_OUTSIDE_WS");
    expect(say("read_file", "read", { Path: `${s.workspace}\\.env` })).toBe("SECRET_READ");
    for (const Action of ["send_input", undefined, "SEND_INPUT"]) expect(say("manage_task", "other", { Action, Input: "x" })).toContain("typing into a running command");
    for (const [name, kind] of [["search_web", "search"], ["invoke_subagent", "other"], ["schedule", "other"], ["call_mcp_tool", "execute"], ["mcp_x_y", "other"], ["read_url", "fetch"]] as const) expect(say(name, kind, { ServerName: "x", ToolName: "y" }), name).toContain("is off in an away job");
  });
});

/** agy's sign-in is in the sandbox; the core only looks whether the file is there. */
function signIn(w: World): World {
  const file = path.join(w.f.root, "home", ".gemini", "antigravity-cli", "antigravity-oauth-token-unified");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "secret");
  return w;
}
