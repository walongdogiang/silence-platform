// Messages of the phone while a turn runs (T-327.6): each goes out once, in order, and none is lost without a word.
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, UserMessage } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { STOP_ALL_MS, stopAll } from "../stopAll.js";
import type { ShownWaiting } from "./waiting.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const failed = (p: Promise<unknown>) => p.then(() => "ok", (e: { data?: { code?: string } } & Error) => e.data?.code ?? e.message);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PNG = "data:image/png;base64,QUJD";
type Event = { type: string; [k: string]: unknown };
type Ctl = { hooks: BackendHooks; interrupted: number };

function run(o: { dataDir?: string; max?: number; send?: (text: string) => Promise<void>; noImages?: boolean; deaf?: boolean; ws?: string } = {}) {
  const dataDir = o.dataDir ?? tmp("wait-data-");
  const sent: string[] = [];
  const pictures: number[] = [];
  const ctl = new Map<string, Ctl>();
  const backend: Backend = {
    info: fakeInfo("claude"),
    start: async (opts, hooks) => {
      const c: Ctl = { hooks, interrupted: 0 };
      ctl.set(path.basename(opts.cwd), c);
      return {
        send: async (m: UserMessage) => {
          await o.send?.(m.text);
          sent.push(m.text);
          pictures.push(m.images?.length ?? 0);
        },
        interrupt: async () => {
          c.interrupted++;
          if (!o.deaf) hooks.emit({ type: "turn.end", stop: "interrupted", durationMs: 1 });
        },
        close: async () => {},
        ...(o.noImages ? { refusesImages: async () => "this AI takes no images" } : {}),
      };
    },
  };
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("wait-home-"),
    sessions: { backends: { claude: backend }, listExternal: async () => [], deleteBackend: async () => {}, snapshot: async () => null, claudeDir: tmp("wait-claude-"), maxConcurrent: o.max ?? 4 },
  });
  const connect = (remote: boolean) => {
    const [a, b] = memoryPair();
    core.server.attach(a, remote ? { origin: "remote", allow: REMOTE_ALLOW, onClose: (ctx) => core.sessions.detach(ctx) } : {});
    const client = new RpcClient(b);
    const events: Array<{ session_id: string; event: Event }> = [];
    client.onNotification((method, p) => void (method === "session.event" && events.push(p as never)));
    return { call: <T = Record<string, unknown>>(m: string, p?: unknown) => client.call<T>(m, p), events };
  };
  const studio = connect(false);
  const phone = connect(true);
  const ws = new Map<string, string>();
  const create = async (p: Record<string, unknown> = {}) => {
    const workspace = o.ws ?? tmp("wait-ws-");
    const { session_id } = await studio.call<{ session_id: string }>("session.create", { workspace, ...p });
    await phone.call("session.create", { reopen_session_id: session_id });
    ws.set(session_id, path.basename(workspace));
    return session_id;
  };
  let n = 100;
  const say = (session_id: string, text: string, more: Record<string, unknown> = {}) => phone.call<{ ok: true; turn: number; waiting?: true }>("session.prompt", { session_id, text, request_id: uuid(n++), ...more });
  const chats = () => (core.sessions as unknown as { sessions: Map<string, { running?: boolean; starting?: boolean; draining?: boolean }> }).sessions;
  const turnsOver = (id: string) => studio.events.filter((e) => e.session_id === id && e.event.type === "done").length;
  /** Ends the turn, and waits until the core says so. What goes out next may still be on its way. */
  const endOnly = async (id: string, stop = "completed") => {
    const [ran, before] = [chats().get(id)?.running, turnsOver(id)];
    ctl.get(ws.get(id)!)!.hooks.emit({ type: "turn.end", stop, durationMs: 1 } as never);
    if (ran) await vi.waitFor(() => expect(turnsOver(id)).toBeGreaterThan(before), { timeout: 10_000, interval: 5 });
  };
  /** Also waits until no message is on its way to an AI, however slow the machine is; the pause is for what must not happen. */
  const end = async (id: string, stop?: string) => {
    await endOnly(id, stop);
    await wait(80);
    await vi.waitFor(() => expect([...chats().values()].some((s) => s.starting || s.draining)).toBe(false), { timeout: 10_000, interval: 5 });
  };
  const line = async (session_id: string) => (await phone.call<{ waiting: ShownWaiting[] }>("session.history", { session_id })).waiting;
  const lines = async (id: string) => (await line(id)).map((m) => `${m.text}${m.held ? ` (${[m.held.why, m.held.code].filter(Boolean).join(" ")})` : ""}`);
  const files = (id: string) => (existsSync(path.join(dataDir, "waiting", id)) ? readdirSync(path.join(dataDir, "waiting", id)).length : 0);
  const release = async (session_id: string, text: string) => phone.call<{ ok: boolean }>("session.waiting_send", { session_id, id: (await line(session_id)).find((m) => m.text === text)!.id });
  const remove = async (session_id: string, text: string, by = phone) => by.call<{ ok: boolean }>("session.waiting_remove", { session_id, id: (await line(session_id)).find((m) => m.text === text)!.id });
  return { core, dataDir, studio, phone, sent, pictures, ctl: (id: string) => ctl.get(ws.get(id)!)!, create, say, end, endOnly, line, lines, files, release, remove, connect };
}

