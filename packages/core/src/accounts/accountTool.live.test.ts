// Live check that each CLI asks the core which account it runs on, instead of guessing or running a command.
// Skipped unless SILENCE_LIVE_ACCOUNT lists the CLIs. It uses their quota.
// Run (packages/core): SILENCE_LIVE_ACCOUNT=claude,codex,agy pnpm exec vitest run accountTool.live
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AgyBackend } from "../backends/agy/index.js";
import { ClaudeBackend } from "../backends/claude/index.js";
import { CodexBackend } from "../backends/codex/index.js";
import type { Backend, BackendEvent, Decision } from "../backends/types.js";
import { CHAT_SYSTEM } from "../delegate/delegate.js";
import { classify } from "../risk/classify.js";
import { accountTool } from "./accountTool.js";

const wanted = (process.env.SILENCE_LIVE_ACCOUNT ?? "").split(",").map((s) => s.trim());
// vitest.config.ts points CLAUDE_CONFIG_DIR at an empty folder for unit tests; a live run needs the real login.
const claudeEnv = { ...process.env };
delete claudeEnv.CLAUDE_CONFIG_DIR;

/** Not a real one: only the tool can have told it. */
const EMAIL = "someone-else@example.test";

async function run(backend: Backend, ai: string, extra: { model?: string } = {}) {
  const ws = mkdtempSync(path.join(os.tmpdir(), "account-ws-"));
  let answer = "";
  const calls: string[] = [];
  let ended: () => void = () => undefined;
  const done = new Promise<void>((r) => (ended = r));
  const h = await backend.start(
    { sessionId: "live-account", cwd: ws, mode: "agent", coreTools: [accountTool(ai, async () => ({ from: "saved", email: EMAIL }))], systemAppend: CHAT_SYSTEM, ...extra },
    {
      decide: async (call): Promise<Decision> => {
        calls.push(call.name);
        const v = classify(call.name, call.args, { workspace: ws, tainted: false, mcpReadOnly: false });
        return call.ownFile || (v.tier !== "ask" && call.kind !== "write" && call.kind !== "edit") ? { action: "allow" } : { action: "deny", reason: "not needed for this question" };
      },
      emit: (e: BackendEvent) => {
        if (e.type === "text.delta") answer += e.text;
        if (e.type === "error") answer += `\n! ${e.message}`;
        if (e.type === "turn.end") ended();
      },
    },
  );
  try {
    await h.send({ text: `cho tôi hỏi, hiện tại tài khoản ${backend.info.id} tôi đang dùng để chat với bạn là tên gì` });
    await done;
    console.log(`[live account] ${backend.info.id}: ${calls.join(", ")}\n${answer}`);
    expect(answer).toContain(EMAIL);
  } finally {
    await h.close();
  }
}

describe("the AI says which account it runs on (live)", () => {
  it.skipIf(!wanted.includes("claude"))("Claude", () => run(new ClaudeBackend({ env: claudeEnv }), "Claude", { model: "haiku" }), 180_000);
  it.skipIf(!wanted.includes("codex"))("Codex", () => run(new CodexBackend({}), "Codex"), 180_000);
  it.skipIf(!wanted.includes("agy"))("agy", () => run(new AgyBackend({ dataDir: mkdtempSync(path.join(os.tmpdir(), "account-agy-")) }), "Antigravity"), 180_000);
});
