// Picking the AI per turn (T-103.5): the core hands the chat to another CLI between turns, resumes its
// session from the chat's link, and sends the turns it has not seen (ADR 0007 Decision 3).
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, StartOptions, StopReason } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { ChatLog } from "../store/chatLog.js";
import type { ClientEvent } from "./manager.js";
import { claudeCatalog, FALLBACK_MODELS } from "../backends/claude/models.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

interface Started {
  opts: StartOptions;
  sent: string[];
  closed: boolean;
  /** `setModel(model, effort)` calls (T-132). */
  picks: Array<[string | undefined, string | undefined]>;
}

/** A CLI that answers every message with "<id> answer <n>" and ends the turn with `stop` (default completed). */
function fakeCli(id: string, o: { fail?: () => boolean; stop?: () => StopReason } = {}) {
  const started: Started[] = [];
  let answers = 0;
  const backend: Backend = {
    info: fakeInfo(id),
    start: async (opts, hooks) => {
      if (o.fail?.()) throw new Error(`${id} CLI not found`);
      const st: Started = { opts, sent: [], closed: false, picks: [] };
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
        setModel: async (model, effort) => void st.picks.push([model, effort]),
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
  const turn = async (sid: string, text: string, cli?: string, pick?: { model?: string; effort?: string }) => {
    const done = new Promise<void>((r) => (waiter = r));
    await client.call("session.prompt", { session_id: sid, text, ...(cli ? { cli } : {}), ...(pick ?? {}) });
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

  it("Claude → Codex → Claude: each CLI gets only the turns it did not see; modes are kept; each CLI starts on the turn's model pick", async () => {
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

    await t.turn(sid, "third", "claude", { model: "opus", effort: "high" });
    // Claude resumes its own session (from the chat's link) and gets only the Codex turn.
    expect(claude.started[1]!.opts.resume).toEqual({ backendSessionId: "claude-s1", fork: false });
    expect(claude.started[1]!.opts).toMatchObject({ model: "opus", effort: "high" });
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

describe("handed-off work that died with the core (T-122)", () => {
  /** A Claude chat whose core died in turn 2 while Codex reviewed for it; `open` = a new run on the same data. */
  async function crashed(o: { linkLost?: boolean } = {}) {
    const dataDir = tmp("lost-data-");
    const ws = tmp("lost-ws-");
    const first = setup({ claude: fakeCli("claude").backend, codex: fakeCli("codex").backend }, dataDir, ws);
    const { session_id: sid } = await first.client.call<{ session_id: string }>("session.create", { workspace: ws });
    await first.turn(sid, "one");
    await first.core.sessions.shutdown();
    const log = new ChatLog(dataDir);
    if (o.linkLost) await log.append(sid, { type: "link", cli: "claude", session: "" });
    await log.append(sid, { type: "user", turn: 2, text: "get it reviewed", cli: "claude" });
    await log.append(sid, { type: "assistant", turn: 2, cli: "claude", text: "asking Codex" });
    await log.append(sid, { type: "dispatch", id: "d1", cli: "codex", permission: "read", goal: "review login.ts" });
    const open = async () => {
      const claude = fakeCli("claude");
      const codex = fakeCli("codex");
      const t = setup({ claude: claude.backend, codex: codex.backend }, dataDir, ws);
      await t.client.call("session.create", { workspace: ws, reopen_session_id: sid });
      return { ...t, claude: claude.started, codex: codex.started };
    };
    return { sid, open };
  }
  const count = (text: string, part: string) => text.split(part).length - 1;

  it("same CLI, session resumed: told on its next turn, after the user's text, also when the core restarted again before it; once only", async () => {
    const { sid, open } = await crashed();
    await (await open()).core.sessions.shutdown();

    const t = await open();
    expect(t.claude[0]!.opts.resume).toMatchObject({ backendSessionId: "claude-s1" });
    await t.turn(sid, "go on");
    await t.turn(sid, "next");
    const [told, next] = t.claude[0]!.sent;
    // Its last turn was cut off too (T-359): that note goes first.
    expect(told).toMatch(/^go on\n\n<silence-cut-off>[^]*<\/silence-cut-off>\n\n<silence-lost-work>/);
    expect(count(told!, "<silence-cut-off>")).toBe(1);
    expect(count(told!, "turn 2, delegated to codex (read): review login.ts")).toBe(1);
    expect(told).not.toContain("<silence-chat-context");
    expect(next).toBe("next");
    // The note is not stored as the user's text.
    expect((await t.chat(sid)).filter((r) => r.type === "user").map((r) => r.type === "user" && r.text)).toEqual(["one", "get it reviewed", "go on", "next"]);
    await t.core.sessions.shutdown();

    const later = await open();
    await later.turn(sid, "later");
    expect(later.claude[0]!.sent).toEqual(["later"]);
  });

  it("the chat goes to another AI first: that one reads it in the delta, Claude is told when it takes a turn again; each once", async () => {
    const { sid, open } = await crashed();
    const t = await open();
    await t.turn(sid, "you take it", "codex");
    const toCodex = t.codex[0]!.sent[0]!;
    expect(toCodex).toContain("lost when 5ilence restarted, no result will come: delegated to codex (read): review login.ts");
    expect(toCodex).not.toContain("<silence-lost-work>");

    await t.turn(sid, "back to you", "claude");
    await t.turn(sid, "more");
    const [back, more] = t.claude[1]!.sent;
    expect(back).toContain("[turn 3 · codex]");
    expect(count(back!, "review login.ts")).toBe(1);
    expect(back!.endsWith("</silence-lost-work>")).toBe(true);
    expect(more).toBe("more");
  });

  it("same CLI but its session is gone: the new session reads it in the whole chat, no second note", async () => {
    const { sid, open } = await crashed({ linkLost: true });
    const t = await open();
    expect(t.claude[0]!.opts.resume).toBeUndefined();
    await t.turn(sid, "go on");
    const sent = t.claude[0]!.sent[0]!;
    expect(sent).toContain("lost when 5ilence restarted");
    expect(sent).not.toContain("<silence-lost-work>");
  });
});

describe("model and effort per chat turn (T-132)", () => {
  it("same CLI: a changed pick reaches it before the turn, an unchanged one is not sent again; the chat records it", async () => {
    const claude = fakeCli("claude");
    const t = setup({ claude: claude.backend });
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws, model: "opus" });
    await t.turn(sid, "one", "claude", { model: "opus" });
    await t.turn(sid, "two", "claude", { model: "sonnet", effort: "low" });
    await t.turn(sid, "three", "claude", { model: "sonnet", effort: "low" });
    await t.turn(sid, "four", "claude", { model: "" });
    expect(claude.started).toHaveLength(1);
    expect(claude.started[0]!.picks).toEqual([
      ["sonnet", "low"],
      [undefined, undefined],
    ]);
    expect((await t.chat(sid)).filter((r) => r.type === "user").map((r) => r.type === "user" && [r.model, r.effort])).toEqual([
      ["opus", undefined],
      ["sonnet", "low"],
      ["sonnet", "low"],
      [undefined, undefined],
    ]);
  });

  it("switching CLI: the new one starts on the turn's pick; without one, on its own default (not the old CLI's model)", async () => {
    const claude = fakeCli("claude");
    const codex = fakeCli("codex");
    const t = setup({ claude: claude.backend, codex: codex.backend });
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws, model: "opus", effort: "high" });
    await t.turn(sid, "one");
    expect(claude.started[0]!.opts).toMatchObject({ model: "opus", effort: "high" });
    await t.turn(sid, "two", "codex", { model: "gpt-x", effort: "xhigh" });
    expect(codex.started[0]!.opts).toMatchObject({ model: "gpt-x", effort: "xhigh" });
    expect(codex.started[0]!.picks).toEqual([]);
    await t.turn(sid, "three", "claude");
    expect(claude.started[1]!.opts.model).toBeUndefined();
    expect(claude.started[1]!.opts.effort).toBeUndefined();
  });

  it("an unknown effort is dropped (the CLI's default), the model is kept", async () => {
    const claude = fakeCli("claude");
    const t = setup({ claude: claude.backend });
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.turn(sid, "one", "claude", { model: "haiku", effort: "auto" });
    expect(claude.started[0]!.picks).toEqual([["haiku", undefined]]);
  });
});

describe("models.list per CLI (T-132)", () => {
  it("Codex / agy: the backend's own list, asked once per run; a CLI that cannot list gives an empty list", async () => {
    const claude = fakeCli("claude");
    Object.assign(claude.backend, { fallbackModels: FALLBACK_MODELS, catalog: claudeCatalog });
    const codex = fakeCli("codex");
    let asked = 0;
    codex.backend.listModels = async () => {
      asked++;
      return [{ id: "gpt-a", label: "GPT A", efforts: ["low"], defaultEffort: "low", isDefault: true }];
    };
    const agy = fakeCli("agy");
    agy.backend.listModels = async () => {
      throw new Error("agy not found");
    };
    const t = setup({ claude: claude.backend, codex: codex.backend, agy: agy.backend });
    type List = { models: Array<{ id: string; provider: string }>; source: string };
    const a = await t.client.call<List>("models.list", { cli: "codex" });
    await t.client.call<List>("models.list", { cli: "codex" });
    expect(a.models.map((m) => [m.id, m.provider])).toEqual([["gpt-a", "codex"]]);
    expect(asked).toBe(1);
    expect(await t.client.call<List>("models.list", { cli: "agy" })).toEqual({ models: [], source: "fallback" });
    const c = await t.client.call<List>("models.list", {});
    expect(c.source).toBe("fallback");
    expect(c.models[0]!.id).toBe("claude-opus@cli");
    await expect(t.client.call("models.list", { cli: "nope" })).rejects.toThrow(/unknown backend/);
  });
});

describe("models.list logs why a CLI gave no models (T-141)", () => {
  type List = { models: unknown[]; source: string };
  const warnings = () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    return { spy, lines: () => spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("models.list")) };
  };
  afterEach(() => vi.restoreAllMocks());

  it("a CLI that throws: one line with its name and the error; asking again within the minute adds none", async () => {
    const w = warnings();
    const agy = fakeCli("agy");
    agy.backend.listModels = async () => {
      throw new Error("agy not found");
    };
    const t = setup({ claude: fakeCli("claude").backend, agy: agy.backend });
    expect(await t.client.call<List>("models.list", { cli: "agy" })).toEqual({ models: [], source: "fallback" });
    await t.client.call<List>("models.list", { cli: "agy" });
    expect(w.lines()).toHaveLength(1);
    expect(w.lines()[0]).toMatch(/models\.list agy: no models/);
    expect(w.lines()[0]).toContain("agy not found");
  });

  it("an empty list, or a backend that cannot list, says so", async () => {
    const w = warnings();
    const codex = fakeCli("codex");
    codex.backend.listModels = async () => [];
    const agy = fakeCli("agy");
    const t = setup({ claude: fakeCli("claude").backend, codex: codex.backend, agy: agy.backend });
    await t.client.call<List>("models.list", { cli: "codex" });
    await t.client.call<List>("models.list", { cli: "agy" });
    const [c, a] = w.lines();
    expect(c).toMatch(/models\.list codex: .*listModels: returned an empty list/);
    expect(a).toMatch(/models\.list agy: .*listModels: not supported/);
    expect(c).toContain("live session: none");
  });

  it("a long error is cut, and a good list logs nothing", async () => {
    const w = warnings();
    const codex = fakeCli("codex");
    codex.backend.listModels = async () => {
      throw new Error("x".repeat(2000));
    };
    const agy = fakeCli("agy");
    agy.backend.listModels = async () => [{ id: "a", label: "A", efforts: [], defaultEffort: undefined, isDefault: true }] as never;
    const t = setup({ claude: fakeCli("claude").backend, codex: codex.backend, agy: agy.backend });
    await t.client.call<List>("models.list", { cli: "agy" });
    expect(w.lines()).toHaveLength(0);
    await t.client.call<List>("models.list", { cli: "codex" });
    expect(w.lines()).toHaveLength(1);
    expect(w.lines()[0]!.length).toBeLessThan(500);
  });
});
