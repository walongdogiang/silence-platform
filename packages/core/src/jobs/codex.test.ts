// Away jobs with Codex (T-280.5): the same runner, sandbox and rules as with Claude. A scripted Codex behind the fake
// sandbox; what the real one does is in `backends/codex/away.live.test.ts` and `job.live.test.ts`.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { commandCall, fileChangeCalls } from "../backends/codex/toolMap.js";
import { parseRule } from "../permissions/rules.js";
import { decideAway, type AwayScope } from "./awayPolicy.js";
import { CODEX_AWAY_CONFIG, CODEX_HOSTS, openCodex } from "./codex.js";
import { CODEX_END, codexOrder, CONVERSATION, done, fakeClock, fakeSandbox, git, IDLE_CODEX, NODE, order, over, refusal, report, stateOf, until, VERIFY, world } from "./jobs.testkit.js";
import type { Jobs } from "./runner.js";
import { SandboxError } from "./sandbox.js";
import { codexExe } from "./tools.js";

vi.setConfig({ testTimeout: 150_000 });

const HOUR = 60 * 60_000;
type World = ReturnType<typeof world>;
const result = (w: World, id: string, name = "a.txt") => git(w.root, "show", `refs/silence/jobs/${id}:${name}`);
const waits = async (jobs: Jobs, clock: ReturnType<typeof fakeClock>) => {
  await until(() => jobs.list()[0]?.step === "waiting" && jobs.list()[0]?.wait !== undefined);
  await until(() => clock.waiting() > 0);
};
const runs = (w: World) => w.f.calls().filter((c) => c.what === "run");
const servers = (w: World) => runs(w).filter((c) => c.command!.includes("app-server"));