describe("messages while a turn runs", () => {
  it("wait, are shown to both, and go out one per turn in the order they came", async () => {
    const t = run();
    const id = await t.create();
    await t.studio.call("session.prompt", { session_id: id, text: "one" });
    expect(await t.say(id, "two", { images: [PNG, PNG] })).toMatchObject({ ok: true, waiting: true });
    await t.say(id, "three");
    expect(t.sent).toEqual(["one"]);
    expect(await t.line(id)).toMatchObject([{ text: "two", images: 2 }, { text: "three" }]);
    for (const c of [t.studio, t.phone]) expect(c.events.filter((e) => e.event.type === "waiting").at(-1)!.event.messages).toHaveLength(2);
    expect(t.files(id)).toBe(2);
    await t.end(id);
    expect(t.sent).toEqual(["one", "two\n\nAttached to this message, in this order: [Image #1], [Image #2]"]);
    expect(t.pictures).toEqual([0, 2]);
    expect(await t.lines(id)).toEqual(["three"]);
    expect(t.studio.events.filter((e) => e.event.type === "user_prompt").map((e) => e.event.text)).toEqual(["two"]);
    await t.end(id);
    await t.end(id);
    expect(t.sent.map((x) => x.split("\n")[0])).toEqual(["one", "two", "three"]);
    await t.core.sessions.settle();
    expect([await t.lines(id), t.files(id)]).toEqual([[], 0]);
  });

  it("one can be taken away, also in Studio; one that went out cannot", async () => {
    const t = run();
    const id = await t.create();
    await t.say(id, "one");
    await t.say(id, "two");
    await t.say(id, "three");
    const [two] = await t.line(id);
    expect(await t.remove(id, "two", t.studio)).toEqual({ ok: true });
    expect(await t.phone.call("session.waiting_remove", { session_id: id, id: two!.id })).toEqual({ ok: false });
    await t.end(id);
    expect(t.sent).toEqual(["one", "three"]);
  });

  it("the same request is one message: at once, while it waits, after it went out", async () => {
    const t = run();
    const id = await t.create();
    await t.say(id, "one");
    const again = () => t.say(id, "two", { request_id: uuid(7) });
    expect(await Promise.all([again(), again()])).toMatchObject([{ waiting: true }, { waiting: true }]);
    await again();
    expect(await t.lines(id)).toEqual(["two"]);
    await t.end(id);
    await again();
    await t.end(id);
    await again();
    expect(t.sent).toEqual(["one", "two"]);
  });

  it("at most 10 wait, and what is no picture is refused at once", async () => {
    const t = run();
    const id = await t.create();
    await t.say(id, "one");
    for (let i = 0; i < 10; i++) await t.say(id, `m${i}`);
    expect(await failed(t.say(id, "too many"))).toBe("waiting_full");
    expect(await failed(t.say(id, "x", { images: ["nope"] }))).toContain("base64");
    expect(await failed(t.say(id, "  "))).toContain("text is required");
  });

  it("a card that waits is not answered by it", async () => {
    const t = run();
    const id = await t.create({ permission: "manual" });
    await t.say(id, "one");
    const answer = t.ctl(id).hooks.decide({ callId: "c", kind: "shell", name: "shell", args: { command: "npm install x" }, raw: { tool: "Bash", input: { command: "npm install x" } }, cwd: "" });
    await vi.waitFor(() => expect(t.phone.events.some((e) => e.event.type === "permission")).toBe(true));
    await t.say(id, "two");
    await wait();
    expect((await t.phone.call<{ permissions: unknown[] }>("session.history", { session_id: id })).permissions).toHaveLength(1);
    expect([t.sent, await t.lines(id)]).toEqual([["one"], ["two"]]);
    const { request_id } = t.studio.events.find((e) => e.event.type === "permission")!.event;
    await t.studio.call("session.permission", { session_id: id, request_id, decision: "deny" });
    await answer;
    await t.end(id);
    expect(t.sent).toEqual(["one", "two"]);
  });
});

