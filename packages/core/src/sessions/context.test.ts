// session.context on a core chat (T-032.4, T-343): each AI's own number, kept across AIs and restarts.
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, ContextSnapshot, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const SNAP: ContextSnapshot = {
  used: 20500,
  window: 200000,
  model: "opus",
  rows: [
    { id: "memory_files", kind: "used", tokens: 500, items: [{ name: "CLAUDE.md", tokens: 500 }] },
    { id: "messages", kind: "used", tokens: 20000 },
    { id: "free_space", kind: "free", tokens: 179500 },
  ],
};
const none = (cli: string) => ({ cli, current: true, turn: 0, used: 0, window: 0, model: "", measured: false, rows: [] });

interface Opened {
  cli: string;
  start: StartOptions;
  hooks: BackendHooks;
  sent: string[];
}

/** A core with fake Claude, Codex and agy; `dirs` = go on with the data of an earlier one. */
function run(contextUsage: () => Promise<ContextSnapshot> = async () => SNAP, dirs = { data: tmp("ctx-data-"), home: tmp("ctx-home-") }, ai = { canResume: true }) {
  const opened: Opened[] = [];
  let n = 0;
  const fake = (cli: string): Backend => ({
    info: fakeInfo(cli, { decide: "callback" }),
    start: async (start, hooks) => {
      if (start.resume && !ai.canResume) throw new Error("no such session");
      const o: Opened = { cli, start, hooks, sent: [] };
      opened.push(o);
      const id = start.resume?.backendSessionId ?? `${cli}-${++n}`;
      const ready = () => hooks.emit({ type: "ready", backendSessionId: id, model: "", tools: [], backendVersion: "0", auth: { source: "x" } });
      // Claude says which session it is on only with its first message, the others at once.
      if (cli !== "claude") ready();
      return {
        send: async (m) => {
          if (cli === "claude" && !o.sent.length) ready();
          o.sent.push(m.text);
        },
        interrupt: async () => {},
        compact: async () => {},
        close: async () => {},
        ...(cli === "claude" ? { contextUsage } : {}),
      };
    },
  });
  const core = createCoreWithSessions({
    host: "test",
    dataDir: dirs.data,
    home: dirs.home,
    sessions: { backends: { claude: fake("claude"), codex: fake("codex"), agy: fake("agy") }, listExternal: async () => [], externalMessages: async () => [], snapshot: async () => null, worktreeBase: tmp("ctx-wt-"), newId: () => "c-1" },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const context = async () => (await client.call<{ ais: any[] }>("session.context", { session_id: "c-1" })).ais;
  /** One whole turn of `cli`; `calls` = what it says after each model call. */
  const turn = async (cli: string, text: string, calls: Array<{ used: number; window: number; input?: number }> = []) => {
    await client.call("session.prompt", { session_id: "c-1", text, cli });
    const h = opened.at(-1)!;
    expect(h.cli).toBe(cli);
    for (const c of calls) h.hooks.emit({ type: "context", model: `${cli}-model`, ...c });
    h.hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await core.sessions.settle();
  };
  const create = (mode = "ask") => client.call("session.create", { workspace: tmp("ctx-ws-"), mode });
  return { client, core, opened, context, turn, create, dirs };
}

describe("the cache of a chat (T-387)", () => {
  const cacheOf = async (t: ReturnType<typeof run>, cli = "claude") => (await t.context()).find((a) => a.cli === cli)?.cache;
  /** A turn of Claude that says what it sent. */
  const said = async (t: ReturnType<typeof run>, more: object = {}, model?: string) => {
    await t.client.call("session.prompt", { session_id: "c-1", text: "go", cli: "claude", ...(model ? { model } : {}) });
    const h = t.opened.at(-1)!;
    h.hooks.emit({ type: "cache", read: 90_000, total: 120_000, ttlMs: 3_600_000, ran: "claude-opus-5-6", ...more });
    h.hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await t.core.sessions.settle();
  };

  it("is told with the context and the history, with the model picked, and is there after a restart", async () => {
    const t = run();
    await t.create();
    await said(t, {}, "opus");
    const want = { at: expect.any(Number), ttl_ms: 3_600_000, read: 90_000, total: 120_000, model: "opus", ran: "claude-opus-5-6" };
    expect(await cacheOf(t)).toEqual(want);
    expect((await t.client.call<any>("session.history", { session_id: "c-1" })).cache).toEqual(want);
    const again = run(undefined, t.dirs);
    expect(await cacheOf(again)).toEqual(want);
    expect((await again.core.sessions.closedHistory("c-1")).cache).toEqual(want);
  });

  it("is lost with another account, until the next turn", async () => {
    const t = run();
    await t.create();
    await said(t);
    await t.core.sessions.closeCli("claude"); // signed in again to the same one
    t.core.sessions.accountTimes.changed("claude", "a", "a");
    t.core.sessions.accountTimes.changed("codex", "a", "b");
    expect(await cacheOf(t)).not.toHaveProperty("lost");
    t.core.sessions.accountTimes.changed("claude", "a", "b");
    expect(await cacheOf(t)).toMatchObject({ lost: "account" });
    await new Promise((r) => setTimeout(r, 5));
    await said(t);
    expect(await cacheOf(t)).not.toHaveProperty("lost");
  });

  it("is that of the session now: nothing for a new one, though the chat still has the record of the last", async () => {
    const t = run();
    await t.create();
    await said(t);
    await t.client.call("session.prompt", { session_id: "c-1", text: "you?", cli: "codex" });
    t.opened.at(-1)!.hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await t.core.sessions.settle();
    expect((await t.client.call<any>("session.history", { session_id: "c-1" })).cache).toBeUndefined();
    expect(await cacheOf(t)).toMatchObject({ total: 120_000 }); // Claude's own session is still there
  });

  it("is nothing when the AI's session is gone and a new one took its place", async () => {
    const ai = { canResume: true };
    const t = run(undefined, undefined, ai);
    await t.create();
    await said(t);
    ai.canResume = false;
    await t.core.sessions.closeCli("claude");
    await t.client.call("session.prompt", { session_id: "c-1", text: "on", cli: "claude" });
    expect(t.opened).toHaveLength(2);
    expect(await cacheOf(t)).toBeUndefined();
    expect((await t.client.call<any>("session.history", { session_id: "c-1" })).cache).toBeUndefined();
  });

  it("is told also when nobody could say how full the chat is", async () => {
    const t = run(async () => {
      throw new Error("the app was closed first");
    });
    await t.create();
    await said(t);
    expect(await cacheOf(run(undefined, t.dirs))).toMatchObject({ total: 120_000 });
  });

  it("a call between turns (a background command ended) is kept over a restart as well", async () => {
    const t = run();
    await t.create();
    await said(t);
    t.opened.at(-1)!.hooks.emit({ type: "cache", read: 1, total: 130_000 });
    await t.core.sessions.settle();
    expect(await cacheOf(run(undefined, t.dirs))).toMatchObject({ total: 130_000, ttl_ms: 3_600_000 });
  });

  it("is not known any more once the AI compacted its session", async () => {
    const t = run();
    await t.create();
    await said(t);
    const done = t.client.call("session.compact", { session_id: "c-1", cli: "claude" });
    await new Promise((r) => setTimeout(r, 20));
    t.opened.at(-1)!.hooks.emit({ type: "compacted", trigger: "manual", preTokens: 1 });
    t.opened.at(-1)!.hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await done;
    expect(await cacheOf(t)).toBeUndefined();
    expect(await cacheOf(run(undefined, t.dirs))).toBeUndefined();
  });
});

describe("session.context", () => {
  it("has the chat's AI without a number before the first turn, and does not ask it", async () => {
    const t = run(async () => {
      throw new Error("must not be asked before a turn");
    });
    await t.create();
    expect(await t.context()).toEqual([none("claude")]);
  });

  it("asks Claude itself, with what each row is made of", async () => {
    const t = run();
    await t.create();
    await t.turn("claude", "hi");
    expect(await t.context()).toEqual([{ cli: "claude", current: true, turn: 1, measured: true, ...SNAP }]);
  });

  it("falls back to no number when Claude cannot answer, and rejects unknown sessions", async () => {
    const t = run(async () => {
      throw new Error("boom");
    });
    await t.create();
    await t.turn("claude", "hi");
    expect(await t.context()).toEqual([none("claude")]);
    await expect(t.client.call("session.context", { session_id: "nope" })).rejects.toThrow(/unknown session/);
  });

  it("a Claude that never answers holds up nothing: the next message goes out, the question ends", async () => {
    const t = run(() => new Promise(() => {}));
    await t.create();
    await t.turn("claude", "hi");
    await t.client.call("session.prompt", { session_id: "c-1", text: "again" });
    expect(t.opened[0]!.sent).toHaveLength(2);
    t.opened[0]!.hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    expect(await t.context()).toEqual([none("claude")]);
    await t.core.sessions.settle();
  }, 15_000);

  it("splits Codex's total by what its first call took, and keeps that when the chat comes back to it", async () => {
    const t = run();
    await t.create();
    // 400 characters: about 100 tokens of the 11 100 sent.
    await t.turn("codex", "x".repeat(400), [{ used: 11200, window: 258400, input: 11100 }, { used: 15000, window: 258400, input: 14000 }]);
    const [codex] = await t.context();
    expect(codex).toMatchObject({ cli: "codex", current: true, turn: 1, used: 15000, window: 258400, model: "codex-model", measured: true });
    expect(codex.rows.map((r: any) => [r.id, r.tokens, r.approx])).toEqual([["base", 11000, true], ["messages", 4000, true], ["free_space", 243400, undefined]]);

    await t.turn("claude", "and you?");
    expect((await t.context()).map((a) => [a.cli, a.current, a.turn, a.used])).toEqual([["claude", true, 2, 20500], ["codex", false, 1, 15000]]);

    // Codex resumed in a new process: its first number there is no first call.
    await t.turn("codex", "back", [{ used: 16000, window: 258400, input: 15900 }]);
    expect(t.opened.at(-1)!.start.resume).toMatchObject({ backendSessionId: "codex-2" });
    const back = await t.context();
    expect(back.map((a) => [a.cli, a.turn, a.used])).toEqual([["codex", 3, 16000], ["claude", 2, 20500]]);
    expect(back[0].rows[0]).toMatchObject({ id: "base", tokens: 11000 });
    // Claude's kept rows have no lists.
    expect(back[1].rows).toEqual(SNAP.rows.map(({ items: _i, ...r }) => r));
  });

  it("has the numbers of a chat that was not opened again after a restart", async () => {
    const t = run();
    await t.create();
    await t.turn("claude", "hi");
    await t.turn("agy", "yo", [{ used: 9700, window: 1048576, input: 9600 }]);
    const again = run(undefined, t.dirs);
    expect((await again.context()).map((a) => [a.cli, a.current, a.turn, a.used])).toEqual([["agy", true, 2, 9700], ["claude", false, 1, 20500]]);
    expect(again.opened).toHaveLength(0);
  });

  it("a rewind makes the numbers of what it cut void, also after a restart", async () => {
    const t = run();
    await t.create();
    await t.turn("codex", "one", [{ used: 12000, window: 258400, input: 11900 }]);
    await t.turn("claude", "two");
    await t.client.call("session.rewind", { session_id: "c-1", keep_user_turns: 1 });
    // Claude's session is a new one that gets the kept turns; Codex never saw what was cut.
    const after = [["claude", false, 0], ["codex", true, 12000]];
    expect((await t.context()).map((a) => [a.cli, a.measured, a.used])).toEqual(after);
    const kept = (await run(undefined, t.dirs).context()).map((a) => [a.cli, a.measured, a.used]);
    expect(kept.find((k) => k[0] === "claude")?.[1] ?? false).toBe(false);
    expect(kept).toContainEqual(["codex", true, 12000]);
  });

  it("a summary starts every AI anew, so no old number stays", async () => {
    const t = run();
    await t.create();
    await t.turn("codex", "one", [{ used: 12000, window: 258400, input: 11900 }]);
    const p = t.client.call("session.summarize", { session_id: "c-1", keep_user_turns: 1, range: "upto" });
    await expect.poll(() => t.opened.length === 3 && t.opened[2]!.sent.length).toBe(1);
    const side = t.opened.at(-1)!.hooks;
    side.emit({ type: "message", role: "assistant", content: [{ type: "text", text: "short" }], messageId: "m" });
    side.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await p;
    expect(await t.context()).toEqual([none("codex")]);
  });
});
