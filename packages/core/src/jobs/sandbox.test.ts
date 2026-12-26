import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { utimesSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { fakeGitHub, fakeSandbox, leftIn, repoWith } from "./jobs.testkit.js";
import { collect, type Done, exitText, launcherEnv, Procs } from "./proc.js";
import { sandboxFailure, SandboxError } from "./sandbox.js";
import { CODEX_BIN, codexExe, findTools, syncTools } from "./tools.js";

const node = process.execPath;
const alive = (pid: number) => spawnSync(node, ["-e", `try { process.kill(${pid}, 0) } catch { process.exit(1) }`], { windowsHide: true }).status === 0;

describe("running in the sandbox", () => {
  it("passes input, output and the exit code", async () => {
    const f = fakeSandbox();
    const r = await f.sandbox.run([node, "-e", "process.stdin.on('data',d=>process.stdout.write(d)).on('end',()=>process.exit(7))"], { timeoutMs: 20_000, input: Buffer.from("hi") });
    expect([r.code, r.stdout.toString()]).toEqual([7, "hi"]);
    expect(f.calls()[0]).toMatchObject({ what: "run", cwd: path.join(f.root, "tmp") });
    expect(f.starts.every((s) => s.args.includes("--root") && s.cwd === f.dataDir)).toBe(true);
  });

  it("stops the job when the wall is not whole, after one more try", async () => {
    const f = fakeSandbox();
    f.behave({ run: { code: 23526 } });
    const e = await f.sandbox.run([node, "-e", ""], { timeoutMs: 20_000 }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(SandboxError);
    expect((e as SandboxError).code).toBe("wall");
    expect((e as SandboxError).details[0]).toContain("unplug it");
    expect(f.calls().length).toBe(2);
    f.behave({ run: { code: 23525, times: 1 } });
    expect((await f.sandbox.run([node, "-e", ""], { timeoutMs: 20_000, input: Buffer.alloc(0) })).code).toBe(0);
  });

  it("does not take a command's own exit code for the sandbox's", async () => {
    expect(sandboxFailure(23526, "some program said so")).toBeNull();
    expect(sandboxFailure(1, "silence-sandbox: wall: x")).toBeNull();
    expect(sandboxFailure(23525, "silence-sbx-runner: no token")).toMatchObject({ code: "sandbox", details: ["no token"] });
  });

  it("ends a command that takes too long or says too much", async () => {
    const f = fakeSandbox();
    const slow = await f.sandbox.run([node, "-e", "setTimeout(()=>{},60000)"], { timeoutMs: 1500, serve: true });
    expect([slow.code, slow.timedOut]).toEqual([null, true]);
    const loud = await f.sandbox.run([node, "-e", "setInterval(()=>process.stdout.write('x'.repeat(65536)),1)"], { timeoutMs: 20_000, maxBytes: 300_000, serve: true });
    expect([loud.code, loud.tooBig]).toEqual([null, true]);
    await f.sandbox.stop();
  });

  it("does not say a program took too long that was done while the core was busy (T-324)", async () => {
    const busy = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    const child = spawn(node, ["-e", "console.log('done')"], { stdio: "pipe", windowsHide: true });
    const r = collect(child, { timeoutMs: 1000, input: Buffer.alloc(0) });
    // Until it is gone for sure; this process sees neither its end nor the time.
    for (const until = Date.now() + 20_000; alive(child.pid!) && Date.now() < until; ) busy(50);
    busy(1100);
    expect(await r).toMatchObject({ code: 0, timedOut: false });
  });

  it("keeps the core's environment to itself", async () => {
    const secret = { NPM_CONFIG__AUTH: "x", GIT_CONFIG_VALUE_0: "Authorization: x", ANTHROPIC_API_KEY: "x", SILENCE_X: "x" };
    expect(Object.keys(launcherEnv({ ...process.env, ...secret })).filter((k) => k in secret)).toEqual([]);
    const f = fakeSandbox({ ...process.env, ...secret });
    await f.sandbox.run([node, "-e", ""], { timeoutMs: 20_000, input: Buffer.alloc(0) });
    expect(f.calls()[0]!.launcher!.filter((k) => k in secret)).toEqual([]);
  });

  it("reads the status, and says why stop or clean failed", async () => {
    const f = fakeSandbox();
    expect((await f.sandbox.status()).state).toBe("ready");
    f.behave({ status: { state: "broken", problems: ["x"] }, clean: { code: 3 } });
    expect(await f.sandbox.status()).toEqual({ state: "broken", problems: ["x"] });
    await expect(f.sandbox.clean()).rejects.toThrow("clean: silence-sandbox: could not delete");
  });

  it("empties its folders without taking them away, like the real one: `status` of another call can come in between (T-311)", async () => {
    const f = fakeSandbox();
    const dirs = ["home", "tmp"].map((d) => path.join(f.root, d));
    for (const d of dirs) mkdirSync(path.join(d, "a", "b"), { recursive: true });
    const ids = () => dirs.map((d) => statSync(d, { bigint: true }).ino);
    const before = ids();
    await f.sandbox.clean();
    expect(dirs.flatMap((d) => readdirSync(d))).toEqual([]);
    expect(ids()).toEqual(before);
  });
});

/** What the tests stand on (T-324). */
describe("the fake programs", () => {
  const WAITS = "console.log(process.pid); setInterval(() => {}, 1000)";
  /** A bash with a command of its own, as most of a job's are. */
  async function running() {
    const f = fakeSandbox();
    const launcher = f.sandbox.start([f.sandbox.bash, "-c", '"$1" -e "$2"; echo over', "x", node.replaceAll("\\", "/"), WAITS]);
    const pid = Number(await new Promise((r) => launcher.stdout!.once("data", (d: Buffer) => r(String(d)))));
    const marks = () => readdirSync(path.join(f.root, "pids"));
    expect([alive(pid), marks().length]).toEqual([true, 1]);
    return { f, launcher, pid, marks };
  }

  it("a command ends with its launcher, and no file about it stays that could be taken for another process later", async () => {
    const { f, launcher, pid, marks } = await running();
    launcher.kill();
    await vi.waitFor(() => expect([alive(pid), marks()]).toEqual([false, []]), { timeout: 20_000, interval: 50 });
    await f.sandbox.stop();
  });

  it("`stop` ends what runs, and is over when it is gone", async () => {
    const { f, launcher, pid, marks } = await running();
    const over = collect(launcher, { timeoutMs: 20_000 });
    await f.sandbox.stop();
    expect([alive(pid), marks()]).toEqual([false, []]);
    expect((await over).timedOut).toBe(false);
  });

  it("two `gh` at once lose no call", async () => {
    const f = fakeSandbox();
    const hub = fakeGitHub(repoWith({ "a.txt": "one\n" }));
    const procs = new Procs({ sandbox: f.command, gitDir: f.gitDir, dataDir: f.dataDir, gh: hub.options.gh });
    const api = (method: string, to: string, ...more: string[]) => ["api", "--hostname", "github.com", "--method", method, to, ...more];
    // The first one has begun, and waits for its text while the others come and go.
    const text = new PassThrough();
    const first = procs.gh(api("POST", "repos/acme/shop/pulls", "--input", "-"), { input: () => text });
    for (let i = 0; i < 3; i++) expect((await procs.gh(api("GET", "repos/acme/shop"))).code).toBe(0);
    text.end(JSON.stringify({ head: "job/x", base: "main", title: "t", body: "b", draft: true }));
    expect((await first).code).toBe(0);
    expect(hub.state().calls.map((c) => c.method)).toEqual(["GET", "GET", "GET", "POST"]);
  });

  it("what is left inside is listed, or it is said why not (T-336)", async () => {
    const f = fakeSandbox();
    const list = () => leftIn(f.sandbox);
    expect(await list()).toEqual([]);
    writeFileSync(path.join(f.root, "home", ".gitconfig"), "");
    mkdirSync(path.join(f.root, "tmp", "job"));
    expect(await list()).toEqual(["./.gitconfig", "job"]);
    const end = (r: Partial<Done>) => leftIn({ bash: "bash", tmp: "tmp", run: async () => ({ code: 1, stdout: Buffer.alloc(0), stderr: "", timedOut: false, tooBig: false, ...r }) }, 60_000);
    await expect(end({ stderr: "find: no\n" })).rejects.toThrow("could not be listed: exit 1: find: no");
    await expect(end({ code: null, timedOut: true })).rejects.toThrow("could not be listed: no answer in 60 s");
  });

  it("a program that Windows could not start is not taken for one that said no", () => {
    expect([exitText(1), exitText(3221225794), exitText(null)]).toEqual(["exit 1", "Windows stopped it or could not start it (0xC0000142)", "it was ended"]);
  });
});

describe("tools", () => {
  function sources() {
    const d = mkdtempSync(path.join(os.tmpdir(), "tools-"));
    const claude = path.join(d, "claude.exe");
    writeFileSync(claude, "v1");
    const pnpm = path.join(d, "pnpm");
    mkdirSync(path.join(pnpm, "bin"), { recursive: true });
    writeFileSync(path.join(pnpm, "bin", "pnpm.cjs"), "1");
    writeFileSync(path.join(pnpm, "package.json"), '{"version":"1"}');
    return { d, to: path.join(d, "tools"), from: { claude, codex: null, agy: null, pnpm } };
  }
  const read = (...p: string[]) => readFileSync(path.join(...p), "utf8");

  it("copies once, and again when the version differs", async () => {
    const { to, from } = sources();
    mkdirSync(to);
    expect(await syncTools(to, from, "claude")).toEqual(["claude", "pnpm"]);
    expect(await syncTools(to, from, "claude")).toEqual([]);
    writeFileSync(from.claude, "v2!");
    expect(await syncTools(to, from, "claude")).toEqual(["claude"]);
    expect(read(to, "claude", "claude.exe")).toBe("v2!");
    writeFileSync(path.join(from.pnpm, "package.json"), '{"version":"22"}');
    writeFileSync(path.join(from.pnpm, "bin", "pnpm.cjs"), "2");
    expect(await syncTools(to, from, "claude")).toEqual(["pnpm"]);
    expect(read(to, "npm", "pnpm", "bin", "pnpm.cjs")).toBe("2");
    expect(read(to, "bin", "pnpm.cmd")).toContain("pnpm.cjs");
  });

  it("does not trust a copy that was cut off", async () => {
    const { to, from } = sources();
    mkdirSync(to);
    await syncTools(to, from, "claude");
    // Power went while version 2 was being written: the new file is there, its record is not.
    writeFileSync(from.claude, "v2!");
    writeFileSync(path.join(to, "claude", "claude.exe.new"), "v2");
    expect(await syncTools(to, from, "claude")).toEqual(["claude"]);
    expect(read(to, "claude", "claude.exe")).toBe("v2!");
    writeFileSync(path.join(to, "versions.json"), "{ not json");
    expect(await syncTools(to, from, "claude")).toEqual(["claude", "pnpm"]);
    utimesSync(from.claude, 1, 1);
    expect(await syncTools(to, from, "claude")).toEqual(["claude"]);
  });

  it("copies Codex for a job with Codex, by its program, and needs the user's own no more after that (T-280.5)", async () => {
    const { to, from, d } = sources();
    mkdirSync(to);
    const codex = path.join(d, "codex-win32-x64");
    mkdirSync(path.dirname(path.join(codex, CODEX_BIN)), { recursive: true });
    writeFileSync(path.join(codex, CODEX_BIN), "v1");
    writeFileSync(path.join(codex, "package.json"), "{}");
    await expect(syncTools(to, from, "codex")).rejects.toThrow("not installed");
    expect(await syncTools(to, { ...from, codex, pnpm: null }, "codex")).toEqual(["codex"]);
    expect(existsSync(path.join(to, "claude"))).toBe(false);
    expect(await syncTools(to, { ...from, codex, pnpm: null }, "codex")).toEqual([]);
    expect(read(codexExe(to))).toBe("v1");
    writeFileSync(path.join(codex, CODEX_BIN), "v2!");
    expect(await syncTools(to, { ...from, codex, pnpm: null }, "codex")).toEqual(["codex"]);
    expect(read(codexExe(to))).toBe("v2!");
    expect(await syncTools(to, { ...from, codex: null, pnpm: null }, "codex")).toEqual([]);
  });

  it("copies agy for a job with agy, and finds the one on the user's PATH (T-280.5)", async () => {
    const { to, from, d } = sources();
    mkdirSync(to);
    const agy = path.join(d, "agy.exe");
    expect(findTools({ Path: d }).agy).toBeNull();
    writeFileSync(agy, "v1");
    expect(findTools({ Path: `C:\\nowhere${path.delimiter}${d}` }).agy).toBe(agy);
    await expect(syncTools(to, from, "agy")).rejects.toThrow("not installed");
    expect(await syncTools(to, { ...from, agy, pnpm: null }, "agy")).toEqual(["agy"]);
    expect(existsSync(path.join(to, "claude"))).toBe(false);
    writeFileSync(agy, "v2!");
    expect(await syncTools(to, { ...from, agy, pnpm: null }, "agy")).toEqual(["agy"]);
    expect(read(to, "agy", "agy.exe")).toBe("v2!");
    expect(await syncTools(to, { ...from, pnpm: null }, "agy")).toEqual([]);
  });

  it("finds the Codex that npm installed for the user", () => {
    const d = mkdtempSync(path.join(os.tmpdir(), "npm-"));
    const pkg = path.join(d, "node_modules", "@openai", "codex", "node_modules", "@openai", "codex-win32-x64");
    expect(findTools({ Path: d }).codex).toBeNull();
    mkdirSync(path.dirname(path.join(pkg, CODEX_BIN)), { recursive: true });
    writeFileSync(path.join(pkg, CODEX_BIN), "x");
    expect(findTools({ Path: `C:\\nowhere${path.delimiter}${d}` }).codex).toBe(pkg);
  });
});
