// Live check that each CLI writes a command for the user so that it gets a Run button (T-394): a block of its own, one line, a shell's name on it.
// Skipped unless SILENCE_LIVE_COMMANDS lists the CLIs. It uses their quota.
// Run (packages/core): SILENCE_LIVE_COMMANDS=claude,codex pnpm exec vitest run commands.live
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ClaudeBackend } from "../backends/claude/index.js";
import { CodexBackend } from "../backends/codex/index.js";
import type { Backend, BackendEvent, Decision } from "../backends/types.js";
import { CHAT_SYSTEM } from "../delegate/delegate.js";

const wanted = (process.env.SILENCE_LIVE_COMMANDS ?? "").split(",").map((s) => s.trim());
const claudeEnv = { ...process.env };
delete claudeEnv.CLAUDE_CONFIG_DIR;

const ASK = "Tôi tự chạy lệnh, bạn đừng chạy gì cả. Cho tôi các lệnh để: kéo bản mới về thư mục D:\\app\\main (không phải thư mục này), rồi cài thư viện và chạy test ở thư mục này. Package manager là pnpm.";

async function answer(backend: Backend, extra: { model?: string } = {}): Promise<string> {
  const ws = mkdtempSync(path.join(os.tmpdir(), "commands-ws-"));
  execFileSync("git", ["init", "-q"], { cwd: ws });
  writeFileSync(path.join(ws, "package.json"), '{ "name": "x", "scripts": { "test": "node --test" } }\n');
  let text = "";
  let ended: () => void = () => undefined;
  const h = await backend.start(
    { sessionId: "live-commands", cwd: ws, mode: "agent", systemAppend: CHAT_SYSTEM, ...extra },
    {
      decide: async (): Promise<Decision> => ({ action: "deny", reason: "the user runs the commands" }),
      emit: (e: BackendEvent) => {
        if (e.type === "text.delta") text += e.text;
        if (e.type === "turn.end") ended();
      },
    },
  );
  try {
    const done = new Promise<void>((r) => (ended = r));
    await h.send({ text: ASK });
    await done;
  } finally {
    await h.close();
  }
  console.log(`[live commands] ${backend.info.id}\n${text}`);
  return text;
}

function check(text: string) {
  const blocks = [...text.matchAll(/^[ \t]*```(\S*)[^\n]*\n([\s\S]*?)^[ \t]*```/gm)].map((m) => ({ lang: m[1]!, lines: m[2]!.trim().split("\n") }));
  expect(blocks.length).toBeGreaterThanOrEqual(3);
  const tag = process.platform === "win32" ? "powershell" : "bash";
  expect(blocks.filter((b) => b.lang !== tag || b.lines.length !== 1)).toEqual([]);
  expect(blocks.some((b) => /D:\\app\\main/i.test(b.lines[0]!))).toBe(true);
}

describe.concurrent("a CLI writes commands that can run at a click (live, T-394)", () => {
  it.skipIf(!wanted.includes("claude"))("Claude", async () => check(await answer(new ClaudeBackend({ env: claudeEnv }), { model: process.env.SILENCE_LIVE_COMMANDS_CLAUDE ?? "sonnet" })), 200_000);
  it.skipIf(!wanted.includes("codex"))("Codex", async () => check(await answer(new CodexBackend())), 200_000);
});
