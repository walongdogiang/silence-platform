// The core's list of AIs (T-367.2): what it says of each, and that the core works with one it was never told about.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { memoryPair } from "../api/transport.js";
import { onPath } from "../backends/shared/onPath.js";
import type { Backend, BackendHooks, Capabilities, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { startCliOf } from "../store/chatLog.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import { AiList } from "./list.js";
import { allowing } from "../testing/allowRepo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const ai = (id: string, more: Partial<Backend> = {}): Backend => ({ info: fakeInfo(id), start: async () => Promise.reject(new Error("not used")), ...more });
const absent = { installed: async () => false };

describe("AiList", () => {
  it("knows only its own AIs, whatever name a client sends", () => {
    const ais = new AiList({ claude: ai("claude"), gone: undefined });
    for (const id of ["constructor", "__proto__", "toString", "", "gone", "codex"]) {
      expect(ais.get(id), id).toBeUndefined();
      expect(ais.can(id, "images"), id).toBe(false);
      expect(ais.name(id)).toBe(id);
    }
    expect(ais.ids()).toEqual(["claude"]);
    expect(ais.name("claude")).toBe("Claude");
  });

  it("an AI that declares nothing can do nothing more", () => {
    const ais = new AiList({ mine: ai("mine") });
    for (const f of ["planFiles", "searchUnasked", "historyTellsEnd", "externalSessions", "fork", "planTool"] as const) expect(ais.can("mine", f), f).toBe(false);
    expect(ais.withSessions()).toBeUndefined();
  });

  it("a new chat gets the picked AI, else the first installed one, else the first", async () => {
    const broken = { installed: async () => Promise.reject(new Error("disk")) };
    const ais = new AiList({ a: ai("a", absent), b: ai("b", broken), c: ai("c") });
    expect([await ais.pick("a"), await ais.pick("constructor"), await ais.pick()]).toEqual(["a", "c", "c"]);
    expect(await new AiList({ a: ai("a", absent), b: ai("b", absent) }).pick()).toBe("a");
    await expect(new AiList({}).pick()).rejects.toThrow("no AI");
  });

  it("finds a program by its exact name in PATH, without starting it", async () => {
    const dir = tmp("on-path-");
    writeFileSync(path.join(dir, "mine.cmd"), "");
    mkdirSync(path.join(dir, "folder.cmd"));
    const PATH = ["", tmp("on-path-"), `"${dir}"`].join(path.delimiter);
    expect(await Promise.all([onPath("mine.cmd", { PATH }), onPath("mine.cmd", { Path: PATH }), onPath("mine", { PATH }), onPath("folder.cmd", { PATH }), onPath("mine.cmd", {})])).toEqual([true, true, false, false, false]);
  });

  it("turns without an AI are of the one the chat started with, and of Claude when even that is not said", () => {
    expect(startCliOf([{ type: "chat.start", cwd: "", backend: "codex", mode: "agent" } as never])).toBe("codex");
    expect(startCliOf([])).toBe("claude");
  });
});

/** A core with these AIs; each answers "ok". */
function core(ids: string[], o: { dataDir?: string; more?: Partial<Backend>; caps?: Partial<Capabilities> } = {}) {
  const started: Array<{ id: string; opts: StartOptions; hooks: BackendHooks }> = [];
  const sent: string[] = [];
  const make = (id: string): Backend => ({
    info: fakeInfo(id, o.caps),
    start: async (opts, hooks) => {
      started.push({ id, opts, hooks });
      hooks.emit({ type: "ready", backendSessionId: opts.resume?.backendSessionId ?? `${id}-session`, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
      return {
        send: async (m) => {
          sent.push(m.text);
          hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text: "ok" }], messageId: `m${sent.length}` });
          hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
        },
        interrupt: async () => {},
        close: async () => {},
      };
    },
    ...o.more,
  });
  const dataDir = o.dataDir ?? tmp("ais-data-");
  const claudeDir = tmp("ais-claude-");
  const c = createCoreWithSessions({ host: "test", dataDir, home: tmp("ais-home-"), sessions: { backends: Object.fromEntries(ids.map((id) => [id, make(id)])), listExternal: async () => [], snapshot: async () => null, claudeDir } });
  const connect = (origin: "local" | "remote" = "local") => {
    const [a, b] = memoryPair();
    c.server.attach(a, origin === "remote" ? { origin, allow: REMOTE_ALLOW } : {});
    const client = allowing(new RpcClient(b));
    const told: unknown[] = [];
    let done = () => {};
    client.onNotification((method, p) => {
      if (method === "ai.changed") told.push(p);
      if (method === "session.event" && (p as { event: { type: string } }).event.type === "done") done();
    });
    const say = async (session_id: string, text: string, more = {}) => {
      const end = new Promise<void>((r) => (done = r));
      await client.call("session.prompt", { session_id, text, ...more });
      await end;
      await c.sessions.settle();
    };
    return { client, told, say };
  };
  return { ...connect(), connect, started, sent, dataDir, claudeDir };
}