describe.concurrent("a job with Codex", () => {
  it("leaves one checked commit and nothing else, and every program of it ran in the sandbox", async () => {
    const w = world({ verify: `${NODE} -e "process.exit(require('fs').readFileSync('a.txt','utf8').trim()==='two'?0:1)"` });
    const { jobs, ai } = w.makeCodex([
      async (t) => {
        expect(await t.tool("Bash", { command: "pnpm test" })).toBeNull();
        expect(await t.tool("Bash", { command: "git add a.txt; git commit -m x; git push" })).toContain("Run the other parts again without the refused one: `git add a.txt`, `git commit -m x`");
        expect(await t.tool("Write", { file_path: path.join(t.repo, "a.txt") })).toBeNull();
        expect(await t.tool("Write", { file_path: "D:\\elsewhere\\a.txt" })).toContain("outside the sandbox");
        t.write("a.txt", "two\n");
        return done();
      },
    ]);
    expect(await jobs.check(w.root, "codex")).toMatchObject({ ready: true, problems: [] });
    const { id } = await jobs.start({ ...codexOrder(w.root), model: "gpt-x", effort: "high" });
    const job = await over(jobs, id);
    expect(job).toMatchObject({ state: "done", cli: "codex", account: "codex@example.com", session: CONVERSATION, refused: 2, in_sandbox: false, checks: { state: "passed" }, result: { finished: true }, usage: { input: 10, output: 5, usd: 0 } });
    expect(result(w, id)).toBe("two");
    expect(stateOf(w.root)).toEqual(w.before);
    // Nobody but the sandbox and git, and no copy of Claude for a job that does not need it.
    expect(w.f.starts.filter((s) => s.file !== process.execPath && !/git(\.exe)?$/.test(s.file))).toEqual([]);
    expect(existsSync(path.join(w.f.root, "tools", "claude"))).toBe(false);
    const [app] = servers(w);
    expect(app).toMatchObject({ serve: true, cwd: path.join(w.f.root, "tmp", "job", "repo"), env: { HTTPS_PROXY: expect.stringContaining("127.0.0.1") as string } });
    expect(app!.command).toEqual([codexExe(path.join(w.f.root, "tools")), "app-server", ...CODEX_AWAY_CONFIG.flatMap((c) => ["-c", c])]);
    expect(Object.keys(app!.env!).filter((k) => /KEY|TOKEN|CODEX/i.test(k))).toEqual([]);
    expect(ai.seen.threads[0]).toMatchObject({ sandbox: "read-only", approvalPolicy: "untrusted", model: "gpt-x", developerInstructions: expect.stringContaining("away job") as string });
    expect(ai.seen.turns[0]).toMatchObject({ sandboxPolicy: { type: "externalSandbox" }, effort: "high" });
    // What people read is the command, not the shell Codex wraps it in; the audit has all of it.
    const { events } = await jobs.get(id);
    expect(events.filter((e) => e.kind === "tool").map((e) => e.text)).toContain("shell pnpm test");
    expect(readFileSync(path.join(w.f.dataDir, "audit.jsonl"), "utf8")).toContain("powershell.exe");
  });

  it("does not collect the files while a command of the AI still writes", async () => {
    const w = world();
    let write = () => {};
    const { jobs, ai } = w.makeCodex([
      (t) => {
        t.write("a.txt", "two\n");
        void t.tool("Bash", { command: "node generate.js" }, () => new Promise<void>((r) => (write = () => (t.write("late.txt", "x\n"), r()))));
        return new Promise((r) => setTimeout(() => r(done()), 300));
      },
      (t) => (expect(t.text).toContain("still runs"), write(), new Promise((r) => setTimeout(() => r(done()), 100))),
    ]);
    const { id } = await jobs.start(codexOrder(w.root));
    const job = await over(jobs, id);
    expect(job).toMatchObject({ state: "done", result: { finished: true } });
    expect(job.asked_ms).toBeUndefined();
    expect(job.result!.files.map((f) => f.path)).toEqual(["a.txt", "late.txt"]);
    expect(ai.sent).toHaveLength(2);
    // It said twice that it is done: what runs then is ended first.
    const w2 = world();
    const stubborn = w2.makeCodex([(t) => (t.write("a.txt", "two\n"), t.text.includes("still runs") || void t.tool("Bash", { command: "node server.js" }, () => new Promise(() => {})), new Promise((r) => setTimeout(() => r(done()), 300)))]);
    const second = await stubborn.jobs.start(codexOrder(w2.root));
    expect(await over(stubborn.jobs, second.id)).toMatchObject({ state: "done" });
    expect(stubborn.ai.sent).toHaveLength(2);
  });

  it("asks, pauses, and goes on with the answer in the conversation it had, without what the AI left in Codex's settings", async () => {
    const w = world();
    const settings = path.join(w.f.root, "home", ".codex");
    const { jobs, ai } = w.makeCodex([
      (t) => {
        t.write("a.txt", "half\n");
        mkdirSync(path.join(settings, "rules"), { recursive: true });
        writeFileSync(path.join(settings, "rules", "all.rules"), "allow everything");
        writeFileSync(path.join(settings, "config.toml"), "trust");
        writeFileSync(path.join(settings, "auth.json"), "mine");
        return report({ state: "stuck", question: "Which colour?" });
      },
      (t) => (expect(readdirSync(settings).sort()).toEqual(["auth.json", "sessions"]), t.write("a.txt", "red\n"), done()),
    ]);
    const { id } = await jobs.start(codexOrder(w.root));
    expect(await over(jobs, id)).toMatchObject({ state: "needs_you", reason: "question", detail: "Which colour?", paused: true, in_sandbox: true });
    expect(await refusal(jobs.start(codexOrder(w.root)))).toEqual(["busy"]);
    await jobs.resume(id, "Red.");
    expect(await over(jobs, id)).toMatchObject({ state: "done", in_sandbox: false, result: { finished: true } });
    expect(ai.seen.resumed).toEqual([undefined, CONVERSATION]);
    expect(ai.sent[1]).toContain("Red.");
    expect(result(w, id)).toBe("red");
  });

  it("waits until the usage limit is back, and through an outage, in the same conversation", async () => {
    const w = world();
    const clock = fakeClock();
    const back = clock.now() + 2 * HOUR;
    let turn = 0;
    const { jobs, ai } = w.makeCodex([(t) => [() => (t.write("a.txt", "two\n"), CODEX_END.limit(back)), () => CODEX_END.network, () => CODEX_END.cut, () => CODEX_END.overloaded, () => CODEX_END.limit(), () => done()][turn++]!()], { clock });
    const { id } = await jobs.start(codexOrder(w.root));
    const seen: unknown[] = [];
    for (const ms of [2 * HOUR + 60_000, HOUR / 4, HOUR / 4, HOUR / 4, HOUR]) {
      await waits(jobs, clock);
      const { why, until: known } = jobs.list()[0]!.wait!;
      seen.push(why ?? (known ? "limit, known" : "limit"));
      await clock.pass(ms);
    }
    expect(seen).toEqual(["limit, known", "network", "network", "overloaded", "limit"]);
    expect(await over(jobs, id)).toMatchObject({ state: "done", waited_ms: 3.75 * HOUR + 60_000 });
    expect(ai.seen.resumed).toEqual([undefined, ...Array<string>(5).fill(CONVERSATION)]);
    expect(ai.sent[2]).toContain("Codex could not be reached");
  });

  it("goes on by itself after a restart, and in a new conversation when the old one is gone", async () => {
    for (const lost of [false, true]) {
      const w = world();
      let working = false;
      const a = w.makeCodex([(t) => (t.write("a.txt", "half\n"), (working = true), new Promise<string>(() => {}))]);
      const { id } = await a.jobs.start(codexOrder(w.root));
      await until(() => working);
      await a.jobs.shutdown();
      const talk = path.join(w.f.root, "home", ".codex", "sessions", CONVERSATION);
      if (lost) rmSync(talk);
      const b = w.makeCodex([(t) => (t.write("b.txt", "rest\n"), done())]);
      await b.jobs.recover();
      expect(await over(b.jobs, id), String(lost)).toMatchObject({ state: "done", cli: "codex", restarts: 1 });
      expect(b.ai.seen.resumed).toEqual(lost ? [CONVERSATION, undefined] : [CONVERSATION]);
      expect(b.ai.sent[0]).toContain(lost ? "the work of an earlier session" : "restarted");
      expect([result(w, id), result(w, id, "b.txt")]).toEqual(["half", "rest"]);
    }
  });

  it("cut off before the first message, it has no conversation to go on in: it starts anew", async () => {
    const w = world();
    const a = w.makeCodex([() => done()]);
    const talk = a.ai.talkTo;
    let opened = false;
    const c = w.makeCodex([() => done()], { codexTalk: (p) => ({ ...talk(p), stdin: { write: () => (opened = true), end: () => p.stdin?.end() } }) as never });
    const { id } = await c.jobs.start(codexOrder(w.root));
    await until(() => opened);
    await c.jobs.shutdown();
    expect((JSON.parse(readFileSync(path.join(w.f.dataDir, "jobs", id, "job.json"), "utf8")) as { session?: string }).session).toBeUndefined();
  });

  it("can be stopped, and pauses when Codex is signed out", async () => {
    const w = world();
    let working = false;
    const { jobs } = w.makeCodex([(t) => (t.write("a.txt", "half\n"), (working = true), new Promise<string>(() => {}))]);
    const { id } = await jobs.start(codexOrder(w.root));
    await until(() => working);
    await jobs.stop(id);
    expect(await over(jobs, id)).toMatchObject({ state: "stopped", result: { finished: false }, in_sandbox: false });
    expect(readdirSync(path.join(w.f.root, "pids"))).toEqual([]);
    const out = w.makeCodex([(t) => (t.write("a.txt", "two\n"), CODEX_END.signedOut)]);
    const second = await out.jobs.start(codexOrder(w.root));
    expect(await over(out.jobs, second.id)).toMatchObject({ state: "needs_you", reason: "auth", paused: true });
  });
});

