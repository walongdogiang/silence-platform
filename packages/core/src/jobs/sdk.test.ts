// The real Agent SDK with the fake sandbox: whatever the SDK does, Claude is only ever started through `silence-sandbox`.
import cp from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CLAUDE_HOSTS, openClaude } from "./claude.js";
import { fakeSandbox } from "./jobs.testkit.js";
import { SandboxError } from "./sandbox.js";

const real = { spawn: cp.spawn, execFile: cp.execFile, exec: cp.exec, fork: cp.fork, spawnSync: cp.spawnSync, execFileSync: cp.execFileSync, execSync: cp.execSync };
afterEach(() => {
  Object.assign(cp, real);
  syncBuiltinESMExports();
});

/** Record every process this one starts, by whatever function. */
function watch(): string[][] {
  const seen: string[][] = [];
  for (const [name, f] of Object.entries(real)) {
    (cp as unknown as Record<string, unknown>)[name] = (file: string, args: unknown, ...rest: unknown[]) => {
      seen.push([String(file), ...(Array.isArray(args) ? args.map(String) : [])]);
      return (f as (...a: unknown[]) => unknown)(file, args, ...rest);
    };
  }
  syncBuiltinESMExports();
  return seen;
}

/** Answers the SDK's first request like Claude Code 2.1.327 does (recorded, shortened). */
const SCRIPT = `
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  for (let i; (i = buf.indexOf("\\n")) >= 0; buf = buf.slice(i + 1)) {
    const m = JSON.parse(buf.slice(0, i));
    if (m.type === "control_request") process.stdout.write(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: { commands: [], models: [], account: { email: "me@example.com" }, output_style: "", available_output_styles: [], hooks_applied: true, hook_on_failure_supported: true } } }) + "\\n");
  }
});
process.stdin.on("end", () => process.exit(0));
`;

describe("the real SDK", () => {
  const start = async (behave: Record<string, unknown> = {}, resume?: string) => {
    const f = fakeSandbox();
    f.behave(behave);
    mkdirSync(f.sandbox.repo, { recursive: true });
    writeFileSync(path.join(f.root, "claude.mjs"), SCRIPT);
    const seen = watch();
    const ai = openClaude({ sandbox: f.sandbox, sessionId: "j", env: { HTTPS_PROXY: "x" }, hooks: { decide: async () => ({ action: "allow" }), emit: () => {} }, systemAppend: "RULES", stopped: () => false, ...(resume ? { resume } : {}) });
    return { f, seen, ai };
  };

  it("starts Claude through the sandbox and nothing else", async () => {
    const { f, seen, ai } = await start();
    const claude = await ai;
    expect(claude.account).toBe("me@example.com");
    expect(seen).toHaveLength(1);
    expect(seen[0]!.slice(0, f.command.length)).toEqual(f.command);
    const run = f.calls().find((c) => c.what === "run")!;
    expect(run.command![0]).toBe(path.join(f.sandbox.tools, "claude", "claude.exe"));
    expect(run.command).toContain("--strict-mcp-config");
    expect(run.command).not.toContain("--resume");
    expect(run).toMatchObject({ serve: true, cwd: f.sandbox.repo, env: { HTTPS_PROXY: "x", DISABLE_AUTOUPDATER: "1" } });
    expect(Object.keys(run.env!).filter((k) => /KEY|TOKEN|PATH$/i.test(k) && k !== "CLAUDE_CODE_GIT_BASH_PATH")).toEqual([]);
    await claude.handle.close();
    f.procs.killAll();
  });

  it("goes on in a conversation of the sandbox by its id alone (T-280.4)", async () => {
    const id = "5e55104e-0000-4000-8000-000000000001";
    const { f, seen, ai } = await start({}, id);
    const claude = await ai;
    const { command } = f.calls().find((c) => c.what === "run")!;
    expect(command![command!.indexOf("--resume") + 1]).toBe(id);
    expect(seen).toHaveLength(1);
    await claude.handle.close();
    f.procs.killAll();
    // The id was said inside the sandbox: it must not become another option.
    const odd = await start({}, "--dangerously-skip-permissions");
    await expect(odd.ai).rejects.toThrow("not a conversation");
    expect(odd.seen).toEqual([]);
  });

  it("does not fall back to another way when the wall is not whole", async () => {
    const { f, seen, ai } = await start({ run: { code: 23526 } });
    await expect(ai).rejects.toBeInstanceOf(SandboxError);
    expect(seen).toHaveLength(2);
    expect(seen.every((s) => s.slice(0, f.command.length).join() === f.command.join())).toBe(true);
  });

  it("knows the hosts by exact name", () => {
    for (const h of CLAUDE_HOSTS) expect(h).toMatch(/^[a-z0-9.-]+$/);
  });
});