describe("what holds them", () => {
  it("a chat with a message in line for a slot is not archived as stopped (T-351.5)", async () => {
    const t = run({ max: 1 });
    const [a, b] = [await t.create(), await t.create()];
    await t.studio.call("session.prompt", { session_id: b, text: "holds the only slot" });
    expect(await t.say(a, "when there is room")).toMatchObject({ waiting: true });
    const archive = () => t.studio.call("session.archive", { session_id: a, archived: true, if_stopped: true });
    expect(await archive()).toMatchObject({ busy: true });
    // Stop holds it: it does not go out any more.
    expect(await t.studio.call("session.halt", { session_id: a })).toEqual({ ok: true });
    expect(await archive()).not.toHaveProperty("busy");
  });

  it.each(["error", "quota", "max_turns"])("a turn that ends with %s: they stay until the user sends or removes them", async (stop) => {
    const t = run();
    const id = await t.create();
    await t.say(id, "one");
    await t.say(id, "two");
    await t.say(id, "three");
    await t.end(id, stop);
    expect(t.sent).toEqual(["one"]);
    expect(await t.lines(id)).toEqual(["two (failed)", "three (failed)"]);
    const { chats } = await t.phone.call<{ chats: unknown[] }>("session.states");
    expect(chats).toEqual([expect.objectContaining({ session_id: id, state: "idle", unsent: 2 })]);
    expect(await t.release(id, "two")).toEqual({ ok: true });
    await t.end(id);
    expect(t.sent).toEqual(["one", "two"]);
    await t.remove(id, "three");
    expect(await t.lines(id)).toEqual([]);
  });

  it("Stop: those sent before it stay, one sent after it goes out when the turn is over", async () => {
    const t = run({ deaf: true });
    const id = await t.create();
    await t.say(id, "one");
    await t.say(id, "before");
    await t.phone.call("session.abort", { session_id: id });
    await t.say(id, "after");
    expect(t.sent).toEqual(["one"]);
    await t.end(id, "interrupted");
    expect(t.sent).toEqual(["one", "after"]);
    expect(await t.lines(id)).toEqual(["before (stopped)"]);
    await t.release(id, "before"); // a turn runs: it waits for that one
    expect(await t.lines(id)).toEqual(["before"]);
    await t.end(id);
    expect(t.sent).toEqual(["one", "after", "before"]);
  });

  it("Stop while one is on its way out of the line: it does not go out", async () => {
    const t = run();
    const id = await t.create();
    await t.say(id, "one");
    await t.say(id, "two");
    let go!: (v: boolean) => void;
    (t.core.sessions as unknown as { o: { phoneMayWrite: () => Promise<boolean> } }).o.phoneMayWrite = () => new Promise((r) => (go = r));
    await t.endOnly(id);
    await vi.waitFor(() => expect(go).toBeDefined());
    await t.phone.call("session.abort", { session_id: id });
    go(true);
    await wait();
    expect([t.sent, await t.lines(id)]).toEqual([["one"], ["two (stopped)"]]);
  });

  it("a plan waits: the message was not written as its answer", async () => {
    const t = run();
    const id = await t.create({ mode: "plan" });
    await t.say(id, "one");
    await t.say(id, "two");
    t.ctl(id).hooks.emit({ type: "message", role: "assistant", content: "1. do it" } as never);
    await t.end(id);
    expect([t.sent, await t.lines(id)]).toEqual([["one"], ["two (plan)"]]);
  });

  it("the phone lost the right to write: the switch, Bypass, or the phone itself", async () => {
    const t = run();
    const id = await t.create();
    await t.say(id, "one");
    await t.say(id, "two");
    await t.studio.call("phone.set", { chats: false });
    await t.end(id);
    expect([t.sent, await t.lines(id)]).toEqual([["one"], ["two (off)"]]);
    expect(await failed(t.release(id, "two"))).toBe("chats_off");
    await t.studio.call("phone.set", { chats: true });
    await t.studio.call("session.set_permission", { session_id: id, permission: "bypass" });
    expect(await failed(t.release(id, "two"))).toBe("chat_bypass");
    expect(await t.lines(id)).toEqual(["two (failed chat_bypass)"]);
    expect(await failed(t.say(id, "three"))).toBe("chat_bypass");
    await t.studio.call("session.set_permission", { session_id: id, permission: "auto" });
    await t.release(id, "two");
    await t.say(id, "four");
    await t.core.sessions.phoneIsOut();
    await t.end(id);
    expect([t.sent, await t.lines(id)]).toEqual([["one", "two"], ["four (off)"]]);
  });

  it("the AI cannot take it: said why, in its place, and the next ones do not follow", async () => {
    const t = run({ noImages: true });
    const id = await t.create();
    expect(await failed(t.say(id, "look", { images: [PNG] }))).toBe("no_images"); // it never waited: the phone keeps it
    expect(await t.lines(id)).toEqual([]);
    await t.say(id, "one");
    await t.say(id, "two", { images: [PNG] });
    await t.say(id, "three");
    await t.end(id);
    expect([t.sent, await t.lines(id)]).toEqual([["one"], ["two (failed no_images)", "three (failed)"]]);
  });

  it("the AI is gone when it should get it: it is still there", async () => {
    let broken = false;
    const t = run({ send: async () => { if (broken) throw new Error("dead"); } });
    const id = await t.create();
    await t.say(id, "one");
    await t.say(id, "two");
    broken = true;
    await t.end(id);
    expect(await t.lines(id)).toEqual(["two (failed)"]);
    broken = false;
    await t.release(id, "two");
    expect(t.sent).toEqual(["one", "two"]);
  });
});

