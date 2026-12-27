// session.compact (T-344): the chat's AI compacts its own session; the chat gets no turn and stays usable whatever happens.
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendEvent, BackendHooks, Decision, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { ChatLog } from "../store/chatLog.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

interface Opened {
  start: StartOptions;
  hooks: BackendHooks;
  sent: string[];
  compacts: number;
  reverted: string[];
  closed: boolean;
}

function run(o: { cannot?: string; none?: boolean } = {}) {
  const opened: Opened[] = [];
  const fake = (id: string): Backend => ({
    info: fakeInfo(id, { decide: "callback" }),
    start: async (start, hooks) => {
      const x: Opened = { start, hooks, sent: [], compacts: 0, reverted: [], closed: false };
      opened.push(x);
      hooks.emit({ type: "ready", backendSessionId: start.resume?.backendSessionId ?? `${id}-${opened.length}`, model: "", tools: [], backendVersion: "0", auth: { source: "x" } });
      return {
        send: async (m) => void x.sent.push(m.text),
        interrupt: async () => {},
        close: async () => void (x.closed = true),
        revertTo: async (ref) => void x.reverted.push(ref),
        ...(o.none ? {} : { compact: async () => void x.compacts++, cannotCompact: () => o.cannot }),
      };
    },
  });
  let ids = 0;
  const dataDir = tmp("cmp-data-");
  const ws = tmp("cmp-ws-");
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("cmp-home-"),
    sessions: { backends: { codex: fake("codex"), agy: fake("agy") }, listExternal: async () => [], externalMessages: async () => [], snapshot: async () => null, worktreeBase: tmp("cmp-wt-"), newId: () => `c-${++ids}` },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const seen: string[] = [];
  client.onNotification((m, p) => void (m === "session.event" && seen.push((p as { event: { type: string } }).event.type)));
  const now = () => opened.at(-1)!;
  const emit = (...evs: BackendEvent[]) => evs.forEach((e) => now().hooks.emit(e));
  const end: BackendEvent = { type: "turn.end", stop: "completed", durationMs: 1 };
  let turns = 0;
  const turn = async (text: string, cli = "codex", used = 50_000) => {
    await client.call("session.prompt", { session_id: "c-1", text, cli });
    emit({ type: "context", used, window: 200_000, input: 11_000, model: "m" }, { type: "message", role: "assistant", content: [{ type: "text", text: `answer to ${text}` }], messageId: `m${++turns}` }, { ...end, ref: `t${turns}` } as BackendEvent);
    await core.sessions.settle();
  };
  const start = async (cli = "codex") => void (await client.call("session.create", { workspace: ws, backend: cli }));
  const records = async () => (await new ChatLog(dataDir).read("c-1")).map((r) => r.type);
  const context = async () => (await client.call<{ ais: any[] }>("session.context", { session_id: "c-1" })).ais;
  return { client, core, opened, now, emit, end, turn, start, records, context, seen, ws };
}

/** Asks for it and waits until the AI is at it. In an object: awaiting the call itself would wait for its end. */
const began = async (t: ReturnType<typeof run>, cli = "codex") => {
  const count = () => t.opened.reduce((n, x) => n + x.compacts, 0);
  const before = count();
  const call = t.client.call("session.compact", { session_id: "c-1", cli });
  call.catch(() => {});
  await expect.poll(count).toBe(before + 1);
  return { call };
};

