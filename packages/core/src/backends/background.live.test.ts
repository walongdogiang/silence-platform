// Live check that the installed Claude and Codex still report what they run in the background, and end it when told
// (T-351.3). agy has no such report. One short turn each.
// Run (packages/core): SILENCE_LIVE_BACKGROUND=claude,codex pnpm exec vitest run background.live
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ClaudeBackend } from "./claude/index.js";
import { CodexBackend } from "./codex/index.js";
import type { Backend, BackendEvent, BackgroundTask } from "./types.js";

const wanted = (process.env.SILENCE_LIVE_BACKGROUND ?? "").split(",").map((s) => s.trim());
// vitest.config.ts points CLAUDE_CONFIG_DIR at an empty folder for unit tests; a live run needs the real login.
const claudeEnv = { ...process.env };
delete claudeEnv.CLAUDE_CONFIG_DIR;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function check(backend: Backend, model?: string): Promise<void> {
  const ws = mkdtempSync(path.join(os.tmpdir(), "background-ws-"));
  // Writes its pid, and ends after so many seconds with that exit code.
  writeFileSync(path.join(ws, "stay.cjs"), 'const [,, name, sec, code] = process.argv; require("fs").writeFileSync(name + ".pid", String(process.pid)); setTimeout(() => process.exit(Number(code)), sec * 1000);\n');
  let running: BackgroundTask[] = [];
  const ended: string[] = [];
  let turnEnded = false;
  const h = await backend.start(
    { sessionId: "live-background", cwd: ws, mode: "agent", ...(model ? { model } : {}) },
    {
      decide: async (c) => (c.kind === "shell" && /stay\.cjs/.test(String(c.args.command)) ? { action: "allow" } : { action: "deny", reason: "only the commands you were given" }),
      emit: (e: BackendEvent) => {
        if (e.type === "background") {
          running = e.running;
          if (e.ended) ended.push(e.ended);
        }
        if (e.type === "turn.end") turnEnded = true;
      },
    },
  );
  try {
    await h.send({ text: "Start these two commands, each in its own call, in the background; do not wait for them (shortest yield): `node stay.cjs server 300 0`, `node stay.cjs tests 20 3`. Do nothing else. Then answer OK." });
    await vi.waitFor(() => expect(turnEnded).toBe(true), { timeout: 90_000 });
    await vi.waitFor(() => expect(ended).toEqual(["failed"]), { timeout: 40_000 });
    expect(running).toHaveLength(1);
    const server = running[0]!;
    expect(server.command).toContain("stay.cjs server");
    expect(Date.now() - server.since).toBeLessThan(120_000);
    const pidFile = path.join(ws, "server.pid");
    expect(existsSync(pidFile)).toBe(true);
    const pid = Number(readFileSync(pidFile, "utf8"));
    expect(alive(pid)).toBe(true);
    await h.stopBackground!(server.id);
    await vi.waitFor(() => expect(ended).toEqual(["failed", "stopped"]), { timeout: 10_000 });
    expect(running).toEqual([]);
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 10_000 });
  } finally {
    await h.close({ quit: true });
  }
}

describe.concurrent("background tasks of the real CLIs (live, T-351.3)", () => {
  it.skipIf(!wanted.includes("claude"))("Claude", () => check(new ClaudeBackend({ env: claudeEnv }), "haiku"), 180_000);
  it.skipIf(!wanted.includes("codex"))("Codex", () => check(new CodexBackend()), 180_000);
});
