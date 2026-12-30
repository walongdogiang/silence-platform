// The children of `delegate`, told to clients and stopped one by one (T-372.7), through fake backends (no model call).
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, Decision, StartOptions, ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { STOPPED_BY_USER } from "../delegate/delegate.js";
import { ChatLog } from "../store/chatLog.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import { CHARS_MAX, ChildLog, EVENTS_MAX, PIECE_MAX } from "./childLog.js";
import type { ClientEvent } from "./manager.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

interface Ai {
  opts: StartOptions;
  hooks: BackendHooks;
  sent: string[];
  interrupted: number;
  closed: boolean;
}

/** An AI of which every session waits to be told what to do. `gate`: a child's start waits for it. `deaf`: it does not end its turn when interrupted. */
function ai(id: string, o: { gate?: Promise<void>; deaf?: boolean } = {}) {
  const all: Ai[] = [];
  const backend: Backend = {
    info: fakeInfo(id),
    start: async (opts, hooks) => {
      const a: Ai = { opts, hooks, sent: [], interrupted: 0, closed: false };
      all.push(a);
      if (!opts.coreTools) await o.gate;
      return {
        send: async (m) => void a.sent.push(m.text),
        interrupt: async () => {
          a.interrupted += 1;
          if (!o.deaf) hooks.emit({ type: "turn.end", stop: "interrupted", durationMs: 1 });
        },
        close: async () => void (a.closed = true),
      };
    },
  };
  return { backend, all, children: () => all.filter((a) => !a.opts.coreTools) };
}

type Of<T extends ClientEvent["type"]> = Extract<ClientEvent, { type: T }>;
const until = async <T>(get: () => T | undefined | false): Promise<T> => {
  for (let i = 0; i < 400; i++) {
    const v = get();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("did not happen");
};
const until2 = async <T>(get: () => Promise<T | undefined>): Promise<T> => {
  for (let i = 0; i < 200; i++) {
    const v = await get();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("did not happen");
};
const finish = (a: Ai, text: string) => {
  a.hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text }], messageId: "m" });
  a.hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
};
/** Reading it needs the user in Manual. */
const secret = path.join(os.homedir(), ".ssh", "config");
const read = (id: string): ToolCall => ({ callId: id, kind: "read", name: "read", args: { path: secret }, raw: { tool: "Read", input: { file_path: secret } }, cwd: "" });

async function chat(codex = ai("codex"), permission = "manual") {
  const claude = ai("claude");
  const dataDir = tmp("side-data-");
  const { server, sessions } = createCoreWithSessions({ host: "test", dataDir, home: tmp("side-home-"), sessions: { backends: { claude: claude.backend, codex: codex.backend }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("side-claude-") } });
  const client = (o: Parameters<typeof server.attach>[1] = {}) => {
    const [a, b] = memoryPair();
    server.attach(a, o);
    const c = new RpcClient(b);
    const events: Array<{ event: ClientEvent; seq: number }> = [];
    c.onNotification((method, p) => void (method === "session.event" && events.push(p as (typeof events)[number])));
    return { call: c.call.bind(c) as RpcClient["call"], events, of: <T extends ClientEvent["type"]>(type: T) => events.flatMap((e) => (e.event.type === type ? [e.event as Of<T>] : [])) };
  };
  const studio = client();
  const { session_id: sid } = await studio.call<{ session_id: string }>("session.create", { workspace: tmp("side-ws-"), permission, worktree: "off" });
  const parent = claude.all[0]!;
  const tool = parent.opts.coreTools!.find((t) => t.name === "delegate")!;
  const now = () => studio.of("children").at(-1);
  return { dataDir, sessions, client, studio, sid, parent, claude, codex, tool, now, delegate: (goal: string) => tool.run({ goal, cli: "codex" }), stop: (id: string) => studio.call("session.stop_child", { session_id: sid, id }) };
}

