import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { utimesSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fakeSandbox } from "./jobs.testkit.js";
import { launcherEnv } from "./proc.js";
import { sandboxFailure, SandboxError } from "./sandbox.js";
import { CODEX_BIN, codexExe, findTools, syncTools } from "./tools.js";

const node = process.execPath;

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