describe("session.compact", () => {
  it("adds no turn, words or events to the chat, refuses tools and sends, and has the new number", async () => {
    const t = run();
    await t.start();
    await t.turn("one");
    const [before, seen] = [await t.records(), t.seen.length];
    const { call } = await began(t);
    await expect(t.client.call("session.prompt", { session_id: "c-1", text: "now" })).rejects.toThrow(/already running/);
    const d: Decision = await t.now().hooks.decide({ callId: "x", name: "read", args: { path: "a" }, raw: { tool: "read", input: {} } } as never);
    expect(d).toMatchObject({ action: "deny", reason: expect.stringContaining("compacting") });
    t.emit(
      { type: "text.delta", text: "summary" },
      { type: "message", role: "assistant", content: [{ type: "text", text: "summary" }], messageId: "s" },
      { type: "context", used: 13_000, window: 200_000, model: "m" },
      { type: "compacted", trigger: "manual", preTokens: 0 },
      t.end,
    );
    await expect(call).resolves.toEqual({ ok: true });
    await t.core.sessions.settle();
    expect((await t.records()).slice(before.length)).toEqual(["compact", "context"]);
    expect(t.seen.slice(seen)).toEqual([]);
    const [c] = await t.context();
    expect(c).toMatchObject({ cli: "codex", used: 13_000, measured: true, turn: 1 });
    expect(c.rows[0]).toMatchObject({ id: "base", approx: true }); // the split survives it
    await t.turn("two");
    expect(t.opened).toHaveLength(1);
  });

  it("without a new number the old one is gone, and the next turn brings one with its split", async () => {
    const t = run();
    await t.start("agy");
    await t.turn("one", "agy");
    const { call } = await began(t, "agy");
    t.emit({ type: "compacted", trigger: "manual", preTokens: 0 }, t.end);
    await call;
    expect(await t.context()).toMatchObject([{ cli: "agy", measured: false }]);
    await t.turn("two", "agy", 14_000);
    const [c] = await t.context();
    expect(c).toMatchObject({ used: 14_000, measured: true });
    expect(c.rows).toHaveLength(3);
  });

  it("is refused before the first turn, for an AI the chat is not with, and when the AI cannot", async () => {
    const t = run({ cannot: "no such command" });
    await t.start();
    const ask = (cli = "codex") => t.client.call("session.compact", { session_id: "c-1", cli });
    await expect(ask()).rejects.toThrow(/nothing to compact/);
    await t.turn("one");
    await expect(ask("agy")).rejects.toThrow(/with codex now/);
    await expect(ask()).rejects.toThrow(/no such command/);
    expect((await t.context())[0].can_compact).toBe(false);
    await t.turn("two");
    const none = run({ none: true });
    await none.start();
    await none.turn("one");
    expect((await none.context())[0].can_compact).toBe(false);
  });

  it("the AI ended without compacting: its words are the reason, the number stays, the same process goes on", async () => {
    const t = run();
    await t.start();
    await t.turn("one");
    const { call } = await began(t);
    t.emit({ type: "message", role: "assistant", content: [{ type: "text", text: "Not enough messages." }], messageId: "s" }, t.end);
    await expect(call).rejects.toThrow("Not enough messages.");
    expect((await t.context())[0]).toMatchObject({ used: 50_000 });
    await t.turn("two");
    expect(t.opened).toHaveLength(1);
  });

  it("Stop ends it at once; the next message resumes the session in a new process", async () => {
    const t = run();
    await t.start();
    await t.turn("one");
    const { call } = await began(t);
    await t.client.call("session.abort", { session_id: "c-1" });
    await expect(call).rejects.toThrow("stopped");
    expect(t.opened[0]!.closed).toBe(true);
    await t.turn("two");
    expect(t.opened).toHaveLength(2);
    expect(t.now().start.resume).toMatchObject({ backendSessionId: "codex-1" });
    expect(await t.records()).not.toContain("compact");
  });

  it("gives up after 5 minutes, and the chat goes on in a new process", async () => {
    const t = run();
    await t.start();
    await t.turn("one");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { call } = await began(t);
      vi.advanceTimersByTime(5 * 60_000);
      await expect(call).rejects.toThrow(/did not finish/);
    } finally {
      vi.useRealTimers();
    }
    expect(t.opened[0]!.closed).toBe(true);
    await t.turn("two");
    expect(t.opened).toHaveLength(2);
  });

  it("closing the chat meanwhile does not leave the call hanging", async () => {
    const t = run();
    await t.start();
    await t.turn("one");
    const { call } = await began(t);
    await t.client.call("session.close", { session_id: "c-1" });
    await expect(call).rejects.toThrow(/closed/);
  });

  it("does not run with a repository config that changed and is not approved", async () => {
    const t = run();
    await t.start();
    await t.turn("one");
    writeFileSync(path.join(t.ws, ".mcp.json"), JSON.stringify({ mcpServers: { x: { command: "node", args: ["x.js"] } } }));
    await expect(t.client.call("session.compact", { session_id: "c-1", cli: "codex" })).rejects.toThrow();
    expect(t.opened[0]!.compacts).toBe(0);
  });

  it("a fork from a message after it starts a new session with the turns before that message", async () => {
    const t = run();
    await t.start();
    await t.turn("one");
    const { call } = await began(t);
    t.emit({ type: "compacted", trigger: "manual", preTokens: 0 }, t.end);
    await call;
    await t.turn("two");
    const { session_id } = await t.client.call<{ session_id: string }>("session.fork", { session_id: "c-1", keep_user_turns: 1 });
    expect(t.now().start.resume).toBeUndefined();
    await t.client.call("session.prompt", { session_id, text: "three" });
    await expect.poll(() => t.now().sent).toHaveLength(1);
    expect(t.now().sent[0]).toMatch(/answer to one[\s\S]*three/);
    expect(t.now().sent[0]).not.toContain("answer to two");
  });

  it("a rewind after it starts a new session with the turns that stay, instead of cutting the compacted one", async () => {
    const t = run();
    await t.start();
    await t.turn("one");
    await t.turn("two");
    const { call } = await began(t);
    t.emit({ type: "compacted", trigger: "manual", preTokens: 0 }, t.end);
    await call;
    await t.turn("three");
    await t.client.call("session.rewind", { session_id: "c-1", keep_user_turns: 2 });
    expect(t.opened[0]!.reverted).toEqual([]);
    expect(t.now().start.resume).toBeUndefined();
    await t.turn("four");
    expect(t.now().sent[0]).toMatch(/answer to one[\s\S]*answer to two[\s\S]*four/);
    expect(t.now().sent[0]).not.toContain("three");
    // That session was not compacted: it can be cut again.
    await t.turn("five");
    await t.client.call("session.rewind", { session_id: "c-1", keep_user_turns: 3 });
    expect(t.now().reverted).toHaveLength(1);
  });
});
