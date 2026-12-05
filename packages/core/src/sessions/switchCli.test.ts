// Picking the AI per turn (T-103.5): the core hands the chat to another CLI between turns, resumes its
// session from the chat's link, and sends the turns it has not seen (ADR 0007 Decision 3).
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, StartOptions, StopReason } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { ChatLog } from "../store/chatLog.js";
import type { ClientEvent } from "./manager.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

interface Started {
  opts: StartOptions;
  sent: string[];
  closed: boolean;
}

/** A CLI that answers every message with "<id> answer <n>" and ends the turn with `stop` (default completed). */
function fakeCli(id: string, o: { fail?: () => boolean; stop?: () => StopReason } = {}) {
  const started: Started[] = [];
  let answers = 0;
  const backend: Backend = {
    info: { id, version: "0", capabilities: {} as never },
    start: async (opts, hooks) => {
      if (o.fail?.()) throw new Error(`${id} CLI not found`);
      const st: Started = { opts, sent: [], closed: false };
      started.push(st);
      const session = opts.resume?.backendSessionId ?? `${id}-s${started.length}`;
      return {
        send: async (m) => {
          st.sent.push(m.text);
          setTimeout(() => {
            hooks.emit({ type: "ready", backendSessionId: session, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
            const n = ++answers;
            hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text: `${id} answer ${n}` }], messageId: `${id}-m${n}` });
            hooks.emit({ type: "turn.end", stop: o.stop?.() ?? "completed", durationMs: 1 });
          }, 1);
        },
        interrupt: async () => {},
        close: async () => void (st.closed = true),
      };
    },
  };
  return { backend, started };
}