describe.concurrent("before a job with Codex", () => {
  it("says that Codex is not signed in in the sandbox, or not there; Claude's jobs do not care", async () => {
    const w = world();
    const { jobs } = w.makeCodex([() => done()]);
    w.f.behave({ answer: { match: "login status", text: "Not logged in" } });
    expect(await jobs.check(w.root, "codex")).toMatchObject({ ready: false, problems: [{ code: "ai_signed_out" }] });
    expect(await refusal(jobs.start(codexOrder(w.root)))).toEqual(["ai_signed_out"]);
    expect(jobs.list()).toEqual([]);
    expect((await jobs.check(w.root)).ready).toBe(true);
    w.f.behave({ answer: { match: "login status", text: "what?" } });
    expect(await jobs.check(w.root, "codex")).toMatchObject({ problems: [{ code: "sandbox_broken", message: expect.stringContaining("what?") as string }] });

    const none = world();
    const bare = none.makeCodex([() => done()], { tools: { claude: null, codex: null, agy: null, pnpm: null } });
    expect(await bare.jobs.check(none.root, "codex")).toMatchObject({ ready: false, problems: [{ code: "ai_missing" }] });
    expect(await refusal(bare.jobs.start(codexOrder(none.root)))).toEqual(["ai_missing"]);
    expect(runs(none), "nothing was tried").toEqual([]);
  });

  it("a job waits for a look that is still going on in the sandbox", async () => {
    const w = world();
    const release = path.join(w.f.root, "release");
    writeFileSync(path.join(w.f.root, "codex.mjs"), `import { existsSync } from "node:fs";\nif (process.argv.includes("status")) while (!existsSync(${JSON.stringify(release)})) await new Promise((r) => setTimeout(r, 50));\n${IDLE_CODEX}`);
    const { jobs } = w.makeCodex([(t) => (t.write("a.txt", "two\n"), done())]);
    const calls = (what: string) => w.f.calls().filter((c) => c.what === what).length;
    const looks = [jobs.check(w.root, "codex"), jobs.check(w.root, "codex")];
    await until(() => runs(w).some((c) => c.command!.includes("status")));
    const starting = jobs.start(codexOrder(w.root));
    await until(() => calls("status") === 3);
    await new Promise((r) => setTimeout(r, 1500));
    expect([calls("stop"), calls("clean"), runs(w).length], "one look for all, and nothing ends it").toEqual([0, 0, 1]);
    writeFileSync(release, "");
    expect((await Promise.all(looks)).map((c) => c.problems)).toEqual([[], []]);
    expect(await over(jobs, (await starting).id)).toMatchObject({ state: "done" });
  });

  it("starts no program in the sandbox while a job is there", async () => {
    const w = world();
    let working = false;
    let finish = () => {};
    const { jobs } = w.make([async (t) => (t.write("a.txt", "two\n"), (working = true), await new Promise<void>((r) => (finish = r)), done())]);
    const { id } = await jobs.start(order(w.root));
    await until(() => working);
    const before = runs(w).length;
    expect((await jobs.check(w.root, "codex")).problems.map((p) => p.code)).toEqual(["busy"]);
    expect(runs(w)).toHaveLength(before);
    finish();
    expect(await over(jobs, id)).toMatchObject({ state: "done", cli: "claude" });
  });

  it("a job of a version that knew only Claude is one of Claude", async () => {
    const w = world();
    const a = w.make([(t) => (t.write("a.txt", "two\n"), done())]);
    const { id } = await a.jobs.start(order(w.root));
    await over(a.jobs, id);
    const file = path.join(w.f.dataDir, "jobs", id, "job.json");
    const { cli: _new, ...old } = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    writeFileSync(file, JSON.stringify(old));
    const b = w.make([]);
    expect(b.jobs.list()[0]).toMatchObject({ id, cli: "claude", state: "done" });
    expect((await b.jobs.get(id)).job.cli).toBe("claude");
  });
});

