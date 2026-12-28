// The chat and what Studio shows stay the same when a CLI hangs in a rewind or a fork, and Studio can put itself right (T-381).
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { CLAUDE_CAPABILITIES } from "../backends/claude/index.js";
import type { Backend, BackendHooks, SessionHandle, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { ChatLog } from "../store/chatLog.js";
import { SETTINGS_FILES } from "../repoConfig/review.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
/** For an AI that hangs: enough for all that does not, on a slow machine too. */
const CUT_MS = 600;
const prompt = (uuid: string, text: string) => ({ type: "user", uuid, message: { role: "user", content: text }, parent_tool_use_id: null });
const answer = (uuid: string) => ({ type: "assistant", uuid, message: { role: "assistant", content: [{ type: "text", text: "ok" }] }, parent_tool_use_id: null });
const TRANSCRIPT = [prompt("u1", "one"), answer("a1"), prompt("u2", "two"), answer("a2"), prompt("u3", "three"), answer("a3")] as never[];

type Hold = (o: StartOptions) => Promise<void> | undefined;

/** `hangs`: an AI does not answer in this test, so the core is not to wait long. */
function run(o: { hangs?: true; dataDir?: string; hold?: Hold; revertTo?: SessionHandle["revertTo"] } = {}) {
  const started: StartOptions[] = [];
  const hooks: BackendHooks[] = [];
  const closed: number[] = [];
  const sent: Array<{ i: number; text: string }> = [];
  let hold = o.hold;
  const fake = (id: string, extra: Partial<SessionHandle> = {}): Backend => ({
    info: {
      id,
      name: id,
      version: "0",
      capabilities: CLAUDE_CAPABILITIES,
      repoConfig: SETTINGS_FILES,
    },
    start: async (opts, h) => {
      const i = started.length;
      started.push(opts);
      hooks.push(h);
      await hold?.(opts);
      return { send: async (m) => void sent.push({ i, text: m.text }), interrupt: async () => {}, close: async () => void closed.push(i), ...extra };
    },
  });
  let n = 0;
  const dataDir = o.dataDir ?? tmp("sync-data-");
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("sync-home-"),
    sessions: {
      backends: { claude: fake("claude"), codex: fake("codex", o.revertTo ? { revertTo: o.revertTo } : {}) },
      listExternal: async () => [],
      externalMessages: async () => TRANSCRIPT,
      snapshot: async () => null,
      renameBackend: async () => {},
      deleteBackend: async () => {},
      worktreeBase: tmp("sync-wt-"),
      newId: () => `c-${++n}`,
      cutMs: o.hangs ? CUT_MS : 20_000,
    },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const ready = (i: number, backendSessionId: string) => {
    hooks[i]!.emit({ type: "ready", backendSessionId, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
    return settle();
  };
  const turn = async (sid: string, i: number, text: string, ref?: string) => {
    await client.call("session.prompt", { session_id: sid, text });
    hooks[i]!.emit({ type: "message", role: "assistant", content: [{ type: "text", text: `answer to ${text}` }] } as never);
    hooks[i]!.emit({ type: "turn.end", stop: "completed", durationMs: 1, ...(ref ? { ref } : {}) });
    await settle();
    await core.sessions.settle();
  };
  const chat = async (sid: string) => {
    await core.sessions.settle();
    return new ChatLog(dataDir).read(sid);
  };
  const users = async (sid: string) => (await chat(sid)).flatMap((r) => (r.type === "user" ? [r.text] : []));
  /** A chat with three turns, on handle 0. */
  const three = async (backend = "claude") => {
    const { session_id } = await client.call<{ session_id: string }>("session.create", { workspace: tmp("sync-ws-"), backend });
    await ready(0, `${backend}-1`);
    for (const [i, x] of ["one", "two", "three"].entries()) await turn(session_id, 0, x, `t${i + 1}`);
    return session_id;
  };
  return { client, core, dataDir, started, hooks, closed, sent, ready, turn, chat, users, three, settle, hold: (h: Hold | undefined) => void (hold = h) };
}

type Synced = { chats: Array<{ session_id: string; records: Array<{ type: string; text?: string }>; running: boolean; opened?: Record<string, unknown> }> };

/** Held until `open` is called. */
function gate() {
  let open!: () => void;
  const wait = new Promise<void>((r) => (open = r));
  return { wait, open };
}

describe("a CLI that hangs in a rewind or a fork (T-381)", () => {
  it("rewind: answers in time, the chat is cut, and the next message starts a new session with the turns that stay", async () => {
    const t = run({ hangs: true });
    const id = await t.three();
    const g = gate();
    t.hold(() => g.wait);
    const t0 = Date.now();
    const r = await t.client.call<{ ok: boolean; ai_lost?: string }>("session.rewind", { session_id: id, keep_user_turns: 1, text: "two" });
    expect(Date.now() - t0).toBeLessThan(CUT_MS * 8);
    expect(r).toMatchObject({ ok: true, ai_lost: expect.stringMatching(/claude did not answer within/) });
    expect(await t.users(id)).toEqual(["one"]);

    // The one that was given up comes after all: it is closed, and nothing it says reaches the chat.
    g.open();
    await t.settle();
    expect(t.closed).toContain(1);
    await t.ready(1, "claude-late");
    expect((await t.chat(id)).filter((x) => x.type === "link").at(-1)).toMatchObject({ session: "" });

    t.hold(undefined);
    await t.client.call("session.prompt", { session_id: id, text: "two again" });
    expect(t.started[2]!.resume).toBeUndefined();
    const last = t.sent.at(-1)!;
    expect(last.i).toBe(2);
    expect(last.text).toContain("one");
    expect(last.text).not.toContain("three");
    expect(await t.users(id)).toEqual(["one", "two again"]);
  });

  it("the next rewind does not look for the older turns in the new session, which never had them", async () => {
    const t = run({ hangs: true });
    const id = await t.three();
    t.hold(() => new Promise(() => {}));
    await t.client.call("session.rewind", { session_id: id, keep_user_turns: 2, text: "three" });
    t.hold(undefined);
    await t.client.call("session.prompt", { session_id: id, text: "other" });
    await t.ready(2, "claude-2");
    t.hooks[2]!.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await t.settle();
    await expect(t.client.call("session.rewind", { session_id: id, keep_user_turns: 2, text: "other" })).resolves.toEqual({ ok: true });
    expect(t.started[3]!.resume).toBeUndefined();
    expect(await t.users(id)).toEqual(["one", "two"]);
  });

  it("Codex that does not go back: the same; one that does keeps its session", async () => {
    let stuck = false;
    const t = run({ hangs: true, revertTo: () => (stuck ? new Promise(() => {}) : Promise.resolve()) });
    const id = await t.three("codex");
    await expect(t.client.call("session.rewind", { session_id: id, keep_user_turns: 2, text: "three" })).resolves.toEqual({ ok: true });
    expect((await t.chat(id)).filter((x) => x.type === "link").at(-1)).toMatchObject({ session: "codex-1" });
    expect(t.started).toHaveLength(1);
    stuck = true;
    await expect(t.client.call("session.rewind", { session_id: id, keep_user_turns: 1, text: "two" })).resolves.toMatchObject({ ai_lost: expect.any(String) });
    expect(await t.users(id)).toEqual(["one"]);
    expect(t.closed).toEqual([0]);
  });

  it("an AI that cannot start does not undo the cut either", async () => {
    const t = run();
    const id = await t.three();
    t.hold(() => Promise.reject(new Error("no such program")));
    await expect(t.client.call("session.rewind", { session_id: id, keep_user_turns: 1, text: "two" })).resolves.toMatchObject({ ai_lost: "no such program" });
    expect(await t.users(id)).toEqual(["one"]);
  });

  it("fork: the copy is there in time and its next message starts a new session with the turns copied", async () => {
    const t = run({ hangs: true });
    const id = await t.three();
    t.hold(() => new Promise(() => {}));
    const r = await t.client.call<{ session_id: string; ai_lost?: string }>("session.fork", { session_id: id, keep_user_turns: 2, text: "three" });
    expect(r).toEqual({ session_id: "c-2", ai_lost: expect.stringMatching(/did not answer/) });
    expect(await t.users("c-2")).toEqual(["one", "two"]);
    expect(await t.users(id)).toEqual(["one", "two", "three"]);
    t.hold(undefined);
    await t.client.call("session.prompt", { session_id: "c-2", text: "on" });
    expect(t.started[2]!.resume).toBeUndefined();
    expect(t.sent.at(-1)!.text).toContain("two");
  });

  it("a copy of the whole chat after that does not go on from the session that still has what was cut", async () => {
    const t = run({ hangs: true });
    const id = await t.three();
    t.hold(() => new Promise(() => {}));
    await t.client.call("session.rewind", { session_id: id, keep_user_turns: 1, text: "two" });
    t.hold(undefined);
    const r = await t.client.call<{ session_id: string }>("session.fork", { session_id: id });
    expect(t.started.at(-1)!.resume).toBeUndefined();
    await t.client.call("session.prompt", { session_id: r.session_id, text: "on" });
    expect(t.sent.at(-1)!.text).toContain("one");
    expect(t.sent.at(-1)!.text).not.toContain("three");
  });

  it.each(["claude", "codex"])("%s: a rewind in a copy whose AI started anew does not look for the copied turns in its session", async (cli) => {
    const reverted: string[] = [];
    const t = run({ hangs: true, revertTo: async (ref) => void reverted.push(ref) });
    const id = await t.three(cli);
    t.hold(() => new Promise(() => {}));
    await t.client.call("session.rewind", { session_id: id, keep_user_turns: 2, text: "three" }); // Codex goes back, Claude hangs
    const r = await t.client.call<{ session_id: string }>("session.fork", { session_id: id });
    t.hold(undefined);
    const copy = r.session_id;
    await t.client.call("session.prompt", { session_id: copy, text: "on" });
    const i = t.started.length - 1;
    await t.ready(i, `${cli}-copy`);
    t.hooks[i]!.emit({ type: "turn.end", stop: "completed", durationMs: 1, ref: "copy-1" });
    await t.settle();
    await t.core.sessions.settle();
    reverted.length = 0;
    await expect(t.client.call("session.rewind", { session_id: copy, keep_user_turns: 2, text: "on" })).resolves.toEqual({ ok: true });
    expect(reverted).toEqual([]);
    expect(await t.users(copy)).toEqual(["one", "two"]);
    await t.client.call("session.prompt", { session_id: copy, text: "again" });
    expect(t.sent.at(-1)!.text).toContain("two");
  });

  it("a copy of a chat whose AI started anew: a rewind there does not look for the older turns either", async () => {
    const t = run({ hangs: true });
    const id = await t.three();
    t.hold(() => new Promise(() => {}));
    await t.client.call("session.rewind", { session_id: id, keep_user_turns: 2, text: "three" });
    t.hold(undefined);
    const next = async (sid: string, text: string, session: string) => {
      await t.client.call("session.prompt", { session_id: sid, text });
      const i = t.sent.at(-1)!.i;
      await t.ready(i, session);
      t.hooks[i]!.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
      await t.settle();
      await t.core.sessions.settle();
    };
    await next(id, "on", "claude-2");
    const { session_id: copy } = await t.client.call<{ session_id: string }>("session.fork", { session_id: id });
    await next(copy, "more", "claude-3");
    await expect(t.client.call("session.rewind", { session_id: copy, keep_user_turns: 3, text: "more" })).resolves.toEqual({ ok: true });
    expect(await t.users(copy)).toEqual(["one", "two", "on"]);
    await t.client.call("session.prompt", { session_id: copy, text: "again" });
    expect(t.sent.at(-1)!.text).toContain("two");
  });

  it("Codex that started anew and went back once: going back to before its first turn starts anew again, with the older turns", async () => {
    const reverted: string[] = [];
    let stuck = true;
    const t = run({ hangs: true, revertTo: (ref) => (stuck ? new Promise(() => {}) : Promise.resolve(void reverted.push(ref))) });
    const id = await t.three("codex");
    await t.client.call("session.rewind", { session_id: id, keep_user_turns: 1, text: "two" });
    stuck = false;
    await t.client.call("session.prompt", { session_id: id, text: "a" });
    await t.ready(1, "codex-2");
    t.hooks[1]!.emit({ type: "turn.end", stop: "completed", durationMs: 1, ref: "a-1" });
    await t.settle();
    await t.turn(id, 1, "b", "b-1");
    await t.client.call("session.rewind", { session_id: id, keep_user_turns: 2, text: "b" });
    expect(reverted).toEqual(["b-1"]);
    await t.client.call("session.rewind", { session_id: id, keep_user_turns: 1, text: "a" });
    expect(reverted).toEqual(["b-1"]);
    await t.client.call("session.prompt", { session_id: id, text: "again" });
    expect(t.sent.at(-1)!.text).toContain("one");
  });

  it("two rewinds in a row, the first of all that the new session had: the second one finds its message", async () => {
    const t = run({ hangs: true });
    const id = await t.three();
    t.hold(() => new Promise(() => {}));
    await t.client.call("session.rewind", { session_id: id, keep_user_turns: 2, text: "three" });
    t.hold(undefined);
    await t.client.call("session.prompt", { session_id: id, text: "a" });
    await t.ready(2, "claude-2");
    t.hooks[2]!.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await t.settle();
    await t.client.call("session.rewind", { session_id: id, keep_user_turns: 2, text: "a" });
    await expect(t.client.call("session.rewind", { session_id: id, keep_user_turns: 1, text: "two" })).resolves.toEqual({ ok: true });
    expect(await t.users(id)).toEqual(["one"]);
    expect(t.started.at(-1)!.resume).toMatchObject({ backendSessionId: "claude-1", atMessageId: "a1" });
  });

  it("a copy that goes on from the session of its source keeps it over several rewinds", async () => {
    const t = run();
    const id = await t.three();
    const { session_id: copy } = await t.client.call<{ session_id: string }>("session.fork", { session_id: id, keep_user_turns: 2, text: "three" });
    await t.client.call("session.prompt", { session_id: copy, text: "three" });
    await t.ready(1, "claude-copy");
    t.hooks[1]!.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await t.settle();
    await t.client.call("session.rewind", { session_id: copy, keep_user_turns: 2, text: "three" });
    await t.client.call("session.prompt", { session_id: copy, text: "three" });
    await t.ready(2, "claude-copy");
    t.hooks[2]!.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await t.settle();
    await t.client.call("session.rewind", { session_id: copy, keep_user_turns: 1, text: "two" });
    expect(t.started.at(-1)!.resume).toMatchObject({ backendSessionId: "claude-copy", atMessageId: "a1" });
  });

  it("a copy with turns of another AI: that one starts anew there too, so it does not go back past what it had", async () => {
    const reverted: string[] = [];
    const t = run({ revertTo: async (ref) => void reverted.push(ref) });
    const { session_id: id } = await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("sync-ws-"), backend: "codex" });
    await t.ready(0, "codex-1");
    await t.turn(id, 0, "one", "t1");
    const next = async (sid: string, cli: string, text: string, session: string) => {
      await t.client.call("session.prompt", { session_id: sid, text, cli });
      const i = t.sent.at(-1)!.i;
      await t.ready(i, session);
      t.hooks[i]!.emit({ type: "turn.end", stop: "completed", durationMs: 1, ref: `${session}-t` });
      await t.settle();
      await t.core.sessions.settle();
    };
    await next(id, "claude", "two", "claude-1");
    const { session_id: copy } = await t.client.call<{ session_id: string }>("session.fork", { session_id: id, keep_user_turns: 1, text: "two" });
    await next(copy, "codex", "x", "codex-2");
    await t.client.call("session.rewind", { session_id: copy, keep_user_turns: 1, text: "x" });
    expect(reverted).toEqual([]);
    await t.client.call("session.prompt", { session_id: copy, text: "again" });
    expect(t.sent.at(-1)!.text).toContain("one");
  });

  it("it is told to end; and the next message fails in time when it still hangs, and can be sent again", async () => {
    const t = run({ hangs: true });
    const id = await t.three();
    t.hold(() => new Promise(() => {}));
    await t.client.call("session.rewind", { session_id: id, keep_user_turns: 1, text: "two" });
    expect(t.started[1]!.signal!.aborted).toBe(true);
    await expect(t.client.call("session.prompt", { session_id: id, text: "next" })).rejects.toThrow(/did not answer/);
    t.hold(undefined);
    await t.client.call("session.prompt", { session_id: id, text: "again" });
    expect(t.sent.at(-1)!.text).toContain("again");
    expect(t.started.at(-1)!.signal!.aborted).toBe(false);
  });

  it("a chat deleted during a rewind does not come back", async () => {
    const t = run({ hangs: true });
    const id = await t.three();
    t.hold(() => new Promise(() => {}));
    const cut = t.client.call("session.rewind", { session_id: id, keep_user_turns: 1, text: "two" });
    await t.settle();
    await expect(t.client.call("session.delete", { session_ids: [id] })).resolves.toMatchObject({ deleted: [id] });
    await cut.catch(() => undefined);
    expect(await t.chat(id)).toEqual([]);
  });

  it("fork: the copy is there too when its AI cannot start", async () => {
    const t = run();
    const id = await t.three();
    t.hold(() => Promise.reject(new Error("no such program")));
    const r = await t.client.call<{ session_id: string; ai_lost?: string }>("session.fork", { session_id: id, keep_user_turns: 2, text: "three" });
    expect(r.ai_lost).toBe("no such program");
    expect(await t.users(r.session_id)).toEqual(["one", "two"]);
    t.hold(undefined);
    await t.client.call("session.prompt", { session_id: r.session_id, text: "on" });
    expect(t.sent.at(-1)!.text).toContain("two");
  });

  it("the file has the cut and what says so in one step", async () => {
    const t = run();
    const id = await t.three();
    const g = gate();
    t.hold(() => g.wait);
    const cut = t.client.call("session.rewind", { session_id: id, keep_user_turns: 1, text: "two" });
    await expect.poll(async () => (await new ChatLog(t.dataDir).read(id)).filter((r) => r.type === "user").length).toBe(1);
    // 5ilence goes away here: the session still has what was cut, so the chat is no longer linked to it.
    const recs = await new ChatLog(t.dataDir).read(id);
    expect(recs.slice(-2)).toMatchObject([{ type: "link", session: "" }, { type: "rewind", to_turn: 2 }]);
    expect(recs.map((r) => r.seq)).toEqual([...recs.map((r) => r.seq)].sort((a, b) => a - b));
    g.open();
    await cut;
  });
});

describe("session.sync (T-381)", () => {
  it("answers after the rewind under way, with what is left; a message sent meanwhile goes after it", async () => {
    const t = run();
    const id = await t.three();
    const g = gate();
    t.hold(() => g.wait);
    const cut = t.client.call("session.rewind", { session_id: id, keep_user_turns: 1, text: "two" });
    await t.settle();
    let told = false;
    const asked = t.client.call<Synced>("session.sync", { since: 0, known: [id] }).then((r) => ((told = true), r));
    const sent = t.client.call("session.prompt", { session_id: id, text: "next" });
    await t.settle();
    expect(told).toBe(false);
    expect(t.sent).toHaveLength(3);
    g.open();
    await cut;
    await sent;
    const { chats } = await asked;
    expect(chats[0]!.records.filter((r) => r.type === "user").map((r) => r.text)[0]).toBe("one");
    expect(chats[0]!.records.some((r) => r.type === "rewind")).toBe(true);
    expect(await t.users(id)).toEqual(["one", "next"]);
  });

  it("the next core: a chat the page does not have comes with what lists it; not one without a message, nor one not written since", async () => {
    const t = run();
    const id = await t.three();
    await t.client.call("session.create", { workspace: tmp("sync-ws-") });
    await t.client.call("session.rename", { session_id: id, title: "My chat" });
    await t.core.sessions.settle();
    const next = run({ dataDir: t.dataDir });
    const { chats } = await next.client.call<Synced>("session.sync", { since: 0, known: [] });
    expect(chats).toHaveLength(1);
    expect(chats[0]).toMatchObject({ session_id: id, running: false, opened: { title: "My chat", cli: "claude", archived: false } });
    expect(chats[0]!.records.map((r) => r.type)).toEqual(["user", "assistant", "turn_end", "user", "assistant", "turn_end", "user", "assistant", "turn_end"]);
    expect(next.started).toHaveLength(0);
    expect((await next.client.call<Synced>("session.sync", { since: 0, known: [id] })).chats[0]!.opened).toBeUndefined();
    expect((await next.client.call<Synced>("session.sync", { since: Date.now() + 60_000, known: [] })).chats).toEqual([]);
    expect((await next.client.call<Synced>("session.sync", { session_id: id })).chats).toHaveLength(1);
  });
});