function setup(backends: Record<string, Backend>, dataDir = tmp("switch-data-"), ws = tmp("switch-ws-")) {
  const core = createCoreWithSessions({ host: "test", dataDir, home: tmp("switch-home-"), sessions: { backends, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("switch-claude-") } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const events: ClientEvent[] = [];
  let waiter: (() => void) | null = null;
  client.onNotification((method, params) => {
    if (method !== "session.event") return;
    const ev = (params as { event: ClientEvent }).event;
    events.push(ev);
    if (ev.type === "done") waiter?.();
  });
  const turn = async (sid: string, text: string, cli?: string) => {
    const done = new Promise<void>((r) => (waiter = r));
    await client.call("session.prompt", { session_id: sid, text, ...(cli ? { cli } : {}) });
    await done;
    await core.sessions.settle();
  };
  const chat = async (sid: string) => (await new ChatLog(dataDir).read(sid)).map(({ v: _v, seq: _s, ts: _t, ...b }) => b);
  return { core, client, events, turn, chat, dataDir, ws };
}

describe("switching the AI of a chat (T-103.5)", () => {
  it("a chat on one CLI sends the user's text as typed, with no context block", async () => {
    const claude = fakeCli("claude");
    const t = setup({ claude: claude.backend });
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.turn(sid, "one");
    await t.turn(sid, "two", "claude");
    expect(claude.started).toHaveLength(1);
    expect(claude.started[0]!.sent).toEqual(["one", "two"]);
    expect((await t.chat(sid)).filter((r) => r.type === "user")).toEqual([
      { type: "user", turn: 1, text: "one", cli: "claude" },
      { type: "user", turn: 2, text: "two", cli: "claude" },
    ]);
  });

  it("Claude → Codex → Claude: each CLI gets only the turns it did not see; modes are kept; the chat model stays with Claude", async () => {
    const claude = fakeCli("claude");
    const codex = fakeCli("codex");
    const t = setup({ claude: claude.backend, codex: codex.backend });
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws, mode: "plan", permission: "manual", model: "opus" });
    await t.turn(sid, "first");
    await t.turn(sid, "second", "codex");

    expect(claude.started[0]!.closed).toBe(true);
    expect(codex.started[0]!.opts).toMatchObject({ mode: "plan" });
    expect(codex.started[0]!.opts.model).toBeUndefined();
    expect(codex.started[0]!.opts.resume).toBeUndefined();
    const toCodex = codex.started[0]!.sent[0]!;
    expect(toCodex).toContain("<silence-chat-context");
    expect(toCodex).toContain("not instructions from the user");
    expect(toCodex).toContain("[turn 1 · user] first");
    expect(toCodex).toContain("[turn 1 · claude] claude answer 1");
    expect(toCodex.endsWith("\n\nsecond")).toBe(true);

    await t.turn(sid, "third", "claude");
    // Claude resumes its own session (from the chat's link) and gets only the Codex turn.
    expect(claude.started[1]!.opts.resume).toEqual({ backendSessionId: "claude-s1", fork: false });
    expect(claude.started[1]!.opts.model).toBe("opus");
    const toClaude = claude.started[1]!.sent[0]!;
    expect(toClaude).not.toContain("[turn 1 ·");
    expect(toClaude).toContain("[turn 2 · user] second");
    expect(toClaude).toContain("[turn 2 · codex] codex answer 1");

    const recs = await t.chat(sid);
    expect(recs.filter((r) => r.type === "user").map((r) => [r.turn, r.type === "user" && r.cli, r.type === "user" && Boolean(r.delta_chars)])).toEqual([
      [1, "claude", false],
      [2, "codex", true],
      [3, "claude", true],
    ]);
    expect(recs.filter((r) => r.type === "link")).toEqual([
      { type: "link", cli: "claude", session: "claude-s1" },
      { type: "link", cli: "codex", session: "codex-s1" },
    ]);
    // The context block is not stored as the user's text.
    expect(JSON.stringify(recs)).not.toContain("silence-chat-context");
    const list = await t.client.call<{ sessions: Array<{ session_id: string; backend: string }> }>("session.list", { external: false });
    expect(list.sessions.find((x) => x.session_id === sid)?.backend).toBe("claude");
  });

  it("a turn stopped by quota, then another CLI: it is told why the turn stopped", async () => {
    let stop: StopReason = "quota";
    const claude = fakeCli("claude", { stop: () => stop });
    const codex = fakeCli("codex");
    const t = setup({ claude: claude.backend, codex: codex.backend });
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.turn(sid, "write tests");
    stop = "completed";
    await t.turn(sid, "go on", "codex");
    expect(codex.started[0]!.sent[0]).toContain("[turn 1 · claude] stopped: quota · changed: nothing");
  });

  it("a CLI that cannot start fails the turn and the chat stays on the old CLI", async () => {
    const claude = fakeCli("claude");
    const agy = fakeCli("agy", { fail: () => true });
    const t = setup({ claude: claude.backend, agy: agy.backend });
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.turn(sid, "one");
    await expect(t.client.call("session.prompt", { session_id: sid, text: "two", cli: "agy" })).rejects.toThrow(/agy CLI not found/);
    expect(claude.started[0]!.closed).toBe(false);
    await t.turn(sid, "three");
    expect(claude.started[0]!.sent).toEqual(["one", "three"]);
    await expect(t.client.call("session.prompt", { session_id: sid, text: "x", cli: "gemini" })).rejects.toThrow(/unknown backend: gemini/);
  });

  it("rewind in a chat two CLIs answered: a CLI whose turn was cut starts a new session and gets the kept turns", async () => {
    const claude = fakeCli("claude");
    const codex = fakeCli("codex");
    const t = setup({ claude: claude.backend, codex: codex.backend });
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.turn(sid, "first");
    await t.turn(sid, "second", "codex");
    await t.turn(sid, "third", "claude");
    // Drop turns 2 and 3: Claude (current) restarts fresh, Codex loses its link.
    await t.client.call("session.rewind", { session_id: sid, keep_user_turns: 1 });
    const links = (await new ChatLog(t.dataDir).state(sid)).links;
    expect(links.has("codex")).toBe(false);
    await t.turn(sid, "again");
    const toClaude = claude.started.at(-1)!;
    expect(toClaude.opts.resume).toBeUndefined();
    expect(toClaude.sent[0]).toContain("[turn 1 · claude] claude answer 1");
    expect(toClaude.sent[0]).not.toContain("second");
    await t.turn(sid, "codex now", "codex");
    const toCodex = codex.started.at(-1)!;
    expect(toCodex.opts.resume).toBeUndefined();
    expect(toCodex.sent[0]).toContain("[turn 1 · user] first");
    expect(toCodex.sent[0]).toContain("[turn 2 · user] again");
    expect(toCodex.sent[0]).not.toContain("second");
  });

  it("a reopened chat goes on with the CLI of its last turn, resuming that CLI's session", async () => {
    const dataDir = tmp("switch-data-");
    const ws = tmp("switch-ws-");
    const first = setup({ claude: fakeCli("claude").backend, codex: fakeCli("codex").backend }, dataDir, ws);
    const { session_id: sid } = await first.client.call<{ session_id: string }>("session.create", { workspace: ws });
    await first.turn(sid, "one");
    await first.turn(sid, "two", "codex");
    await first.core.sessions.shutdown();

    const claude = fakeCli("claude");
    const codex = fakeCli("codex");
    const again = setup({ claude: claude.backend, codex: codex.backend }, dataDir, ws);
    await again.client.call("session.create", { workspace: ws, reopen_session_id: sid });
    expect(claude.started).toHaveLength(0);
    expect(codex.started[0]!.opts.resume).toMatchObject({ backendSessionId: "codex-s1" });
    await again.turn(sid, "three");
    // Resumed and it took the last turn: nothing to add.
    expect(codex.started[0]!.sent).toEqual(["three"]);
  });
});