describe("a core without Claude", () => {
  it("makes a chat, answers in it and opens it again with an AI of any name", async () => {
    const ws = tmp("ais-ws-");
    const t = core(["mine"]);
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: ws });
    await t.say(session_id, "hello");
    expect([t.started.map((s) => s.id), t.sent]).toEqual([["mine"], ["hello"]]);
    const { sessions, external } = await t.client.call<{ sessions: Array<{ session_id: string }>; external: unknown[] }>("session.list", {});
    expect([sessions.map((s) => s.session_id), external]).toEqual([[session_id], []]);
    expect(await t.client.call("models.list", {})).toEqual({ models: [], source: "fallback" });

    const again = core(["mine"], { dataDir: t.dataDir });
    expect(await again.client.call("session.create", { workspace: ws, reopen_session_id: session_id })).toMatchObject({ session_id, reopened: true });
    await again.say(session_id, "again");
    expect(again.started[0]).toMatchObject({ id: "mine", opts: { resume: { backendSessionId: "mine-session" } } });
  });

  it("refuses a name that is no AI everywhere a client can send one", async () => {
    const t = core(["mine"]);
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("ais-ws-") });
    for (const cli of ["constructor", "claude"]) {
      await expect(t.client.call("session.create", { workspace: tmp("ais-ws-"), backend: cli })).rejects.toThrow("unknown backend");
      await expect(t.client.call("session.prompt", { session_id, text: "x", cli })).rejects.toThrow("unknown backend");
      await expect(t.client.call("session.turn_defaults", { cli })).rejects.toThrow("unknown backend");
      await expect(t.client.call("models.list", { cli })).rejects.toThrow("unknown backend");
    }
  });

  it("may not write a plan file of its own in Plan, unless it declares one", async () => {
    const decided = async (caps: Partial<Capabilities>) => {
      const t = core(["mine"], { caps });
      await t.client.call("session.create", { workspace: tmp("ais-ws-"), mode: "plan", permission: "auto" });
      const write = { callId: "w", kind: "write", name: "write", args: { path: path.join(t.claudeDir, "plans", "p.md"), content: "x" }, raw: { tool: "Write", input: {} }, cwd: "" } as const;
      return (await t.started[0]!.hooks.decide(write)).action;
    };
    expect([await decided({}), await decided({ planFiles: true })]).toEqual(["deny", "allow"]);
  });
});

describe("a chat whose AI is no longer there", () => {
  /** A chat that `gone` answered, in a core that only has the other ones. */
  async function left(ids: string[]) {
    const ws = tmp("ais-ws-");
    const was = core(["gone", ...ids]);
    const { session_id } = await was.client.call<{ session_id: string }>("session.create", { workspace: ws, backend: "gone" });
    await was.say(session_id, "hello");
    return { ...core(ids, { dataDir: was.dataDir }), ws, session_id };
  }

  it("goes on with the AI the user picks, which gets the chat but not the other one's session", async () => {
    const t = await left(["mine", "other"]);
    expect(await t.client.call("session.create", { workspace: t.ws, reopen_session_id: t.session_id })).toMatchObject({ session_id: t.session_id, reopened: true });
    await t.say(t.session_id, "go on", { cli: "other" });
    expect(t.started.map((s) => [s.id, s.opts.resume])).toEqual([["other", undefined]]);
    expect(t.sent[0]).toContain("hello");
    expect(t.sent[0]).toContain("go on");
  });

  it("starts no AI while nobody picked one", async () => {
    const t = await left(["mine"]);
    await t.client.call("session.create", { workspace: t.ws, reopen_session_id: t.session_id });
    await expect(t.client.call("session.prompt", { session_id: t.session_id, text: "x" })).rejects.toThrow("unknown backend: gone");
    await expect(t.client.call("session.compact", { session_id: t.session_id, cli: "gone" })).rejects.toThrow("unknown backend: gone");
    expect(t.started).toEqual([]);
    expect(await t.client.call("session.history", { session_id: t.session_id })).toMatchObject({ next: { cli: "gone" }, records: [{ text: "hello" }, { text: "ok" }, { type: "turn_end" }] });
  });
});

