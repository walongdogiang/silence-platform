// A chat goes on by itself when the limit of its AI resets (T-415.1), through a real core: once, on the right AI, in the right mode.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { memoryPair } from "../api/transport.js";
import { OutOfQuota, type Backend, type BackendHooks, type StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { ChatLog } from "../store/chatLog.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const HOUR = 3600_000;
type Event = { type: string; [k: string]: unknown };
/** `limit`: the turn stops at the limit, after a command when `work`. `open`: it runs on. */
type Turn = "limit" | "work-limit" | "done" | "open";
type World = { turns: Turn[]; resets: number; failStart?: (cli: string) => Error | undefined | Promise<Error>; archiveFails?: true };

function run(world: World, o: { dataDir?: string; now?: number; max?: number } = {}) {
  const dataDir = o.dataDir ?? tmp("limit-data-");
  let now = o.now ?? Date.now();
  let timers: Array<{ at: number; fn: () => void }> = [];
  const sent: Array<{ cli: string; text: string }> = [];
  const started: Array<{ cli: string; model?: string }> = [];
  const hooksOf: BackendHooks[] = [];
  const backend = (cli: string): Backend => ({
    info: fakeInfo(cli),
    start: async (opts: StartOptions, hooks) => {
      const bad = await world.failStart?.(cli);
      if (bad) throw bad;
      started.push({ cli, ...(opts.model ? { model: opts.model } : {}) });
      hooksOf.push(hooks);
      hooks.emit({ type: "ready", backendSessionId: `${cli}-s`, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
      return {
        send: async (m) => {
          sent.push({ cli, text: m.text });
          const turn = world.turns.shift() ?? "done";
          setTimeout(() => {
            const say = (text: string, notice?: true) => hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text }], messageId: `m${sent.length}`, ...(notice ? { notice } : {}) });
            if (turn === "open") return;
            if (turn === "done" || turn === "work-limit") say("working on it");
            if (turn === "done") return hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
            say("You've hit your limit", true);
            hooks.emit({ type: "quota", status: "exhausted", resetsAt: world.resets });
            hooks.emit({ type: "turn.end", stop: "quota", durationMs: 1 });
          }, 1);
        },
        interrupt: async () => hooks.emit({ type: "turn.end", stop: "interrupted", durationMs: 1 }),
        close: async () => {},
      };
    },
  });
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("limit-home-"),
    sessions: {
      backends: { claude: backend("claude"), codex: backend("codex") },
      listExternal: async () => [],
      deleteBackend: async () => {},
      archiveBackend: async () => {
        if (world.archiveFails) throw new Error("locked");
      },
      snapshot: async () => null,
      claudeDir: tmp("limit-claude-"),
      maxConcurrent: o.max ?? 4,
      limitClock: { now: () => now, after: (ms, fn) => { const t = { at: now + ms, fn }; timers.push(t); return () => void (timers = timers.filter((x) => x !== t)); } },
    },
  });
  core.sessions.limits.start();
  const connect = (remote: boolean) => {
    const [a, b] = memoryPair();
    core.server.attach(a, remote ? { origin: "remote", allow: REMOTE_ALLOW } : {});
    const client = new RpcClient(b);
    const events: Array<{ session_id: string; event: Event }> = [];
    client.onNotification((m, p) => void (m === "session.event" && events.push(p as never)));
    return { call: <T = Record<string, unknown>>(m: string, p?: unknown) => client.call<T>(m, p), events };
  };
  const studio = connect(false);
  const phone = connect(true);
  /** Nothing is on its way any more, however slow the disk is. */
  const quiet = async () => {
    const waits = (core.sessions.limits as unknown as { waits: Map<string, { sending?: true }> }).waits;
    const chats = (core.sessions as unknown as { sessions: Map<string, { starting?: boolean; draining?: boolean }> }).sessions;
    for (let still = 0; still < 3; ) {
      await core.sessions.limits.settle();
      await core.sessions.settle();
      await wait(15);
      still = [...waits.values()].some((w) => w.sending) || [...chats.values()].some((c) => c.starting || c.draining) ? 0 : still + 1;
    }
  };
  /** The clock jumps, as after the PC slept. */
  const go = async (to: number) => {
    now = to;
    for (let due; (due = timers.find((x) => x.at <= now)); ) {
      timers = timers.filter((x) => x !== due);
      due.fn();
    }
    await quiet();
  };
  const create = async (p: Record<string, unknown> = {}) => (await studio.call<{ session_id: string }>("session.create", { workspace: tmp("limit-ws-"), ...p })).session_id;
  const over = (id: string) => studio.events.filter((e) => e.session_id === id && e.event.type === "done").length;
  const say = async (id: string, text: string, more: Record<string, unknown> = {}) => {
    const n = over(id);
    await studio.call("session.prompt", { session_id: id, text, ...more });
    await vi.waitFor(() => expect(over(id)).toBeGreaterThan(n), { timeout: 5000, interval: 5 });
    await quiet();
  };
  const waitOf = async (id: string) => (await studio.call<{ limit_waits: Array<{ session_id: string; wait: Event }> }>("session.pending")).limit_waits.find((w) => w.session_id === id)?.wait;
  const records = async (id: string) => new ChatLog(dataDir).read(id);
  return { core, dataDir, sent, started, studio, phone, go, create, say, waitOf, records };
}