describe("Studio and the slots", () => {
  it("Studio's message sent at the end of the turn goes first; the phone's follows it", async () => {
    const t = run();
    const id = await t.create();
    await t.say(id, "one");
    await t.say(id, "two");
    let go!: (v: boolean) => void;
    const o = (t.core.sessions as unknown as { o: { phoneMayWrite: () => Promise<boolean> } }).o;
    o.phoneMayWrite = () => new Promise((r) => (go = r));
    await t.endOnly(id);
    await vi.waitFor(() => expect(go).toBeDefined());
    await t.studio.call("session.prompt", { session_id: id, text: "from Studio" });
    o.phoneMayWrite = async () => true;
    go(true);
    await wait();
    expect([t.sent, await t.lines(id)]).toEqual([["one", "from Studio"], ["two"]]);
    await t.end(id);
    await vi.waitFor(() => expect(t.sent).toEqual(["one", "from Studio", "two"]));
  });

  it("Studio's turn that never starts does not leave the phone's message behind", async () => {
    const t = run();
    const id = await t.create();
    const bad = failed(t.studio.call("session.prompt", { session_id: id, text: "x", images: ["nope"] }));
    const mine = t.say(id, "mine");
    expect(await bad).toContain("base64");
    await mine;
    await wait();
    expect(t.sent).toEqual(["mine"]);
  });

  it("without a free slot it waits, across chats the oldest first; with one slot as well", async () => {
    const t = run({ max: 1 });
    const [a, b, c] = [await t.create(), await t.create(), await t.create()];
    await t.say(a, "a1");
    expect(await t.say(c, "c1")).toMatchObject({ waiting: true });
    await t.say(b, "b1");
    await t.say(a, "a2");
    expect((await t.phone.call<{ chats: Array<{ session_id: string; state: string }> }>("session.states")).chats.find((x) => x.session_id === c)!.state).toBe("queued");
    // Each turn ends once its message is out: on a busy machine that takes longer than `end` waits.
    const order = ["a1", "c1", "b1", "a2"];
    for (const [i, id] of [a, c, b, a].entries()) {
      await vi.waitFor(() => expect(t.sent).toEqual(order.slice(0, i + 1)), 10_000);
      await t.end(id);
    }
    expect(t.sent).toEqual(order);
  });

  it("a closed chat makes room", async () => {
    const t = run({ max: 1 });
    const [a, b] = [await t.create(), await t.create()];
    await t.say(a, "a1");
    await t.say(b, "b1");
    await t.studio.call("session.close", { session_id: a });
    await vi.waitFor(() => expect(t.sent).toEqual(["a1", "b1"]), { timeout: 10_000 });
  });
});