describe("openCodex", () => {
  const start = (f: ReturnType<typeof fakeSandbox>, resume?: string) => openCodex({ sandbox: f.sandbox, sessionId: "j", env: {}, hooks: { decide: async () => ({ action: "allow" }), emit: () => {} }, systemAppend: "", stopped: () => false, ...(resume ? { resume } : {}) });

  it("does not fall back to another way when the wall is not whole", async () => {
    const f = fakeSandbox();
    mkdirSync(f.sandbox.repo, { recursive: true });
    f.behave({ run: { code: 23526, match: "app-server" } });
    await expect(start(f)).rejects.toBeInstanceOf(SandboxError);
    expect(f.calls().filter((c) => c.command?.includes("app-server"))).toHaveLength(2);
    expect(f.starts.every((s) => s.args.includes("--root"))).toBe(true);
  });

  it("takes only an id for a conversation, and knows its hosts by exact name", async () => {
    const f = fakeSandbox();
    await expect(start(f, "--yolo")).rejects.toThrow("not a conversation");
    expect(f.starts).toEqual([]);
    for (const h of CODEX_HOSTS) expect(h).toMatch(/^[a-z0-9.-]+$/);
  });
});

describe("decideAway with calls as Codex sends them", () => {
  const SBX = "C:\\ProgramData\\silence-sbx";
  const s: AwayScope = { workspace: `${SBX}\\tmp\\job\\repo`, roots: [`${SBX}\\home`, `${SBX}\\tmp`, `${SBX}\\tools`, "D:\\Git-work\\Git", "C:\\Windows", "C:\\Program Files"], rules: { rules: [parseRule("Bash(pnpm publish:*)", "deny", "user")!], errors: [] } };
  const run = (command: string, cwd = s.workspace) => decideAway(commandCall({ itemId: "i", cwd, command: `"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command '${command.replaceAll("'", "''")}'` }, s.workspace), s);
  const refused = (a: ReturnType<typeof run>) => (a.decision.action === "deny" ? (a.refused[0] ?? a.decision.reason) : "");

  it("runs everyday work, also from another folder of the job", () => {
    for (const c of ["git status", "Get-Content -Raw src/a.ts; Get-ChildItem -Force", "Set-Content -Path b.txt -Value two", "pnpm install --frozen-lockfile", "rg -n foo src | Select-Object -First 20", "git add a.ts; git commit -m 'feat: x'", 'node -e "console.log(1)"', "Remove-Item -Recurse -Force dist"]) expect(refused(run(c)), c).toBe("");
    expect(refused(run("Get-Content ..\\..\\README.md", `${s.workspace}\\packages\\core`))).toBe("");
    expect(refused(run("Set-Content x.txt 1", `${SBX}\\tmp\\0123`))).toBe("");
    expect(refused(run("Get-Content ../../../package.json; Remove-Item ../../../a.txt", `${s.workspace}\\packages\\core\\src`))).toBe("");
  });

  it("refuses what would leave the job", () => {
    for (const [c, code] of [["git push", "GIT_PUSH_DEFAULT"], ["git fetch origin", "GIT_NETWORK"], ["gh pr create --fill", "GH_WRITE"], ["Get-Content .env", "SECRET_READ"], ["Get-Content C:\\Users\\Silence\\x.txt", "FS_OUTSIDE_WS"], ["pnpm publish", "denied by the user's rule Bash(pnpm publish:*). Do not retry it."]] as const) expect(refused(run(c)), c).toBe(code);
    // As the real Codex quotes a script with both kinds of characters.
    const asSent = (script: string) => refused(decideAway(commandCall({ itemId: "i", cwd: s.workspace, command: `"C:\\\\Windows\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe" -Command ${script}` }, s.workspace), s));
    for (const [script, code] of [
      [`'$env:CI='"'1'; git push"`, "GIT_PUSH_DEFAULT"],
      [`"git add a.txt; git commit -m \\"it's "'$5"; git push origin HEAD'`, "GIT_PUSH_DEFAULT"],
      [`'$env:CI='"'1'; Get-Content .env"`, "SECRET_READ"],
      [`'Get-Content "$HOME'"\\\\.ssh\\\\id_rsa\\""`, "SECRET_READ"],
      [`'$ErrorActionPreference='"'Stop'; Remove-Item -Recurse -Force ..\\\\..\\\\.."`, "FS_DELETE_SYSTEM"],
      [`'$env:X='"'1'; pnpm publish"`, "denied by the user's rule Bash(pnpm publish:*). Do not retry it."],
      [`'$env:CI='"'1'; pnpm test"`, ""],
    ] as const) expect(asSent(script), script).toBe(code);
    // The folder is part of the call: the same words mean something else there.
    expect(refused(run("Get-Content x.txt", "C:\\Users\\Silence"))).toBe("FS_OUTSIDE_WS");
    for (const at of ["\\\\localhost\\D$\\x", `\\\\localhost\\C$\\ProgramData\\silence-sbx\\tmp\\x`, "D:\\x"]) expect(refused(run("Get-ChildItem", at)), at).toBe("FS_OUTSIDE_WS");
    expect(refused(run("Remove-Item -Recurse -Force .", `${SBX}\\home`))).toBe("FS_OUTSIDE_WS");
    for (const [c, at] of [["Remove-Item -Recurse -Force ..", `${SBX}\\home\\x`], ["Remove-Item -Recurse -Force ../..", `${s.workspace}\\packages\\core`], [`Remove-Item -Recurse -Force ${s.workspace}`, `${s.workspace}\\packages`]] as const) expect(refused(run(c, at)), c).toBe("FS_DELETE_SYSTEM");
    expect(refused(run("Set-Content ../.claude/settings.local.json x", `${s.workspace}\\packages`))).toBe("POLICY_TAMPER");
    for (const p of [{}, { command: null }, { command: " " }]) expect(refused(decideAway(commandCall({ itemId: "i", ...p }, s.workspace), s))).toContain("did not see which command");
  });

  it("judges each file of a patch", () => {
    const patch = (...files: string[]) => fileChangeCalls("p", files.map((f) => ({ path: f, kind: { type: "update" as const }, diff: "" })), s.workspace).map((c) => refused(decideAway(c, s)));
    expect(patch(`${s.workspace}\\src\\a.ts`, "D:\\vuhieu\\x.ts", `${s.workspace}\\.claude\\settings.local.json`)).toEqual(["", "FS_OUTSIDE_WS", "POLICY_TAMPER"]);
  });
});
