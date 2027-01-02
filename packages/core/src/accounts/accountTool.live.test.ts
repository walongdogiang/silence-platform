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

/** As `accountInfo.ts` tells it; no real account is read. */
const ALL = `All accounts in 5ilence. It is 2027-01-02 10:00, times are the user's local time. A percentage is of that account's own limit: plans differ in size.

Claude:
- one@example.test
  plan "Claude Pro" (seen 2027-01-02)
  5-hour limit 10% used, resets 2027-01-02 11:00 (measured 2027-01-02 09:50); weekly limit 70% used, resets 2027-01-08 11:00 (measured 2027-01-02 09:50)

Codex:
- most-left@example.test
  plan "ChatGPT Plus" (seen 2027-01-02)
  weekly limit 20% used, resets 2027-01-06 11:00 (measured 2027-01-02 09:00)
- never-used@example.test
  plan "ChatGPT Free" (seen 2027-01-02)
  usage not known: it has not been used in 5ilence lately

Left of the limit each is nearest to, most first: Codex most-left@example.test 80%; Claude one@example.test 30%.
Not compared, no number that still holds: Codex never-used@example.test.`;

const WHICH = (id: string) => ({ text: `cho tôi hỏi, hiện tại tài khoản ${id} tôi đang dùng để chat với bạn là tên gì`, want: [EMAIL] });
const MOST = { text: "trong các tài khoản AI của tôi, tài khoản nào còn nhiều hạn mức nhất, gói gì? tài khoản nào chưa biết?", want: ["most-left@example.test", "Plus", "never-used@example.test"] };

async function run(backend: Backend, ai: string, ask: { text: string; want: string[] }, extra: { model?: string } = {}) {
  const ws = mkdtempSync(path.join(os.tmpdir(), "account-ws-"));
  let answer = "";
  const calls: string[] = [];
  let ended: () => void = () => undefined;
  const done = new Promise<void>((r) => (ended = r));
  const h = await backend.start(
    { sessionId: "live-account", cwd: ws, mode: "agent", coreTools: [accountTool(ai, async () => ({ from: "saved", email: EMAIL }), async () => ALL)], systemAppend: CHAT_SYSTEM, ...extra },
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
    await h.send({ text: ask.text });
    await done;
    console.log(`[live account] ${backend.info.id}: ${calls.join(", ")}\n${answer}`);
    for (const w of ask.want) expect(answer).toContain(w);
  } finally {
    await h.close();
  }
}

// agy's login in the core's data folder, when the terminal has none: SILENCE_LIVE_AGY_DIR.
const agyDir = () => process.env.SILENCE_LIVE_AGY_DIR ?? mkdtempSync(path.join(os.tmpdir(), "account-agy-"));

describe.concurrent.each(["which", "most"] as const)("the AI tells of the user's accounts (live): %s", (kind) => {
  const ask = (id: string) => (kind === "which" ? WHICH(id) : MOST);
  it.skipIf(!wanted.includes("claude"))("Claude", () => run(new ClaudeBackend({ env: claudeEnv }), "Claude", ask("claude"), { model: "haiku" }), 180_000);
  it.skipIf(!wanted.includes("codex"))("Codex", () => run(new CodexBackend({}), "Codex", ask("codex")), 180_000);
  it.skipIf(!wanted.includes("agy"))("agy", () => run(new AgyBackend({ dataDir: agyDir() }), "Antigravity", ask("agy")), 180_000);
});