describe("a chat that is closed, and a new run of the core", () => {
  it("what waited is kept and never goes out by itself; the user sends it and the chat opens again", async () => {
    const ws = tmp("wait-ws-");
    const a = run({ ws });
    const id = await a.create();
    await a.say(id, "one");
    await a.end(id);
    await a.say(id, "two");
    await a.say(id, "three", { images: [PNG] });
    await a.say(id, "four");
    await a.core.sessions.shutdown();

    const b = run({ dataDir: a.dataDir, ws });
    const { waiting } = await b.studio.call<{ waiting: Array<{ session_id: string; messages: ShownWaiting[] }> }>("session.pending");
    expect(waiting).toMatchObject([{ session_id: id, messages: [{ text: "three", images: 1, held: { why: "closed" } }, { text: "four" }] }]);
    const { sessions } = await b.phone.call<{ sessions: unknown[] }>("session.list");
    expect(sessions).toEqual([expect.objectContaining({ session_id: id, live: false, unsent: 2 })]);
    const [three, four] = waiting[0]!.messages;
    // The phone only in a project it may use; Studio always.
    expect(await failed(b.phone.call("session.waiting_send", { session_id: id, id: three!.id }))).toBe("not_allowed");
    await b.studio.call("job.list");
    expect(await b.studio.call("session.waiting_send", { session_id: id, id: three!.id })).toEqual({ ok: true });
    expect(b.sent.at(-1)).toContain("three");
    expect(b.pictures).toEqual([1]);
    await b.phone.call("session.waiting_remove", { session_id: id, id: four!.id });
    await b.core.sessions.settle();
    expect(b.files(id)).toBe(0);
  });

  it("the phone that sends the same request again after it: once in all", async () => {
    const ws = tmp("wait-ws-");
    const a = run({ ws });
    const id = await a.create();
    await a.say(id, "one", { request_id: uuid(1) });
    await a.end(id);
    await a.say(id, "two");
    await a.say(id, "three", { request_id: uuid(3) });
    await a.core.sessions.shutdown();
    const b = run({ dataDir: a.dataDir, ws });
    await b.studio.call("session.create", { workspace: ws, reopen_session_id: id });
    expect(await b.say(id, "one", { request_id: uuid(1) })).toMatchObject({ ok: true, turn: 1 });
    expect(b.sent).toEqual([]);
    await b.say(id, "three", { request_id: uuid(3) });
    expect(b.sent).toHaveLength(1);
    expect(await b.line(id)).toEqual([]);
  });

  it("closed in Studio, then deleted: held, and gone with the chat", async () => {
    const t = run();
    const id = await t.create();
    await t.studio.call("job.list");
    await t.say(id, "one");
    await t.say(id, "two");
    await t.studio.call("session.close", { session_id: id });
    expect(t.studio.events.at(-1)).toMatchObject({ session_id: id, event: { type: "waiting", messages: [{ text: "two", held: { why: "closed" } }] } });
    expect(t.sent).toEqual(["one"]);
    await t.studio.call("session.delete", { session_ids: [id] });
    expect([t.files(id), t.core.sessions.waiting.ids()]).toEqual([0, []]);
  });
});