describe("a chat at its limit", () => {
  it("goes on once when the limit resets, and says that nobody typed it", async () => {
    const world: World = { turns: ["work-limit"], resets: Date.now() + HOUR };
    const t = run(world);
    const id = await t.create();
    await t.say(id, "write the tests");
    expect(await t.waitOf(id)).toMatchObject({ cli: "claude", resets_at: world.resets, at: world.resets + 90_000 });
    await t.go(world.resets);
    expect(t.sent).toHaveLength(1);
    await t.go(world.resets + 2 * HOUR);
    expect(t.sent).toHaveLength(2);
    expect(t.sent[1]!.text).toMatch(/^Continue where you stopped\.\n/);
    expect(t.sent[1]!.text).toContain("usage limit was reached");
    expect(t.sent[1]!.text).not.toContain("write the tests"); // the AI had begun, its own session has it
    expect(t.studio.events.map((e) => e.event)).toContainEqual(expect.objectContaining({ type: "user_prompt", text: "Continue where you stopped.", auto: true }));
    expect((await t.records(id)).filter((r) => r.type === "user")).toMatchObject([{ text: "write the tests" }, { auto: true }]);
    expect(await t.waitOf(id)).toBeUndefined();
  });

  it("goes on after a restart in a chat nobody opened, on its AI and model", async () => {
    const world: World = { turns: ["limit"], resets: Date.now() + HOUR };
    const first = run(world);
    const id = await first.create({ permission: "accept_edits" });
    await first.say(id, "write the tests", { cli: "codex", model: "gpt-x" });
    await first.core.sessions.shutdown();
    const t = run(world, { dataDir: first.dataDir, now: world.resets + 2 * HOUR });
    await t.go(world.resets + 2 * HOUR);
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]).toMatchObject({ cli: "codex" });
    expect(t.sent[0]!.text).toContain("Not answered yet, from the user:\nwrite the tests"); // a limit notice is no answer
    expect(t.started.at(-1)).toMatchObject({ cli: "codex", model: "gpt-x" });
    expect((t.core.sessions as unknown as { sessions: Map<string, { permMode: string }> }).sessions.get(id)!.permMode).toBe("accept_edits");
  });

  it("sends nothing twice when the core died after its message was in the chat", async () => {
    const world: World = { turns: ["limit"], resets: Date.now() + HOUR };
    const first = run(world);
    const id = await first.create();
    await first.say(id, "x");
    await first.core.sessions.limits.settle();
    const file = path.join(first.dataDir, "limit-waits.json");
    const before = readFileSync(file, "utf8");
    await first.go(world.resets + HOUR);
    expect(first.sent).toHaveLength(2);
    await first.core.sessions.shutdown();
    writeFileSync(file, before);
    const t = run(world, { dataDir: first.dataDir, now: world.resets + 2 * HOUR });
    await t.go(world.resets + 2 * HOUR);
    expect(t.sent).toEqual([]);
    expect(await t.waitOf(id)).toBeUndefined();
  });

  it("never goes on in Bypass, also when it was closed meanwhile", async () => {
    const world: World = { turns: ["limit", "limit"], resets: Date.now() + HOUR };
    const first = run(world);
    const id = await first.create({ permission: "bypass" });
    await first.say(id, "x");
    expect(await first.waitOf(id)).toMatchObject({ off: "bypass" });
    const later = await first.create({ permission: "auto" });
    await first.say(later, "y");
    await first.studio.call("session.set_permission", { session_id: later, permission: "bypass" });
    await first.core.sessions.shutdown();
    const t = run(world, { dataDir: first.dataDir, now: world.resets + HOUR });
    await t.go(world.resets + HOUR);
    expect(t.sent).toEqual([]);
    expect(await t.waitOf(later)).toMatchObject({ off: "bypass" });
  });

  it("an AI that could not start for its quota gets the user's words, on the AI that was picked", async () => {
    let out = true;
    const world: World = { turns: ["done"], resets: Date.now() + HOUR, failStart: (cli) => (cli === "codex" && out ? new OutOfQuota("out", world.resets) : undefined) };
    const first = run(world);
    const id = await first.create();
    await first.say(id, "hello");
    await first.say(id, "now with codex", { cli: "codex" });
    expect(await first.waitOf(id)).toMatchObject({ cli: "codex", at: world.resets + 90_000 });
    await first.core.sessions.shutdown();
    out = false;
    const t = run(world, { dataDir: first.dataDir, now: world.resets + HOUR });
    await t.go(world.resets + HOUR);
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]!.cli).toBe("codex");
    expect(t.sent[0]!.text).toContain("Not answered yet, from the user:\nnow with codex");
  });

  it("keeps the user's words when it stops at the limit again before an answer", async () => {
    const world: World = { turns: ["limit", "limit", "done"], resets: Date.now() + HOUR };
    const t = run(world);
    const id = await t.create();
    await t.say(id, "write the tests");
    const second = (world.resets += HOUR);
    await t.go(second - HOUR + 100_000);
    await t.go(second + 100_000);
    expect(t.sent).toHaveLength(3);
    expect(t.sent[2]!.text).toContain("Not answered yet, from the user:\nwrite the tests");
    expect(t.sent[2]!.text.match(/Continue where you stopped/g)).toHaveLength(1);
  });

  it("is over with a message, a rewind, an archive and a deletion", async () => {
    const world: World = { turns: ["limit", "limit", "limit", "limit"], resets: Date.now() + HOUR };
    const t = run(world);
    const ids = [await t.create(), await t.create(), await t.create(), await t.create()];
    for (const id of ids) await t.say(id, "x");
    await t.say(ids[0]!, "something else");
    await t.studio.call("session.rewind", { session_id: ids[1], keep_user_turns: 0, text: "x" });
    await t.studio.call("session.archive", { session_id: ids[2], archived: true });
    await t.studio.call("session.delete", { session_ids: [ids[3]] });
    const left = (await t.studio.call<{ limit_waits: Array<{ session_id: string }> }>("session.pending")).limit_waits.map((w) => w.session_id);
    expect(left).toEqual([]);
  });

  it("is over with an archive by hand that the AI's own list refuses", async () => {
    const world: World = { turns: ["limit"], resets: Date.now() + HOUR, archiveFails: true };
    const t = run(world);
    const id = await t.create();
    await t.say(id, "x");
    await expect(t.studio.call("session.archive", { session_id: id, archived: true })).rejects.toThrow("locked");
    expect(await t.waitOf(id)).toBeUndefined();
    await t.go(world.resets + HOUR);
    expect(t.sent).toHaveLength(1);
  });

  it("is not archived by Studio itself while it waits", async () => {
    const world: World = { turns: ["limit"], resets: Date.now() + HOUR };
    const t = run(world);
    const id = await t.create();
    await t.say(id, "x");
    expect(await t.studio.call("session.archive", { session_id: id, archived: true, if_idle: true })).toMatchObject({ busy: true });
    expect(await t.waitOf(id)).toMatchObject({ at: expect.any(Number) });
  });

  it("Stop leaves nothing that goes on, and Stop everything ends all of it", async () => {
    const world: World = { turns: ["open", "limit"], resets: Date.now() + HOUR };
    const t = run(world);
    const stopped = await t.create();
    await t.studio.call("session.prompt", { session_id: stopped, text: "x" });
    await t.studio.call("session.abort", { session_id: stopped });
    await wait();
    expect(await t.waitOf(stopped)).toBeUndefined();
    const id = await t.create();
    await t.say(id, "x");
    await t.phone.call("core.stop_all");
    expect(await t.waitOf(id)).toMatchObject({ off: "cancelled" });
  });

  it("waits for a free slot", async () => {
    const world: World = { turns: ["limit", "open"], resets: Date.now() + HOUR };
    const t = run(world, { max: 1 });
    const id = await t.create();
    await t.say(id, "x");
    const other = await t.create();
    await t.studio.call("session.prompt", { session_id: other, text: "long", cli: "codex" });
    await t.go(world.resets + HOUR);
    expect(t.sent).toHaveLength(2);
    await t.studio.call("session.abort", { session_id: other });
    await t.go(world.resets + HOUR + 60_000);
    expect(t.sent).toHaveLength(3);
  });

  it("another AI picked while the turn runs: it does not go on with the old one", async () => {
    const world: World = { turns: ["limit"], resets: Date.now() + HOUR };
    const t = run(world);
    const id = await t.create();
    const turn = t.say(id, "x", { cli: "claude", model: "opus" });
    await t.studio.call("session.turn_defaults", { session_id: id, cli: "codex", model: "gpt-x" });
    await turn;
    expect(await t.waitOf(id)).toEqual({ cli: "claude", resets_at: world.resets });
    await t.go(world.resets + HOUR);
    expect(t.sent).toHaveLength(1);
    // Back to the first: with the model it had there.
    await t.studio.call("session.turn_defaults", { session_id: id, cli: "claude", model: "opus" });
    await t.go(world.resets + HOUR);
    expect(t.sent.at(-1)).toMatchObject({ cli: "claude" });
    expect(t.sent).toHaveLength(2);
  });

  it("a message to another AI than Studio's picker showed before it: it goes on with the one that got it", async () => {
    const world: World = { turns: ["limit"], resets: Date.now() + HOUR };
    const t = run(world);
    const id = await t.create();
    await t.studio.call("session.turn_defaults", { session_id: id, cli: "claude", model: "opus" });
    await t.say(id, "x", { cli: "codex", model: "gpt-x" });
    expect(await t.waitOf(id)).toMatchObject({ cli: "codex", at: expect.any(Number) });
    await t.go(world.resets + HOUR);
    expect(t.sent.map((m) => m.cli)).toEqual(["codex", "codex"]);
  });

  it("a closed chat is opened again without the model of another AI", async () => {
    let out = true;
    const world: World = { turns: ["done"], resets: Date.now() + HOUR, failStart: (cli) => (cli === "codex" && out ? new OutOfQuota("out", world.resets) : undefined) };
    const first = run(world);
    const id = await first.create();
    await first.say(id, "hello");
    await first.say(id, "now with codex", { cli: "codex", model: "gpt-x" });
    await first.core.sessions.shutdown();
    out = false;
    const t = run(world, { dataDir: first.dataDir, now: world.resets + HOUR });
    await t.go(world.resets + HOUR);
    expect(t.started).toEqual([{ cli: "claude" }, { cli: "codex", model: "gpt-x" }]);
    expect(t.sent.map((m) => m.cli)).toEqual(["codex"]);
  });

  it("a start that fails gives its slot to the turn that waits in line", async () => {
    const world: World = { turns: ["done", "done"], resets: Date.now() + HOUR, failStart: (cli) => (cli === "codex" ? new OutOfQuota("out", world.resets) : undefined) };
    const t = run(world, { max: 1 });
    const id = await t.create();
    await t.say(id, "hello");
    await t.say(id, "now with codex", { cli: "codex" });
    const other = await t.create();
    let fail!: (e: Error) => void;
    world.failStart = (cli) => (cli === "codex" ? new Promise((r) => (fail = r)) : undefined);
    const going = t.go(world.resets + HOUR);
    await vi.waitFor(() => expect(fail).toBeDefined());
    expect(await t.studio.call("session.prompt", { session_id: other, text: "in line" })).toMatchObject({ queued: true });
    fail(new Error("no"));
    await going;
    await vi.waitFor(() => expect(t.sent.at(-1)).toMatchObject({ text: "in line" }));
  });

  it("another AI that could not start: the chat still goes on with its own at the reset (T-415.2)", async () => {
    const world: World = { turns: ["limit"], resets: Date.now() + HOUR, failStart: (cli) => (cli === "codex" ? new Error("hangs") : undefined) };
    const t = run(world);
    const id = await t.create();
    await t.say(id, "x");
    await expect(t.studio.call("session.prompt", { session_id: id, text: "y", cli: "codex" })).rejects.toThrow("hangs");
    await t.go(Date.now());
    expect(await t.waitOf(id)).toMatchObject({ cli: "claude", at: world.resets + 90_000 });
    expect(await t.studio.call("ai.limits")).toMatchObject({ limits: { claude: { out: { resets_at: world.resets } }, codex: { not_ready_until: expect.any(Number) } } });
    await expect(t.phone.call("ai.limits")).rejects.toThrow();
    await t.go(world.resets + HOUR);
    expect(t.sent.map((x) => x.cli)).toEqual(["claude", "claude"]);
  });

  it("another AI that is out from the start, or is stopped while it opens (T-415.2)", async () => {
    const world: World = { turns: ["limit"], resets: Date.now() + HOUR, failStart: (cli) => (cli === "codex" ? new OutOfQuota("out", Date.now() + 90 * HOUR) : undefined) };
    const t = run(world);
    const id = await t.create();
    await t.say(id, "x");
    await t.say(id, "y", { cli: "codex" });
    expect(await t.waitOf(id)).toMatchObject({ cli: "claude", at: world.resets + 90_000 });
    let fail!: (e: Error) => void;
    world.failStart = (cli) => (cli === "codex" ? new Promise((r) => (fail = r)) : undefined);
    const sent = t.studio.call("session.prompt", { session_id: id, text: "z", cli: "codex" }).catch(() => undefined);
    await vi.waitFor(() => expect(fail).toBeDefined());
    await t.studio.call("session.abort", { session_id: id });
    fail(new Error("gone"));
    await sent;
    await t.go(world.resets + HOUR);
    expect(t.sent).toHaveLength(1);
    expect(await t.waitOf(id)).toBeUndefined();
  });

  it("pictures that reached no AI: it waits for the user", async () => {
    const world: World = { turns: ["done"], resets: Date.now() + HOUR, failStart: (cli) => (cli === "codex" ? new OutOfQuota("out", world.resets) : undefined) };
    const t = run(world);
    const id = await t.create();
    await t.say(id, "hello");
    await t.say(id, "look", { cli: "codex", images: ["data:image/png;base64,QUJD"] });
    expect(await t.waitOf(id)).toMatchObject({ cli: "codex", off: "pictures" });
  });

  it("the phone sends the message again whose answer it missed: the chat still goes on", async () => {
    const world: World = { turns: ["limit"], resets: Date.now() + HOUR };
    const t = run(world);
    const id = await t.create();
    await t.studio.call("phone.set", { chats: true });
    await t.phone.call("session.create", { reopen_session_id: id });
    const again = () => t.phone.call("session.prompt", { session_id: id, text: "x", request_id: "00000000-0000-4000-8000-000000000001" });
    await again();
    await vi.waitFor(async () => expect(await t.waitOf(id)).toMatchObject({ at: expect.any(Number) }));
    await again();
    expect(t.sent).toHaveLength(1);
    expect(await t.waitOf(id)).toMatchObject({ at: expect.any(Number) });
  });

  it("the phone sees it and may cancel it, but not turn the switch or forge the mark", async () => {
    const world: World = { turns: ["limit"], resets: Date.now() + HOUR };
    const t = run(world);
    const id = await t.create();
    await t.phone.call("session.create", { reopen_session_id: id });
    await t.say(id, "x", { auto: true });
    expect((await t.records(id)).find((r) => r.type === "user")).not.toHaveProperty("auto");
    expect(await t.phone.call("session.history", { session_id: id })).toMatchObject({ limit_wait: { cli: "claude" } });
    expect((await t.phone.call<{ sessions: unknown[] }>("session.list", { external: false })).sessions).toMatchObject([{ limit_wait: { cli: "claude" } }]);
    await expect(t.phone.call("core.set_auto_continue", { on: false })).rejects.toThrow();
    expect(await t.phone.call("session.limit_cancel", { session_id: id })).toEqual({ ok: true });
    expect(await t.waitOf(id)).toMatchObject({ off: "cancelled" });
    expect(t.phone.events.map((e) => e.event)).toContainEqual({ type: "limit_wait", wait: expect.objectContaining({ off: "cancelled" }) });
  });
});
