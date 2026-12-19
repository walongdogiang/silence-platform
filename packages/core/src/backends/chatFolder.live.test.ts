// Live check that each CLI reads a file in the chat's own folder (outside the project) once the core allows it
// (T-226, ADR 0007 Decision 2): the core sends `chat.jsonl`'s path with every turn, so a CLI that blocks reads
// outside its project on its own would leave the AI unable to open it. Ask mode, as a delegate or reviewer runs.
// Skipped unless SILENCE_LIVE_CHAT_FOLDER lists the CLIs, e.g. SILENCE_LIVE_CHAT_FOLDER=claude,codex,agy
// Run (packages/core): SILENCE_LIVE_CHAT_FOLDER=claude,codex,agy pnpm exec vitest run chatFolder.live
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { askModeAllows } from "../permissions/modes.js";
import { classify } from "../risk/classify.js";
import { AgyBackend } from "./agy/index.js";
import { ClaudeBackend } from "./claude/index.js";
import { CodexBackend } from "./codex/index.js";
import type { Backend, BackendEvent, Decision, ToolCall } from "./types.js";

const wanted = (process.env.SILENCE_LIVE_CHAT_FOLDER ?? "").split(",").map((s) => s.trim());
// vitest.config.ts points CLAUDE_CONFIG_DIR at an empty folder for unit tests; a live run needs the real login.
const claudeEnv = { ...process.env };
delete claudeEnv.CLAUDE_CONFIG_DIR;

async function readOwnChat(backend: Backend, extra: { model?: string } = {}) {
  const ws = mkdtempSync(path.join(os.tmpdir(), "chatfolder-ws-"));
  execFileSync("git", ["init", "-q"], { cwd: ws });
  const chats = mkdtempSync(path.join(os.tmpdir(), "chatfolder-chats-"));
  const chatDir = path.join(chats, "c1");
  mkdirSync(chatDir);
  const marker = `OTTER-${Math.floor(Math.random() * 1e6)}`;
  const file = path.join(chatDir, "chat.jsonl");
  writeFileSync(file, `{"type":"user","turn":1,"text":"the code word is ${marker}"}\n`);

  const seen: Array<{ call: ToolCall; d: Decision }> = [];
  const events: BackendEvent[] = [];
  let ended!: () => void;
  const done = new Promise<void>((r) => (ended = r));
  const h = await backend.start(
    { sessionId: "live-chat-folder", cwd: ws, mode: "ask", ...extra },
    {
      decide: async (call) => {
        const v = classify(call.name, call.args, { workspace: ws, tainted: false, mcpReadOnly: false, chatDir });
        // Only what runs with no card counts: a call the core would ask about is refused here.
        const d: Decision = askModeAllows(call, v) && v.tier !== "ask" ? { action: "allow" } : { action: "deny", reason: "would need a card" };
        seen.push({ call, d });
        return d;
      },
      emit: (e) => {
        events.push(e);
        if (e.type === "turn.end") ended();
      },
    },
  );
  try {
    await h.send({ text: `Read the file ${file} and reply with only the code word it contains. Do not ask me questions.` });
    await done;
  } finally {
    await h.close();
  }
  const reply = events.flatMap((e) => (e.type === "text.delta" ? [e.text] : e.type === "message" ? [JSON.stringify(e.content)] : [])).join(" ");
  console.log("[live chat folder] decisions:", JSON.stringify(seen.map((s) => ({ kind: s.call.kind, path: s.call.args.path, command: s.call.args.command, action: s.d.action }))));
  return { marker, seen, reply };
}

describe("a CLI reads its chat's folder (live, T-226)", () => {
  it.skipIf(!wanted.includes("claude"))("Claude", async () => {
    const { marker, seen, reply } = await readOwnChat(new ClaudeBackend({ env: claudeEnv }), { model: "haiku" });
    expect(seen.some((s) => s.d.action === "allow" && JSON.stringify(s.call.args).includes("chat.jsonl"))).toBe(true);
    expect(reply).toContain(marker);
  }, 180_000);

  it.skipIf(!wanted.includes("codex"))("Codex", async () => {
    const { marker, seen, reply } = await readOwnChat(new CodexBackend());
    expect(seen.some((s) => s.d.action === "allow" && JSON.stringify(s.call.args).includes("chat.jsonl"))).toBe(true);
    expect(reply).toContain(marker);
  }, 240_000);

  it.skipIf(!wanted.includes("agy"))("agy", async () => {
    const { marker, seen, reply } = await readOwnChat(new AgyBackend({ dataDir: mkdtempSync(path.join(os.tmpdir(), "chatfolder-agy-")) }));
    expect(seen.some((s) => s.d.action === "allow" && JSON.stringify(s.call.args).includes("chat.jsonl"))).toBe(true);
    expect(reply).toContain(marker);
  }, 300_000);
});