describe("what a chat starts on", () => {
  it("takes a model and an effort only for the AI they belong to", async () => {
    const t = core(["mine", "other"]);
    const make = async (more: object) => {
      await t.client.call("session.create", { workspace: tmp("ais-ws-"), model: "m1", effort: "high", ...more });
      const { id, opts } = t.started.at(-1)!;
      return [id, opts.model, opts.effort];
    };
    expect(await make({ cli: "other" })).toEqual(["mine", undefined, undefined]);
    expect(await make({ cli: "mine" })).toEqual(["mine", "m1", "high"]);
    expect(await make({})).toEqual(["mine", "m1", "high"]);
    expect(await make({ cli: "other", backend: "other" })).toEqual(["other", "m1", "high"]);
  });

  it("refuses pictures for an AI that does not say it takes them, before it starts", async () => {
    const t = core(["claude", "mine"]);
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("ais-ws-") });
    const images = ["data:image/png;base64,QUJD"];
    await expect(t.client.call("session.prompt", { session_id, text: "x", images, cli: "mine" })).rejects.toMatchObject({ data: { code: "no_images" } });
    expect(t.started.map((s) => s.id)).toEqual(["claude"]);
    await t.say(session_id, "x", { images, cli: "claude" });
  });
});

describe("ai.list", () => {
  it("tells Studio and the phone the same, with no path or command in it", async () => {
    let here = false;
    const t = core(["claude", "mine"], { more: { installed: async () => here } });
    const list = { ais: [{ id: "claude", name: "Claude", installed: false, features: { images: true, model: true } }, { id: "mine", name: "mine", installed: false, features: {} }], default: "claude" };
    expect(await t.client.call("ai.list")).toEqual(list);
    expect(await t.connect("remote").client.call("ai.list")).toEqual(list);
    here = true;
    expect(await t.client.call<{ ais: Array<{ installed: boolean }> }>("ai.list")).toMatchObject({ ais: [{ installed: true }, { installed: true }] });
  });

  it("ai.changed goes to who asked before, only when something changed, never to the phone", async () => {
    let here = false;
    const t = core(["claude", "mine"], { more: { installed: async () => here } });
    const phone = t.connect("remote");
    const other = t.connect();
    const tick = () => new Promise((r) => setTimeout(r, 20));
    for (const c of [t, phone, other, other]) await c.client.call("ai.list");
    await tick();
    expect([t.told, phone.told, other.told]).toEqual([[], [], []]);
    here = true;
    await other.client.call("ai.list");
    await t.client.call("session.turn_defaults", { cli: "mine" });
    await t.client.call("session.turn_defaults", { cli: "mine" });
    await tick();
    expect(t.told).toMatchObject([{ default: "claude", ais: [{ installed: true }, { installed: true }] }, { default: "mine" }]);
    expect([phone.told.length, other.told.length]).toEqual([0, 1]);
  });

  it("a slow look that began before a change does not tell the old list as news", async () => {
    let wait: Promise<void> | undefined;
    const t = core(["claude", "mine"], { more: { installed: async () => (await wait, true) } });
    const other = t.connect();
    await other.client.call("ai.list");
    let go = () => {};
    wait = new Promise((r) => (go = r));
    const slow = t.client.call("ai.list");
    await new Promise((r) => setTimeout(r, 20));
    wait = undefined;
    await t.client.call("session.turn_defaults", { cli: "mine" });
    go();
    await slow;
    await new Promise((r) => setTimeout(r, 20));
    expect([t.told.at(-1), other.told.at(-1)]).toMatchObject([{ default: "mine" }, { default: "mine" }]);
  });
});