describe("stop everything", () => {
  it("ends what runs or stands in line; nothing that waited goes out, and later messages do", async () => {
    const t = run({ max: 2 });
    const [a, b, c, d] = [await t.create(), await t.create(), await t.create(), await t.create()];
    await t.say(a, "a1");
    await t.studio.call("session.prompt", { session_id: b, text: "b1" });
    expect(await t.studio.call("session.prompt", { session_id: c, text: "c1" })).toMatchObject({ queued: true });
    await t.say(a, "a2");
    await t.say(d, "d1");
    expect(await t.phone.call("core.stop_all")).toEqual({ chats: { stopped: 3, failed: [] }, job: "none", held: 2 });
    await wait(60);
    expect(t.sent).toEqual(["a1", "b1"]);
    expect([await t.lines(a), await t.lines(d)]).toEqual([["a2 (stopped)"], ["d1 (stopped)"]]);
    // The user pressed it: nothing to tell them.
    expect((await t.phone.call<{ chats: Array<{ unsent?: number; state: string }> }>("session.states")).chats.map((x) => [x.state, x.unsent])).toEqual(Array(4).fill(["idle", undefined]));
    await t.say(a, "a3");
    expect(t.sent.at(-1)).toBe("a3");
    expect(await t.phone.call("core.stop_all")).toMatchObject({ chats: { stopped: 1 }, held: 0 });
  });

  it("names the chat that does not stop, also without the right to write", async () => {
    const t = run({ deaf: true });
    const id = await t.create();
    await t.say(id, "one");
    await t.studio.call("phone.set", { chats: false });
    expect(await stopAll(t.core.sessions, t.core.jobs, 100)).toEqual({ chats: { stopped: 0, failed: [id] }, job: "none", held: 0 });
    await t.end(id, "interrupted");
    expect(await t.phone.call("core.stop_all")).toEqual({ chats: { stopped: 0, failed: [] }, job: "none", held: 0 });
  });

  it("the away job: also one that is just being taken up, and one that cannot be stopped is told", async () => {
    const sessions = { stopAll: async () => ({ stopped: 0, failed: [], held: 0 }) };
    let running: string | null = null;
    setTimeout(() => (running = "j"), 250);
    const stop = vi.fn(async () => ({ stopping: true }));
    expect((await stopAll(sessions, { active: 1, get running() { return running; }, stop }, STOP_ALL_MS)).job).toBe("stopped");
    expect(stop).toHaveBeenCalledWith("j");
    expect((await stopAll(sessions, { active: 1, running: "j", stop: async () => { throw new Error("busy"); } }, 300)).job).toBe("failed");
  });
});
