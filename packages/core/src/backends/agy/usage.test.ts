// Reading how much agy has left (T-415.2), with a made-up agy.
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { CliGate, gatedBackend } from "../../accounts/gate.js";
import { AGY_ACCOUNT_FILE, AGY_FILE_LOGIN } from "./account.js";
import { AgyBackend, type AgySpawnFn } from "./index.js";
import { parseUsage, readUsage, usageHome } from "./usage.js";

/** As agy 1.6.7 answered on 2026-12-31. */
const REAL = JSON.stringify({
  status: "SUCCESS",
  command: { name: "usage", data: { groups: [{ name: "Gemini Models", description: "Models within this group: Gemini Helium, Gemini Hydrogen", buckets: [{ id: "gemini-weekly", window: "weekly", remaining_fraction: 0.9892, reset_time: "2027-01-01T22:07:51Z" }] }] } },
});

function agy(o: { out?: string; code?: number; hang?: true } = {}) {
  const calls: Array<{ args: string[]; env: NodeJS.ProcessEnv; cwd: string; files: string[] }> = [];
  const killed: number[] = [];
  const spawn: AgySpawnFn = (args, env, cwd) => {
    calls.push({ args, env, cwd, files: readdirSync(cwd) });
    const p = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: () => (killed.push(1), p.emit("exit", null)) });
    // The exit first: what it wrote can come after it.
    if (!o.hang) setTimeout(() => (p.emit("exit", o.code ?? 0), p.stdout.end(o.out ?? REAL)), 1);
    return p as never;
  };
  return { spawn, calls, killed };
}
function folder(saved: boolean) {
  const dir = path.join(mkdtempSync(path.join(os.tmpdir(), "agy-usage-")), "agy");
  mkdirSync(dir);
  writeFileSync(path.join(dir, "token"), "t");
  if (saved) writeFileSync(path.join(dir, AGY_ACCOUNT_FILE), "{}");
  return dir;
}

describe("agy usage", () => {
  it("reads the real answer, and the nearest limit of each group", () => {
    expect(parseUsage(REAL)).toEqual([{ name: "Gemini Models", models: ["Gemini Helium", "Gemini Hydrogen"], used: expect.closeTo(0.0108, 5), resetsAt: Date.parse("2027-01-01T22:07:51Z") }]);
    const of = (...buckets: unknown[]) => parseUsage(JSON.stringify({ command: { data: { groups: [{ buckets }] } } }));
    expect(of({ remaining_fraction: 0.5 }, { remaining_fraction: 0, reset_time: "2027-01-02T00:00:00Z" }, { remaining_fraction: 0, reset_time: "2027-01-05T00:00:00Z" })).toEqual([{ name: "", models: [], used: 1, resetsAt: Date.parse("2027-01-05T00:00:00Z") }]);
    expect(of({ remaining_fraction: "x" }, {})).toEqual([]);
    expect(parseUsage('{"status":"ERROR"}')).toEqual([]);
  });

  it("uses a saved account where it is, outside every repository", async () => {
    const dir = folder(true);
    const a = agy();
    expect(await readUsage(dir, { PATH: "x" }, a.spawn)).toHaveLength(1);
    const { args, env, cwd, files } = a.calls[0]!;
    expect(args).toEqual(["usage", "--json"]);
    expect(env).toMatchObject({ USERPROFILE: `${dir}-home`, HOME: `${dir}-home`, [AGY_FILE_LOGIN]: "true" });
    expect(readFileSync(path.join(env.HOME!, ".gemini", "token"), "utf8")).toBe("t");
    expect(files).toEqual([]);
    expect(existsSync(cwd)).toBe(false);
    expect(usageHome(dir), "again").toBe(`${dir}-home`);
  });

  it("leaves the terminal's sign-in as it is", async () => {
    const dir = folder(false);
    const a = agy();
    await readUsage(dir, { HOME: "h", [AGY_FILE_LOGIN]: "true" }, a.spawn);
    expect(a.calls[0]!.env).toEqual({ HOME: "h" });
    expect(existsSync(`${dir}-home`)).toBe(false);
  });

  it("does not use, or touch, a link that leads elsewhere or a real folder", async () => {
    const [dir, other] = [folder(true), folder(true)];
    mkdirSync(`${dir}-home`);
    symlinkSync(other, path.join(`${dir}-home`, ".gemini"), "junction");
    const a = agy();
    await expect(readUsage(dir, {}, a.spawn)).rejects.toThrow("does not lead to");
    const real = folder(true);
    mkdirSync(path.join(`${real}-home`, ".gemini"), { recursive: true });
    writeFileSync(path.join(`${real}-home`, ".gemini", "keep"), "k");
    await expect(readUsage(real, {}, a.spawn)).rejects.toThrow("does not lead to");
    expect(a.calls).toEqual([]);
    expect(readdirSync(other)).toContain("token");
    expect(readdirSync(path.join(`${real}-home`, ".gemini"))).toEqual(["keep"]);
  });

  it("fails when agy does, or does not answer", async () => {
    await expect(readUsage(folder(false), {}, agy({ code: 1 }).spawn)).rejects.toThrow("exit 1");
    await expect(readUsage(folder(false), {}, agy({ out: "no json" }).spawn)).rejects.toThrow();
    const hung = agy({ hang: true });
    await expect(readUsage(folder(false), {}, hung.spawn, 20)).rejects.toThrow("no answer");
    expect(hung.killed).toEqual([1]);
  });

  it("one that hangs does not stop an account switch", async () => {
    const killed: number[] = [];
    let end = () => {};
    const gate = new CliGate({ graceMs: 30, settleMs: 0 }, async (pid) => (killed.push(pid), end()));
    const hung = agy({ hang: true });
    const spawn = gate.wrapSpawn((...a: Parameters<AgySpawnFn>) => {
      const p = hung.spawn(...a) as unknown as EventEmitter;
      end = () => void p.emit("exit", null);
      return Object.assign(p, { pid: 7 }) as never;
    });
    const reading = gatedBackend(new AgyBackend({ dataDir: folder(false), spawnFn: spawn }), gate).usage!();
    const failed = expect(reading).rejects.toThrow("exit null");
    await new Promise((r) => setTimeout(r, 5));
    gate.close();
    await gate.drain();
    await failed;
    expect(killed).toEqual([7]);
  });
});
