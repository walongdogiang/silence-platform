// Live check of rewind / fork against the real Claude Code (Pro login, Haiku, ~5 short turns):
// skipped unless SILENCE_LIVE_CLAUDE=1. Covers what the fakes cannot (T-032.3): the transcript uuids
// match Claude's file checkpoints, resuming at a point really drops the later turns, a fork keeps the
// earlier ones. Run: SILENCE_LIVE_CLAUDE=1 pnpm exec vitest run rewind.live
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getSessionMessages } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { ClaudeBackend } from "../backends/claude/index.js";
import { ChatLog } from "../store/chatLog.js";
import { createCoreWithSessions } from "../core.js";
import { typedPrompt, type TranscriptMessage } from "../metrics/metrics.js";

const live = process.env.SILENCE_LIVE_CLAUDE === "1";
const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

describe.skipIf(!live)("rewind and fork, live", () => {
  it("restores Claude's edit, lists the other change, drops the later turn, and a fork keeps the earlier one", async () => {
    // vitest.config.ts points CLAUDE_CONFIG_DIR at an empty folder for unit tests; a live run needs the real login.
    delete process.env.CLAUDE_CONFIG_DIR;
    const env = { ...process.env };
    const ws = tmp("rewind-live-");
    sh(ws, "init", "-q", "-b", "main");
    sh(ws, "config", "user.name", "t");
    sh(ws, "config", "user.email", "t@t");
    writeFileSync(path.join(ws, "a.txt"), "v1\n");
    writeFileSync(path.join(ws, "b.txt"), "v1\n");
    sh(ws, "add", ".");
    sh(ws, "commit", "-q", "-m", "init");

    const dataDir = tmp("rewind-live-data-");
    const core = createCoreWithSessions({
      host: "test",
      dataDir,
      home: tmp("rewind-live-home-"),
      sessions: {
        backends: { claude: new ClaudeBackend({ env }) },
        externalMessages: async (id, dir) => (await getSessionMessages(id, dir ? { dir } : {})) as unknown as TranscriptMessage[],
        listExternal: async () => [],
      },
    });
    const [a, b] = memoryPair();
    core.server.attach(a);
    const client = new RpcClient(b);
    const replies = new Map<string, string>();
    const backendIds = new Map<string, string[]>();
    let onDone: ((sid: string) => void) | null = null;
    client.onNotification((_m, p) => {
      const { session_id, event } = p as { session_id: string; event: { type: string; text?: string; event?: string; detail?: unknown } };
      if (event.type === "token") replies.set(session_id, (replies.get(session_id) ?? "") + (event.text ?? ""));
      if (event.type === "done") onDone?.(session_id);
    });
    const say = async (sid: string, text: string) => {
      replies.set(sid, "");
      const done = new Promise<void>((resolve) => (onDone = (x) => x === sid && resolve()));
      await client.call("session.prompt", { session_id: sid, text });
      await done;
      return replies.get(sid) ?? "";
    };
    const prompts = async (sid: string) => {
      const log = await core.sessions.list({ external: false });
      const row = (log.sessions as Array<{ session_id: string; backend_session_id?: string }>).find((r) => r.session_id === sid);
      const id = row?.backend_session_id ?? "";
      (backendIds.get(sid) ?? backendIds.set(sid, []).get(sid)!).push(id);
      return (await getSessionMessages(id, { dir: ws })).map((m) => typedPrompt(m as unknown as TranscriptMessage)).filter((x): x is string => x !== null);
    };

    const P1 = "Remember the code word PELICAN. Reply with only: ok";
    const P2 = "Use the Edit tool to change the content of a.txt from v1 to v2. Then reply with only: done";
    const { session_id: sid } = await client.call<{ session_id: string }>("session.create", { workspace: ws, model: "haiku", permission: "accept_edits", worktree: "off" });
    await say(sid, P1);
    await say(sid, P2);
    expect(readFileSync(path.join(ws, "a.txt"), "utf8").trim()).toBe("v2");
    // `done` comes before the turn's end snapshot: a file changed until then counts as the turn's.
    const log = new ChatLog(dataDir);
    await vi.waitUntil(async () => (await log.read(sid)).filter((x) => x.type === "turn_files").length === 2, { timeout: 30_000, interval: 100 });
    writeFileSync(path.join(ws, "b.txt"), "v2 by a shell command\n"); // not through Claude's Edit

    const r = await client.call<{ ok: boolean; restored?: number; skipped?: string[] }>("session.rewind", { session_id: sid, keep_user_turns: 1, text: P2, code: true });
    console.log("rewind:", JSON.stringify(r));
    expect(r.restored).toBe(1);
    expect(readFileSync(path.join(ws, "a.txt"), "utf8").trim()).toBe("v1");
    expect(r.skipped).toEqual([]);
    expect(readFileSync(path.join(ws, "b.txt"), "utf8")).toContain("shell");

    const P3 = "What was the code word? Reply with only the word.";
    expect(await say(sid, P3)).toMatch(/pelican/i);
    const after = await prompts(sid);
    console.log("prompts after rewind:", JSON.stringify(after), "backend ids:", JSON.stringify(backendIds.get(sid)));
    expect(after).not.toContain(P2);
    expect(after).toEqual([P1, P3]);

    // Fork before P3: the new chat knows P1, the source is unchanged.
    const { session_id: forked } = await client.call<{ session_id: string }>("session.fork", { session_id: sid, keep_user_turns: 1, text: P3 });
    expect(forked).not.toBe(sid);
    expect(await say(forked, "What was the code word? Reply with only the word.")).toMatch(/pelican/i);
    expect(await prompts(sid)).toEqual([P1, P3]);
    await core.sessions.shutdown();
  }, 300_000);
});