describe("children of a chat, told to Studio", () => {
  it("are listed while they run, with what they do; a page that asks late gets all of it, and what comes later once", async () => {
    const t = await chat();
    const run = t.delegate("Review the login fix");
    const child = await until(() => t.codex.children().find((c) => c.sent.length));
    const [at] = t.now()!.children;
    expect(t.now()!.children).toEqual([{ id: at!.id, cli: "codex", goal: "Review the login fix", since: expect.any(Number) }]);
    child.hooks.emit({ type: "text.delta", text: "Rea" });
    child.hooks.emit({ type: "text.delta", text: "ding" });
    child.hooks.emit({ type: "tool.start", callId: "c1", name: "read", args: { path: "a.ts" } });
    const late = await t.studio.call<{ child: unknown; events: unknown[]; seq: number }>("session.child", { session_id: t.sid, id: at!.id });
    expect(late.child).toEqual(at);
    expect(late.events).toEqual([{ type: "token", text: "Reading" }, { type: "tool_start", call_id: "c1", name: "read", input: { path: "a.ts" } }]);
    child.hooks.emit({ type: "tool.end", callId: "c1", ok: true, output: "1", untrusted: false });
    await until(() => t.studio.of("child_event").length === 4);
    expect(t.studio.events.filter((e) => e.event.type === "child_event" && e.seq > late.seq).map((e) => (e.event as Of<"child_event">).event)).toEqual([{ type: "tool_end", call_id: "c1", name: "read", ok: true, output: "1" }]);
    // The chat itself shows none of it.
    expect([...t.studio.of("token"), ...t.studio.of("tool_start")]).toEqual([]);
    // A page that was loaded again.
    expect(await t.studio.call("session.pending")).toMatchObject({ children: [{ session_id: t.sid, children: [at] }] });

    finish(child, "No bugs.");
    expect((await run).text).toContain("No bugs.");
    expect(t.now()).toEqual({ type: "children", children: [], ended: { id: at!.id, how: "finished" } });
    expect(await t.studio.call("session.child", { session_id: t.sid, id: at!.id })).toMatchObject({ child: null, events: [] });
    expect(await t.studio.call("session.pending")).toMatchObject({ children: [] });
    expect(await t.stop(at!.id)).toEqual({ ok: false });
  });

  it("one that fails says why", async () => {
    const t = await chat();
    const run = t.delegate("r");
    const child = await until(() => t.codex.children().find((c) => c.sent.length));
    child.hooks.emit({ type: "error", code: "network", message: "no network", retryable: true });
    child.hooks.emit({ type: "turn.end", stop: "error", durationMs: 1 });
    expect((await run).isError).toBe(true);
    expect(t.now()!.ended).toMatchObject({ how: "failed", why: "no network" });
  });

  it("the phone hears nothing of them and may not ask", async () => {
    const t = await chat();
    const phone = t.client({ origin: "remote", allow: REMOTE_ALLOW });
    await phone.call("session.history", { session_id: t.sid }); // it follows the chat from here on
    const run = t.delegate("r");
    const child = await until(() => t.codex.children().find((c) => c.sent.length));
    child.hooks.emit({ type: "text.delta", text: "secret words\n" });
    for (const method of ["session.child", "session.stop_child"]) await expect(phone.call(method, { session_id: t.sid, id: t.now()!.children[0]!.id })).rejects.toThrow();
    finish(child, "ok");
    await run;
    t.parent.hooks.emit({ type: "tool.start", callId: "p1", name: "read", args: { path: "a.ts" } });
    await until(() => phone.of("tool_start").length === 1);
    expect(JSON.stringify(phone.events)).not.toMatch(/child|secret words/);
  });

  it("what is kept has a limit, however much a child reads", () => {
    const log = new ChildLog();
    expect(log.add({ type: "tool.end", callId: "x", ok: true, output: "o".repeat(50_000), untrusted: false })).toMatchObject({ name: "tool", output: expect.stringMatching(/^o+…$/) });
    expect(JSON.stringify(log.add({ type: "tool.start", callId: "y", name: "grep", args: { deep: { list: ["p".repeat(50_000)] } } })).length).toBeLessThan(PIECE_MAX + 200);
    const many = (x: unknown): unknown => Array.from({ length: 50 }, () => x);
    expect(JSON.stringify(log.add({ type: "tool.start", callId: "z", name: "grep", args: { a: many(many("p".repeat(4_000))), b: "kept out" } })).length).toBeLessThan(20_000);
    for (let i = 0; i < 300; i++) log.add({ type: "text.delta", text: "t".repeat(3_000) });
    expect(log.cut).toBe(true);
    expect(JSON.stringify(log.all()).length).toBeLessThan(CHARS_MAX + 50_000);
    for (let i = 0; i < 2 * EVENTS_MAX; i++) log.add({ type: "tool.start", callId: `${i}`, name: "read", args: {} });
    expect(log.all()).toHaveLength(EVENTS_MAX);
  });
});

