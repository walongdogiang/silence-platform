// A chat turn that died because the network was gone, Claude was overloaded (T-305) or its API refused the request (T-307)
// ends as an error: one card that can
// be retried, no checks, no review, and Claude Code's error line is not kept as the AI's answer. The real Claude adapter
// on a scripted `query` with the shapes `backends/claude/apiErrors.live.test.ts` measures; no model call.
import type { Options, Query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { ClaudeBackend, type QueryFn } from "../backends/claude/index.js";
import type { Backend } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { ChatLog } from "../store/chatLog.js";
import type { ClientEvent } from "./manager.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

const DEATHS = {
  network: { error: "server_error", words: "API Error: Connection dropped (ECONNRESET)", result: { api_error_status: null, api_error: "connection_failed" } },
  overloaded: { error: "server_error", words: "API Error: 529 Overloaded", result: { api_error_status: 529, api_error_type: "overloaded_error" } },
  silent: { error: "unknown", words: "API Error: stream idle: no bytes for 300000ms", result: { api_error_status: null } },
  refused: { error: "unknown", words: "API Error: 400 messages: something is wrong", result: { api_error_status: 400, api_error_type: "invalid_request_error" } },
  toolong: { error: "invalid_request", words: "Prompt is too long", result: { api_error_status: 400, terminal_reason: "prompt_too_long" } },
} as const;

/** Every turn edits `a.ts`; a message that names a death then dies of it. */
function claude(cwd: string): QueryFn {
  return ({ prompt, options }: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => {
    async function* run(): AsyncGenerator<Record<string, unknown>> {
      let n = 0;
      for await (const m of prompt) {
        const text = JSON.stringify(m.message.content);
        const out = Object.entries(DEATHS).find(([k]) => text.includes(k))?.[1];
        yield { type: "system", subtype: "init", session_id: "s", model: "m", tools: [], claude_code_version: "0", apiKeySource: "none" };
        // The core answers a tool call once it has the turn's start snapshot: an edit before that is no change of the turn.
        await options.hooks!.PreToolUse![0]!.hooks[0]!({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: "a.ts" }, tool_use_id: `r${n}`, session_id: "s", transcript_path: "", cwd } as never, `r${n}`, { signal: new AbortController().signal });
        writeFileSync(path.join(cwd, "a.ts"), `export const a = ${++n + 1};\n`);
        yield { type: "assistant", parent_tool_use_id: null, message: { id: `m${n}`, content: [{ type: "text", text: "Edited a.ts." }] } };
        if (out) yield { type: "system", subtype: "api_retry", attempt: 1, max_retries: 10, retry_delay_ms: 1, error_status: null, error: "unknown" };
        if (out) yield { type: "assistant", parent_tool_use_id: null, error: out.error, message: { id: `e${n}`, content: [{ type: "text", text: out.words }] } };
        yield { type: "result", subtype: "success", usage: {}, total_cost_usd: 0, duration_ms: 1, stop_reason: "end_turn", ...(out ? { is_error: true, terminal_reason: "api_error", ...out.result } : {}) };
      }
    }
    return Object.assign(run(), { interrupt: async () => {}, close: () => {}, setPermissionMode: async () => {}, setModel: async () => {}, applyFlagSettings: async () => {}, supportedModels: async () => [] }) as unknown as Query;
  };
}

/** A reviewer that finds nothing. */
const codex: Backend = {
  info: fakeInfo("codex"),
  start: async (_o, hooks) => ({
    send: async () => {
      setTimeout(() => {
        hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text: '```json\n{"findings":[]}\n```' }], messageId: "r" });
        hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
      }, 0);
    },
    interrupt: async () => {},
    close: async () => {},
  }),
};

async function setup() {
  const ws = tmp("outage-ws-");
  const git = (...a: string[]) => execFileSync("git", a, { cwd: ws });
  git("init", "-q");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  writeFileSync(path.join(ws, "a.ts"), "export const a = 1;\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  const home = tmp("outage-home-");
  const project = path.join(home, "projects", path.basename(ws));
  mkdirSync(project, { recursive: true });
  writeFileSync(path.join(project, "verify.yaml"), "rules:\n  - when: ['*.ts']\n    run: exit 0\n");
  const dataDir = tmp("outage-data-");
  const core = createCoreWithSessions({ host: "test", dataDir, home, sessions: { backends: { claude: new ClaudeBackend({ queryFn: claude(ws) }), codex }, listExternal: async () => [], claudeDir: tmp("outage-claude-") } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const events: ClientEvent[] = [];
  let ended = () => {};
  client.onNotification((method, params) => {
    if (method !== "session.event") return;
    const { event } = params as { event: ClientEvent };
    events.push(event);
    if (event.type === "done") ended();
  });
  const { session_id } = await client.call<{ session_id: string }>("session.create", { workspace: ws, permission: "auto" });
  const turn = async (text: string) => {
    const from = events.length;
    const done = new Promise<void>((r) => (ended = r));
    await client.call("session.prompt", { session_id, text, auto_review: "every", reviewers: [{ cli: "codex", model: "gpt-5.5" }] });
    await done;
    await core.sessions.settle();
    return events.slice(from);
  };
  return { turn, records: () => new ChatLog(dataDir).read(session_id) };
}

describe("a chat turn that died on an API error (T-305, T-307)", () => {
  it("ends as an error with one card, runs no checks or review, and Retry is a normal turn", async () => {
    const t = await setup();
    const kinds = (evs: ClientEvent[]) => evs.map((e) => e.type).filter((k) => k === "verify" || k === "review");
    for (const [text, code] of [["network", "network"], ["overloaded", "overloaded"], ["silent", "overloaded"], ["refused", "api_error"], ["toolong", "api_error"]] as const) {
      const words = DEATHS[text].words;
      const evs = await t.turn(text);
      expect(evs.filter((e) => e.type === "error"), text).toEqual([
        { type: "error", message: expect.stringContaining(words) as string, error: { code, retryable: true, detail: expect.stringContaining(words) as string, cli: "claude" } },
      ]);
      expect(evs.find((e) => e.type === "done"), text).toEqual({ type: "done", stop: "error" });
      expect(kinds(evs), text).toEqual([]);
      // Studio gets each try and its end before the turn's (T-306).
      expect(evs.filter((e) => e.type === "retrying" || e.type === "done"), text).toMatchObject([{ retry: { why: "network", attempt: 1 } }, { retry: null }, { type: "done" }]);
    }
    // The same edit in a turn that ends well is checked and reviewed: the silence above is not the setup's.
    const again = await t.turn("once more");
    expect(again.find((e) => e.type === "done")).toEqual({ type: "done", stop: "completed" });
    expect(new Set(kinds(again))).toEqual(new Set(["verify", "review"]));
    const said = (await t.records()).flatMap((r) => (r.type === "assistant" ? [r.text] : []));
    expect(said.filter((s) => s.includes("Edited a.ts.")), "what the AI said before it died stays").toHaveLength(6);
    expect(said.filter((s) => /API Error|too long/.test(s))).toEqual([]);
    expect(JSON.stringify(await t.records()), "a line about tries is not kept with the chat").not.toContain("retrying");
  }, 120_000);
});
