// The phone goes on with another AI in a chat that stopped at its usage limit (T-415.5), through a real core: one tap is one message, a refused
// one changes nothing, and Studio ends up on the AI that works.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { memoryPair } from "../api/transport.js";
import { LoginNeeded, OutOfQuota, type Backend, type BackendHooks, type StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { PhoneSettings } from "../phone/settings.js";
import { ChatLog } from "../store/chatLog.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SAY = "Continue where you stopped.";
type Event = { type: string; [k: string]: unknown };
const failed = (p: Promise<unknown>) => p.then(() => "ok", (e: Error & { data?: { code?: string } }) => e.data?.code ?? e.message);

function repo(): string {
  const root = tmp("go-on-ws-");
  const git = (...a: string[]) => execFileSync("git", a, { cwd: root });
  git("init", "-q", "-b", "main");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init");
  return root;
}

/** Claude stops at its limit every time; Codex answers, or runs on when `open`. */
function run(o: { dataDir?: string; open?: boolean; signedOut?: () => boolean; agyOut?: true; max?: number } = {}) {
  const dataDir = o.dataDir ?? tmp("go-on-data-");
  const sent: Array<{ cli: string; text: string; model?: string }> = [];
  const hooksOf: BackendHooks[] = [];
  const backend = (cli: string): Backend => ({
    info: fakeInfo(cli),
    start: async (opts: StartOptions, hooks) => {
      if (cli === "codex" && o.signedOut?.()) throw new LoginNeeded("Codex is signed out", "codex login");
      if (cli === "agy" && o.agyOut) throw new OutOfQuota("out", Date.now() + 3600_000);
      let model = opts.model;
      hooksOf.push(hooks);
      hooks.emit({ type: "ready", backendSessionId: `${cli}-s`, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
      return {
        setModel: async (m: string | undefined) => void (model = m),
        send: async (m) => {
          sent.push({ cli, text: m.text, ...(model ? { model } : {}) });
          setTimeout(() => {
            if (cli === "claude") {
              hooks.emit({ type: "quota", status: "exhausted", resetsAt: Date.now() + 3600_000 });
              hooks.emit({ type: "turn.end", stop: "quota", durationMs: 1 });
            } else if (!o.open) {
              hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text: "done" }], messageId: `m${sent.length}` });
              hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
            }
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
    home: tmp("go-on-home-"),
    sessions: {
      backends: { claude: backend("claude"), codex: backend("codex"), agy: { ...backend("agy"), info: { ...fakeInfo("agy") } } },
      listExternal: async () => [],
      deleteBackend: async () => {},
      snapshot: async () => null,
      claudeDir: tmp("go-on-claude-"),
      maxConcurrent: o.max ?? 4,
    },
  });
  const connect = (remote: boolean) => {
    const [a, b] = memoryPair();
    core.server.attach(a, remote ? { origin: "remote", allow: REMOTE_ALLOW, onClose: (ctx) => core.sessions.detach(ctx) } : {});
    const client = new RpcClient(b);
    const events: Array<{ session_id: string; event: Event }> = [];
    client.onNotification((m, p) => void (m === "session.event" && events.push(p as never)));
    return { call: <T = Record<string, unknown>>(m: string, p?: unknown) => client.call<T>(m, p), events };
  };
  const studio = connect(false);
  const phone = connect(true);
  const quiet = async () => {
    for (let i = 0; i < 3; i++) {
      await core.sessions.settle();
      await core.sessions.limits.settle();
      await core.sessions.picks.settle();
      await wait(20);
    }
  };
  /** A chat that stopped at Claude's limit. */
  const stopped = async (folder: string, p: Record<string, unknown> = {}) => {
    await studio.call("job.list");
    const { session_id } = await studio.call<{ session_id: string }>("session.create", { workspace: folder, ...p });
    await studio.call("session.prompt", { session_id, text: "write the tests", cli: "claude", model: "opus" });
    await vi.waitFor(async () => expect(await waits()).toContain(session_id), { timeout: 5000 });
    await studio.call("session.turn_defaults", { session_id, cli: "claude", model: "opus", effort: "high" });
    await quiet();
    return session_id;
  };
  const pending = () => studio.call<{ limit_waits: Array<{ session_id: string }>; phone_picks: Array<Record<string, unknown>> }>("session.pending");
  const waits = async () => (await pending()).limit_waits.map((w) => w.session_id);
  const picks = async () => (await pending()).phone_picks;
  const tap = (id: string, n = 1, cli = "codex", from = phone) => from.call<{ ok: true; turn: number }>("session.go_on_with", { session_id: id, cli, request_id: uuid(n) });
  const said = async (id: string) => (await new ChatLog(dataDir).read(id)).flatMap((r) => (r.type === "user" ? [r] : []));
  const allow = (folder: string) => studio.call("phone.set", { allow: folder });
  const next = async (id: string) => (await phone.call<{ next: { cli: string; model?: string } }>("session.history", { session_id: id })).next;
  return { core, dataDir, sent, studio, phone, connect, quiet, stopped, waits, picks, tap, said, allow, next, hooksOf };
}

describe("session.go_on_with", () => {
  it("one tap is one message on that AI's default model, however often it comes: at once, later, after a restart", async () => {
    const folder = repo();
    const t = run();
    const id = await t.stopped(folder, { permission: "accept_edits" });
    await t.allow(folder);
    const [a, b] = await Promise.all([t.tap(id), t.tap(id)]);
    expect(a).toEqual(b);
    await t.quiet();
    expect(await t.tap(id)).toEqual(a);
    expect(t.sent.slice(1)).toHaveLength(1);
    expect(t.sent[1]).toMatchObject({ cli: "codex" });
    expect(t.sent[1]!.model).toBeUndefined();
    expect(t.sent[1]!.text).toContain(SAY);
    expect(await t.said(id)).toMatchObject([{ cli: "claude" }, { cli: "codex", text: SAY, request: uuid(1) }]);
    expect(await t.waits()).toEqual([]);
    expect((t.core.sessions as unknown as { sessions: Map<string, { permMode: string }> }).sessions.get(id)!.permMode).toBe("accept_edits");
    await t.core.sessions.shutdown();
    const again = run({ dataDir: t.dataDir });
    await again.allow(folder);
    expect(await again.tap(id)).toEqual(a);
    expect(again.sent).toEqual([]);
  });

  it("two phones at once: the chat goes on once", async () => {
    const folder = repo();
    const t = run({ open: true });
    const id = await t.stopped(folder);
    await t.allow(folder);
    const other = t.connect(true);
    const both = await Promise.all([failed(t.tap(id, 1)), failed(t.tap(id, 2, "agy", other))]);
    expect(both).toEqual(["ok", "limit_over"]);
    await t.quiet();
    expect(t.sent.slice(1).map((s) => s.cli)).toEqual(["codex"]);
    expect(await t.picks()).toEqual([{ session_id: id, cli: "codex", request: uuid(1) }]);
  });

  it("Studio follows: its old choice does not count until it has taken the new one, then its own does", async () => {
    const folder = repo();
    const t = run();
    const id = await t.stopped(folder);
    await t.allow(folder);
    await t.tap(id);
    await t.quiet();
    expect(t.studio.events.filter((e) => e.event.type === "phone_pick")).toEqual([expect.objectContaining({ session_id: id, event: { type: "phone_pick", cli: "codex", request: uuid(1) } })]);
    expect(t.phone.events.some((e) => e.event.type === "phone_pick")).toBe(false);
    await t.studio.call("session.turn_defaults", { session_id: id, cli: "claude", model: "opus" });
    expect(await t.next(id)).toEqual({ cli: "codex" });
    await t.studio.call("session.pick_taken", { session_id: id, request: uuid(9) });
    expect(await t.picks()).toHaveLength(1);
    await t.studio.call("session.pick_taken", { session_id: id, request: uuid(1) });
    expect(await t.picks()).toEqual([]);
    await t.studio.call("session.turn_defaults", { session_id: id, cli: "agy" });
    expect(await t.next(id)).toMatchObject({ cli: "agy" });
  });

  it("the pick outlives a restart; a message from Studio that is taken ends it, one that is refused does not", async () => {
    const folder = repo();
    const first = run({ open: true });
    const id = await first.stopped(folder);
    await first.allow(folder);
    await first.tap(id);
    await first.quiet();
    expect(await failed(first.studio.call("session.prompt", { session_id: id, text: "x", cli: "claude" }))).toBe("chat_busy");
    expect(await first.picks()).toHaveLength(1);
    await first.core.sessions.shutdown();
    const t = run({ dataDir: first.dataDir });
    expect(await t.picks()).toEqual([{ session_id: id, cli: "codex", request: uuid(1) }]);
    await t.studio.call("session.create", { workspace: folder, reopen_session_id: id });
    await t.studio.call("session.prompt", { session_id: id, text: "mine", cli: "agy" });
    await t.quiet();
    expect(await t.picks()).toEqual([]);
  });

  it("a refused tap changes nothing, in an open chat and in a closed one", async () => {
    const folder = repo();
    const first = run();
    const id = await first.stopped(folder);
    const bypass = await first.stopped(folder, { permission: "bypass" });
    const check = async (t: ReturnType<typeof run>) => {
      const same = async (why: string, p: Promise<unknown>) => {
        const before = t.sent.length;
        expect(await failed(p)).toBe(why);
        await t.quiet();
        expect(t.sent).toHaveLength(before);
        expect(await t.waits()).toContain(id);
        expect(await t.picks()).toEqual([]);
      };
      await same("not_allowed", t.tap(id));
      await t.allow(folder);
      await same("ai_unusable", t.tap(id, 1, "nobody"));
      await same("chat_bypass", t.tap(bypass));
      await t.studio.call("phone.set", { chats: false });
      await same("chats_off", t.tap(id));
      await t.studio.call("phone.set", { chats: true });
      expect((await t.next(id)).cli).toBe("claude");
      await t.studio.call("phone.set", { remove: (await t.phone.call<{ projects: Array<{ id: string }> }>("job.projects")).projects[0]!.id });
    };
    await check(first);
    await first.core.sessions.shutdown();
    const t = run({ dataDir: first.dataDir });
    await check(t);
    await t.allow(folder);
    await t.studio.call("session.create", { workspace: folder, reopen_session_id: id });
    await t.studio.call("session.prompt", { session_id: id, text: "over", cli: "agy" });
    await t.quiet();
    expect(await failed(t.tap(id))).toBe("limit_over");
  });

  it("an AI that cannot start: the phone hears why, the chat keeps its AI, and that one is no button for a while", async () => {
    const folder = repo();
    const t = run({ signedOut: () => true });
    const id = await t.stopped(folder);
    await t.allow(folder);
    expect(await failed(t.tap(id))).not.toBe("ok");
    await t.quiet();
    expect(await t.picks()).toEqual([]);
    expect(await t.next(id)).toMatchObject({ cli: "claude" });
    expect(t.sent).toHaveLength(1);
    expect((await t.phone.call<{ limits: Record<string, { not_ready_until?: number }> }>("ai.limits", { fresh: true })).limits.codex?.not_ready_until).toBeGreaterThan(Date.now());
  });

  it("waits for a free slot, and the same tap meanwhile is the same", async () => {
    const folder = repo();
    const t = run({ open: true, max: 1 });
    const id = await t.stopped(folder);
    await t.allow(folder);
    const other = (await t.studio.call<{ session_id: string }>("session.create", { workspace: folder })).session_id;
    await t.studio.call("session.prompt", { session_id: other, text: "long", cli: "codex" });
    await t.tap(id);
    expect(await failed(t.tap(id))).toBe("ok");
    expect(await t.picks()).toEqual([]);
    expect(t.sent).toHaveLength(2);
    await t.studio.call("session.abort", { session_id: other });
    await vi.waitFor(() => expect(t.sent).toHaveLength(3), { timeout: 5000 });
    await t.quiet();
    expect(t.sent[2]).toMatchObject({ cli: "codex" });
    expect(await t.picks()).toEqual([{ session_id: id, cli: "codex", request: uuid(1) }]);
  });

  it("the core died around the message: what is in the chat decides, and a new tap does not send it twice", async () => {
    const folder = repo();
    const first = run();
    const id = await first.stopped(folder);
    await first.allow(folder);
    const file = path.join(first.dataDir, "phone-picks.json");
    await first.core.sessions.shutdown();
    // Before the message was written.
    writeFileSync(file, JSON.stringify({ [id]: { cli: "codex", request: uuid(1) } }));
    const second = run({ dataDir: first.dataDir });
    expect(await second.picks()).toEqual([]);
    expect(await second.waits()).toEqual([id]);
    await second.tap(id);
    await second.quiet();
    expect(second.sent.map((s) => s.cli)).toEqual(["codex"]);
    await second.core.sessions.shutdown();
    // After it, but before the pick was marked.
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ [id]: { cli: "codex", request: uuid(1), sure: true } });
    writeFileSync(file, JSON.stringify({ [id]: { cli: "codex", request: uuid(1) } }));
    const third = run({ dataDir: first.dataDir });
    expect(await third.picks()).toEqual([{ session_id: id, cli: "codex", request: uuid(1) }]);
    expect(await failed(third.tap(id))).toBe("ok");
    expect(third.sent).toEqual([]);
  });

  it("back to the AI that answered last and is still open: Studio follows there too", async () => {
    const folder = repo();
    const t = run({ agyOut: true });
    await t.studio.call("job.list");
    const { session_id: id } = await t.studio.call<{ session_id: string }>("session.create", { workspace: folder, cli: "codex", backend: "codex" });
    await t.studio.call("session.prompt", { session_id: id, text: "first", cli: "codex" });
    await t.quiet();
    await t.studio.call("session.turn_defaults", { session_id: id, cli: "agy" });
    await t.studio.call("session.prompt", { session_id: id, text: "second", cli: "agy" });
    await vi.waitFor(async () => expect(await t.waits()).toEqual([id]), { timeout: 5000 });
    await t.quiet();
    await t.allow(folder);
    // Today a start that fails ends the quick way a message can go out (`startTurn` → `quick`); the pick must not depend on that.
    (t.core.sessions as unknown as { sessions: Map<string, { inSync?: boolean }> }).sessions.get(id)!.inSync = true;
    await t.tap(id);
    await t.quiet();
    expect(t.sent.map((s) => s.cli)).toEqual(["codex", "codex"]);
    expect(await t.picks()).toEqual([{ session_id: id, cli: "codex", request: uuid(1) }]);
    expect((await t.next(id)).cli).toBe("codex");
    expect(t.studio.events.some((e) => e.event.type === "phone_pick")).toBe(true);
  });

  it("a tap that was carried out is answered as such, also when its AI cannot be used any more", async () => {
    const folder = repo();
    const t = run();
    const id = await t.stopped(folder);
    await t.allow(folder);
    const first = await t.tap(id);
    await t.quiet();
    const list = vi.spyOn(t.core.sessions, "aiList").mockResolvedValue({ ais: [], default: "claude" } as never);
    expect(await t.tap(id)).toEqual(first);
    list.mockRestore();
  });

  it("a tap in line that is stopped leaves nothing that holds Studio's own choice back", async () => {
    const folder = repo();
    const t = run({ open: true, max: 1 });
    const id = await t.stopped(folder);
    await t.allow(folder);
    await t.core.sessions.picks.begin(id, { cli: "agy", request: uuid(7) });
    t.core.sessions.picks.said(id, { request: uuid(7) });
    const other = (await t.studio.call<{ session_id: string }>("session.create", { workspace: folder })).session_id;
    await t.studio.call("session.prompt", { session_id: other, text: "long", cli: "codex" });
    await t.tap(id);
    await t.studio.call("session.abort", { session_id: id });
    await t.quiet();
    expect(await t.picks()).toEqual([{ session_id: id, cli: "agy", request: uuid(7) }]);
    await t.studio.call("session.pick_taken", { session_id: id, request: uuid(7) });
    expect(await t.picks()).toEqual([]);
    await t.studio.call("session.turn_defaults", { session_id: id, cli: "claude" });
    expect((await t.next(id)).cli).toBe("claude");
  });

  it.each(["session.abort", "core.stop_all"])("a tap in line that %s ended does not go out when the phone sends it again; a new tap does", async (stop) => {
    const folder = repo();
    const t = run({ open: true, max: 1 });
    const id = await t.stopped(folder);
    await t.allow(folder);
    const other = (await t.studio.call<{ session_id: string }>("session.create", { workspace: folder })).session_id;
    await t.studio.call("session.prompt", { session_id: other, text: "long", cli: "codex" });
    const first = await t.tap(id);
    await t.studio.call(stop, { session_id: id });
    if (stop === "session.abort") await t.studio.call("session.abort", { session_id: other });
    await t.quiet();
    expect(await t.tap(id)).toEqual(first);
    await t.quiet();
    expect(t.sent).toHaveLength(2);
    expect(await t.waits()).toEqual([id]);
    await t.tap(id, 2);
    await t.quiet();
    expect(t.sent).toHaveLength(3);
  });

  it("a project that was taken off the list: also a tap that was carried out hears no more of it", async () => {
    const folder = repo();
    const t = run();
    const id = await t.stopped(folder);
    await t.allow(folder);
    await t.tap(id);
    await t.studio.call("phone.set", { remove: (await t.phone.call<{ projects: Array<{ id: string }> }>("job.projects")).projects[0]!.id });
    expect(await failed(t.tap(id))).toBe("not_allowed");
    expect(t.sent).toHaveLength(2);
  });

  it("is for the phone alone; taking the pick is for Studio alone", async () => {
    const t = run();
    expect(await failed(t.studio.call("session.go_on_with", { session_id: "x", cli: "codex", request_id: uuid(1) }))).toContain("for the phone");
    expect(await failed(t.phone.call("session.pick_taken", { session_id: "x", request: uuid(1) }))).not.toBe("ok");
  });
});

/** One slot, which another chat has: the tap stands in line. `free` ends that other turn. */
describe("a tap in line, and the phone lost its rights meanwhile (T-429)", () => {
  async function inLine(max = 1) {
    const folder = repo();
    const t = run({ open: true, max });
    const id = await t.stopped(folder);
    await t.allow(folder);
    const others: string[] = [];
    for (let i = 0; i < max; i++) {
      const { session_id } = await t.studio.call<{ session_id: string }>("session.create", { workspace: folder });
      await t.studio.call("session.prompt", { session_id, text: "long", cli: "codex" });
      others.push(session_id);
    }
    await t.tap(id);
    const before = t.sent.length;
    const free = async (i = 0) => {
      await t.studio.call("session.abort", { session_id: others[i] });
      await t.quiet();
    };
    const errors = () => t.phone.events.flatMap((e) => (e.session_id === id && e.event.type === "error" ? [(e.event.error as { code?: string } | undefined)?.code] : []));
    /** Nothing went out, and the chat is as it was before the tap. */
    const refused = async (why: string) => {
      await vi.waitFor(() => expect(errors()).toEqual([why]), { timeout: 5000 });
      await t.quiet();
      expect(t.sent).toHaveLength(before);
      expect(await t.waits()).toEqual([id]);
      expect(await t.picks()).toEqual([]);
      expect(await t.next(id)).toMatchObject({ cli: "claude" });
      expect(await t.said(id)).toHaveLength(1);
    };
    const o = (t.core.sessions as unknown as { o: { phoneMayWrite: () => Promise<boolean> } }).o;
    return { ...t, id, folder, others, before, free, errors, refused, o };
  }
  const project = async (t: { phone: { call: <T>(m: string) => Promise<T> } }) => (await t.phone.call<{ projects: Array<{ id: string }> }>("job.projects")).projects[0]!.id;

  it.each<[string, (t: Awaited<ReturnType<typeof inLine>>) => Promise<unknown>, (t: Awaited<ReturnType<typeof inLine>>) => Promise<unknown>]>([
    ["chats_off", (t) => t.studio.call("phone.set", { chats: false }), (t) => t.studio.call("phone.set", { chats: true })],
    ["chat_bypass", (t) => t.studio.call("session.set_permission", { session_id: t.id, permission: "bypass" }), (t) => t.studio.call("session.set_permission", { session_id: t.id, permission: "auto" })],
    ["not_allowed", async (t) => t.studio.call("phone.set", { remove: await project(t) }), (t) => t.allow(t.folder)],
  ])("%s: it does not go out when its turn comes; a new tap does once the right is back", async (why, take, give) => {
    const t = await inLine();
    await take(t);
    expect(t.errors()).toEqual([]);
    await t.free();
    await t.refused(why);
    await give(t);
    await t.tap(t.id); // the same one is over
    await t.quiet();
    expect(t.sent).toHaveLength(t.before);
    await t.tap(t.id, 2);
    await vi.waitFor(() => expect(t.sent).toHaveLength(t.before + 1), { timeout: 5000 });
  });

  it("goes out as before when nothing was taken away, asked once, also with more than one slot", async () => {
    const t = await inLine(2);
    const ask = vi.fn(async () => true);
    t.o.phoneMayWrite = ask;
    await t.free(0);
    await t.free(1);
    await vi.waitFor(() => expect(t.sent).toHaveLength(t.before + 1), { timeout: 5000 });
    await t.quiet();
    expect([ask.mock.calls.length, t.sent.length, t.errors()]).toEqual([1, t.before + 1, []]);
  });

  it("the phone is thrown out: it ends at once, and does not come back with the next phone", async () => {
    const t = await inLine();
    await t.core.sessions.phoneIsOut();
    await t.refused("phone_out");
    await t.free();
    expect(t.sent).toHaveLength(t.before);
  });

  it("Remote control goes off: also what the phone started while it was being cut off", async () => {
    const t = await inLine();
    vi.spyOn(t.core.sessions, "phoneIsOut").mockImplementationOnce(async () => undefined); // the tap came right after this one
    await t.studio.call("remote.set", { enabled: false });
    await t.refused("phone_out");
  });

  it("the phone is thrown out while the chat is still on its way into the line", async () => {
    const t = await inLine();
    await t.studio.call("session.abort", { session_id: t.id });
    let go!: () => void;
    const list = t.core.sessions.aiList.bind(t.core.sessions);
    const slow = vi.spyOn(t.core.sessions, "aiList").mockImplementation(async () => (await new Promise<void>((r) => (go = r)), list()));
    const tap = failed(t.tap(t.id, 2));
    await vi.waitFor(() => expect(go).toBeDefined());
    await t.core.sessions.phoneIsOut();
    go();
    expect(await tap).toBe("phone_out");
    slow.mockRestore();
    await t.free();
    expect(t.sent).toHaveLength(t.before);
    expect(await t.waits()).toEqual([t.id]);
  });

  it.each(["session.abort", "core.stop_all", "session.close", "phoneIsOut"])("%s while it is being asked: it does not go out, and the slot is free again", async (stop) => {
    const t = await inLine();
    let go!: (v: boolean) => void;
    t.o.phoneMayWrite = () => new Promise((r) => (go = r));
    await t.free();
    await vi.waitFor(() => expect(go).toBeDefined());
    const next = (await t.studio.call<{ session_id: string }>("session.create", { workspace: t.folder })).session_id;
    await t.studio.call("session.prompt", { session_id: next, text: "mine", cli: "codex" });
    expect(t.sent).toHaveLength(t.before); // the slot is taken while it is asked
    if (stop === "phoneIsOut") await t.core.sessions.phoneIsOut();
    else await t.studio.call(stop, { session_id: t.id });
    go(true);
    await t.quiet();
    expect(t.sent.slice(t.before).map((s) => s.text)).toEqual(stop === "core.stop_all" ? [] : ["mine"]);
    if (stop === "core.stop_all") {
      await t.studio.call("session.prompt", { session_id: next, text: "mine", cli: "codex" });
      await vi.waitFor(() => expect(t.sent.slice(t.before).map((s) => s.text)).toEqual(["mine"]), { timeout: 5000 });
    }
  });

  it("no answer in time is a no, and the slot goes to the next", async () => {
    const t = await inLine();
    (t.core.sessions as unknown as { line: { askMs: number } }).line.askMs = 50;
    t.o.phoneMayWrite = () => new Promise(() => undefined);
    const next = (await t.studio.call<{ session_id: string }>("session.create", { workspace: t.folder })).session_id;
    await t.studio.call("session.prompt", { session_id: next, text: "mine", cli: "codex" });
    await t.free();
    await vi.waitFor(() => expect(t.errors()).toEqual(["phone_unchecked"]), { timeout: 5000 });
    await vi.waitFor(() => expect(t.sent.slice(t.before).map((s) => s.text)).toEqual(["mine"]), { timeout: 5000 });
  });

  it("messages behind it are held as the phone's, not as after a failed turn", async () => {
    const t = await inLine();
    await t.phone.call("session.prompt", { session_id: t.id, text: "and then this", request_id: uuid(5) });
    await t.studio.call("phone.set", { chats: false });
    await t.free();
    await t.refused("chats_off");
    expect((await t.phone.call<{ waiting: Array<{ held?: { why: string } }> }>("session.history", { session_id: t.id })).waiting).toMatchObject([{ held: { why: "off" } }]);
  });
});

describe("the phone is thrown out while its call is on its way, and a slot is free", () => {
  it("another AI: refused, the chat is as it was, also one that was closed", async () => {
    const folder = repo();
    const t = run();
    const id = await t.stopped(folder);
    await t.allow(folder);
    await t.studio.call("session.close", { session_id: id });
    let go!: () => void;
    const list = t.core.sessions.aiList.bind(t.core.sessions);
    vi.spyOn(t.core.sessions, "aiList").mockImplementationOnce(async () => (await new Promise<void>((r) => (go = r)), list()));
    const tap = failed(t.tap(id));
    await vi.waitFor(() => expect(go).toBeDefined());
    await t.core.sessions.phoneIsOut();
    go();
    expect(await tap).toBe("phone_out");
    await t.quiet();
    expect(t.sent).toHaveLength(1);
    expect(await t.waits()).toEqual([id]);
    expect(await t.picks()).toEqual([]);
    expect(await failed(t.tap(id, 2))).toBe("ok");
  });

  it.each([["a message waits, held", undefined], ["a quick reply is refused", "offer"]])("%s", async (_, reply_to) => {
    const folder = repo();
    const t = run();
    const { session_id: id } = await t.studio.call<{ session_id: string }>("session.create", { workspace: folder, cli: "codex", backend: "codex" });
    await t.studio.call("session.prompt", { session_id: id, text: "first", cli: "codex" });
    await t.quiet();
    let go!: () => void;
    const s = t.core.sessions as unknown as { chatRecords: (s: unknown) => Promise<unknown>; sessions: Map<string, { offer?: unknown }> };
    s.sessions.get(id)!.offer = { id: "offer", items: ["mine"] };
    const read = s.chatRecords.bind(s);
    vi.spyOn(s, "chatRecords").mockImplementationOnce(async (x) => (await new Promise<void>((r) => (go = r)), read(x)));
    const sent = failed(t.phone.call("session.prompt", { session_id: id, text: "mine", request_id: uuid(3), ...(reply_to ? { reply_to } : {}) }));
    await vi.waitFor(() => expect(go).toBeDefined());
    await t.core.sessions.phoneIsOut();
    go();
    expect(await sent).toBe(reply_to ? "phone_out" : "ok");
    await t.quiet();
    expect(t.sent).toHaveLength(1);
    const { waiting } = await t.phone.call<{ waiting: unknown[] }>("session.history", { session_id: id });
    expect(waiting).toMatchObject(reply_to ? [] : [{ text: "mine", held: { why: "off" } }]);
  });

  /** Holds the next call of a private method until `go`. */
  const pause = (t: ReturnType<typeof run>, method: "rulesFor" | "reopenForPhone") => {
    const s = t.core.sessions as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    const real = s[method]!.bind(s);
    let go: (() => void) | undefined;
    vi.spyOn(s, method).mockImplementationOnce(async (...a) => (await new Promise<void>((r) => (go = r)), real(...a)));
    return async () => {
      await vi.waitFor(() => expect(go).toBeDefined(), { timeout: 5000 });
      await t.core.sessions.phoneIsOut();
      go!();
    };
  };

  it("another AI, in the last moment before the turn starts", async () => {
    const folder = repo();
    const t = run();
    const id = await t.stopped(folder);
    await t.allow(folder);
    const out = pause(t, "rulesFor");
    const tap = failed(t.tap(id));
    await out();
    expect(await tap).toBe("phone_out");
    await t.quiet();
    expect([t.sent.length, await t.waits(), await t.picks()]).toEqual([1, [id], []]);
  });

  it.each(["in the last moment", "sent again", "Send now"])("a message held since its chat was closed, %s: it stays", async (how) => {
    const folder = repo();
    const t = run({ open: true });
    await t.studio.call("job.list");
    await t.allow(folder);
    const { session_id: id } = await t.studio.call<{ session_id: string }>("session.create", { workspace: folder, cli: "codex", backend: "codex" });
    await t.studio.call("session.prompt", { session_id: id, text: "first", cli: "codex" });
    const say = () => t.phone.call("session.prompt", { session_id: id, text: "mine", request_id: uuid(3) });
    await say();
    await t.studio.call("session.close", { session_id: id });
    await t.quiet();
    // Open again, or the pause would come while it is being opened.
    if (how === "in the last moment") await t.studio.call("session.create", { workspace: folder, reopen_session_id: id });
    const out = pause(t, how === "in the last moment" ? "rulesFor" : "reopenForPhone");
    const sent = failed(how === "Send now" ? t.phone.call("session.waiting_send", { session_id: id, id: uuid(3) }) : say());
    await out();
    expect(await sent).toBe("phone_out");
    await t.quiet();
    expect(t.sent).toHaveLength(1);
    expect((await t.phone.call<{ waiting: unknown[] }>("session.history", { session_id: id })).waiting).toMatchObject([{ text: "mine", held: { why: how === "in the last moment" ? "off" : "closed" } }]);
  });

  it.each<[string, string]>([["session.new", "phone_out"], ["session.prompt", "ok"], ["a quick reply", "phone_out"], ["session.waiting_send", "phone_out"], ["session.go_on_with", "phone_out"]])("%s, right after it came in, before anything was looked at", async (what, answer) => {
    const folder = repo();
    const t = run();
    const id = await t.stopped(folder);
    await t.allow(folder);
    const project = (await t.phone.call<{ projects: Array<{ id: string }> }>("job.projects")).projects[0]!.id;
    const s = t.core.sessions as unknown as { sessions: Map<string, { offer?: unknown }> };
    s.sessions.get(id)!.offer = { id: "offer", items: ["mine"] };
    if (what === "session.waiting_send") {
      await t.studio.call("session.close", { session_id: id });
      await t.core.sessions.waiting.add(id, uuid(3), "mine", []);
      t.core.sessions.waiting.hold(id, "closed");
    }
    const chats = (await t.studio.call<{ sessions: unknown[] }>("session.list")).sessions.length;
    let go: (() => void) | undefined;
    vi.spyOn(PhoneSettings.prototype, "chats").mockImplementationOnce(() => new Promise((r) => (go = () => r(true))));
    const say = { session_id: id, text: "mine", request_id: uuid(3) };
    const calls: Record<string, () => Promise<unknown>> = {
      "session.new": () => t.phone.call("session.new", { project, text: "mine", request_id: uuid(3) }),
      "session.prompt": () => t.phone.call("session.prompt", say),
      "a quick reply": () => t.phone.call("session.prompt", { ...say, reply_to: "offer" }),
      "session.waiting_send": () => t.phone.call("session.waiting_send", { session_id: id, id: uuid(3) }),
      "session.go_on_with": () => t.tap(id),
    };
    const got = failed(calls[what]!());
    await vi.waitFor(() => expect(go).toBeDefined());
    await t.core.sessions.phoneIsOut();
    go!();
    expect(await got).toBe(answer);
    await t.quiet();
    expect(t.sent).toHaveLength(1);
    expect((await t.studio.call<{ sessions: unknown[] }>("session.list")).sessions).toHaveLength(chats); // no new chat either
  });
});