describe("Stop of one child", () => {
  it("while it runs: the chat's AI is told at once and goes on, the other child is not touched, the CLI is closed", async () => {
    const t = await chat(ai("codex", { deaf: true }));
    const [one, two] = [t.delegate("one"), t.delegate("two")];
    await until(() => t.codex.children().filter((c) => c.sent.length).length === 2);
    const [a, b] = t.now()!.children;
    const [first, second] = [t.codex.children().find((c) => c.opts.sessionId.endsWith(a!.id))!, t.codex.children().find((c) => c.opts.sessionId.endsWith(b!.id))!];
    const at = Date.now();
    expect(await t.stop(a!.id)).toEqual({ ok: true });
    expect(await t.stop(a!.id)).toMatchObject({ ok: expect.any(Boolean) }); // a second click
    const r = await one;
    expect(Date.now() - at).toBeLessThan(2_000); // not only once the CLI is gone
    // An error, so that it does not taint the chat as an answer does.
    expect(r).toEqual({ text: STOPPED_BY_USER, isError: true });
    expect(t.now()).toMatchObject({ children: [{ id: b!.id }], ended: { id: a!.id, how: "stopped" } });
    expect([first.interrupted, second.interrupted, t.parent.interrupted]).toEqual([1, 0, 0]);
    // What it still says is of no interest, and what it still asks for is refused.
    first.hooks.emit({ type: "text.delta", text: "late" });
    expect(await first.hooks.decide(read("x"))).toMatchObject({ action: "deny", interrupt: true });
    await until(() => first.closed);
    expect(t.studio.of("child_event")).toEqual([]);
    expect([second.closed, t.sessions.cliBusy("codex")]).toEqual([false, 1]);
    finish(second, "fine");
    expect((await two).isError).toBeUndefined();
    await until(() => t.sessions.cliBusy("codex") === 0);
    const ends = (await new ChatLog(t.dataDir).read(t.sid)).filter((x) => x.type === "dispatch_end");
    expect(ends).toMatchObject([{ id: a!.id, ok: false, stopped: true }, { id: b!.id, ok: true }]);
  }, 15_000);

  it("while its card waits: that card goes, those of the chat and of the other child stay", async () => {
    const t = await chat();
    const [one, two] = [t.delegate("one"), t.delegate("two")];
    await until(() => t.codex.children().filter((c) => c.sent.length).length === 2);
    const [a, b] = t.now()!.children;
    const [first, second] = [a, b].map((x) => t.codex.children().find((c) => c.opts.sessionId.endsWith(x!.id))!);
    const got = first!.hooks.decide(read("c1"));
    const other = second!.hooks.decide(read("c2"));
    const own = t.parent.hooks.decide(read("p1"));
    await until(() => t.studio.of("permission").length === 3);
    const card = (child?: string) => t.studio.of("permission").find((c) => c.child === child)!.request_id;
    expect(t.now()!.children).toMatchObject([{ id: a!.id, waiting: true }, { id: b!.id, waiting: true }]);
    await t.stop(a!.id);
    expect(await got).toMatchObject({ action: "deny", interrupt: true });
    expect((await one).isError).toBe(true);
    expect(t.studio.of("permission_expired").map((e) => e.request_id)).toEqual([card(a!.id)]);
    for (const id of [card(b!.id), card()]) expect(await t.studio.call("session.permission", { session_id: t.sid, request_id: id, decision: "allow_once" })).toEqual({ ok: true });
    expect([await other, await own]).toEqual([{ action: "allow" }, { action: "allow" }]);
    expect(t.now()!.children).toEqual([{ ...b, waiting: undefined }].map(({ waiting: _, ...x }) => x));
    finish(second!, "fine");
    await two;
  });

  it("right after Allow: the call is not allowed any more", async () => {
    const t = await chat();
    const run = t.delegate("r");
    const child = await until(() => t.codex.children().find((c) => c.sent.length));
    const got: Promise<Decision> = child.hooks.decide(read("c1"));
    const card = await until(() => t.studio.of("permission")[0]);
    const [id] = t.now()!.children.map((c) => c.id);
    await Promise.all([t.studio.call("session.permission", { session_id: t.sid, request_id: card.request_id, decision: "allow_once" }), t.stop(id!)]);
    expect(await got).toMatchObject({ action: "deny" });
    await run;
  });

  it("before its CLI is started (the diff is being read): the chat's AI hears the same at once, and nothing is started", async () => {
    const t = await chat();
    const run = t.delegate("r");
    const [at] = await until(() => (t.now()?.children.length ? t.now()!.children : undefined));
    expect(t.codex.children()).toEqual([]);
    await t.stop(at!.id);
    expect(await run).toEqual({ text: STOPPED_BY_USER, isError: true });
    await new Promise((r) => setTimeout(r, 300)); // git is through by now
    expect([t.codex.children(), t.sessions.cliBusy("codex")]).toEqual([[], 0]);
  });

  it("a CLI that comes up long after it was given up is closed all the same", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      let open!: () => void;
      const t = await chat(ai("codex", { gate: new Promise<void>((r) => (open = r)) }));
      const run = t.delegate("r");
      const child = await until(() => t.codex.children()[0]);
      await t.stop(t.now()!.children[0]!.id);
      await run;
      await vi.advanceTimersByTimeAsync(40_000);
      expect([t.sessions.cliBusy("codex"), child.closed]).toEqual([0, false]); // it holds up nobody any more
      open();
      await until(() => child.closed);
      expect(child.sent).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("while its CLI starts: it never gets the task, and is closed once it is there", async () => {
    let open!: () => void;
    const t = await chat(ai("codex", { gate: new Promise<void>((r) => (open = r)) }));
    const run = t.delegate("r");
    const child = await until(() => t.codex.children()[0]);
    await t.stop(t.now()!.children[0]!.id);
    expect(await run).toEqual({ text: STOPPED_BY_USER, isError: true });
    expect(t.sessions.cliBusy("codex")).toBe(1); // still there: no other account under it
    open();
    await until(() => child.closed);
    expect(child.sent).toEqual([]);
    await until(() => t.sessions.cliBusy("codex") === 0);
  });
});

describe("the end of the chat's own turn, or of the chat", () => {
  it("Stop of the chat holds for a child that is still starting, also when the user writes again at once", async () => {
    let open!: () => void;
    const t = await chat(ai("codex", { gate: new Promise<void>((r) => (open = r)) }));
    await t.studio.call("session.prompt", { session_id: t.sid, text: "go" });
    await until(() => t.parent.sent.length);
    const run = t.delegate("r");
    const child = await until(() => t.codex.children()[0]);
    await t.studio.call("session.abort", { session_id: t.sid });
    await until(() => t.studio.of("done").length);
    await t.studio.call("session.prompt", { session_id: t.sid, text: "again" });
    open();
    expect((await run).isError).toBe(true);
    await until(() => child.closed);
    expect(child.sent).toEqual([]);
    expect(t.now()).toMatchObject({ children: [], ended: { how: "stopped" } });
  });

  it("the chat's AI breaks down: its children end with it", async () => {
    const t = await chat();
    await t.studio.call("session.prompt", { session_id: t.sid, text: "go" });
    await until(() => t.parent.sent.length);
    void t.delegate("r");
    const child = await until(() => t.codex.children().find((c) => c.sent.length));
    t.parent.hooks.emit({ type: "turn.end", stop: "error", durationMs: 1 });
    await until(() => child.closed && !t.now()!.children.length);
    // Nobody stopped it: the next AI must not read that the user did.
    expect(t.now()!.ended).toMatchObject({ how: "failed", why: expect.stringContaining("broke off") });
    expect((await until2(async () => (await new ChatLog(t.dataDir).read(t.sid)).find((x) => x.type === "dispatch_end")))).not.toHaveProperty("stopped");
  });

  it("closing the chat ends a summary with an error: its caller waits for it", async () => {
    const t = await chat();
    await t.studio.call("session.prompt", { session_id: t.sid, text: "go" });
    finish(t.parent, "done");
    await until(() => t.studio.of("done").length);
    const sum = t.studio.call("session.summarize", { session_id: t.sid, range: "from", keep_user_turns: 0 }).then(() => "ok", (e: Error) => e.message);
    await until(() => t.claude.children().find((c) => c.sent.length));
    await t.studio.call("session.close", { session_id: t.sid });
    expect(await sum).toContain("the chat was closed");
  });

  it("a closed chat has no children left, its CLI is free again, and nothing more is written", async () => {
    const t = await chat();
    void t.delegate("r");
    const child = await until(() => t.codex.children().find((c) => c.sent.length));
    await t.studio.call("session.close", { session_id: t.sid });
    expect(t.now()).toEqual({ type: "children", children: [] });
    await until(() => child.closed && t.sessions.cliBusy("codex") === 0);
    child.hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await new Promise((r) => setTimeout(r, 50));
    expect((await new ChatLog(t.dataDir).read(t.sid)).map((x) => x.type)).not.toContain("dispatch_end");
  });
});
