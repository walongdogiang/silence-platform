// An account per chat (T-418.2). The AIs are stand-ins and no login is read; the last test opens the real adapters up to the process they would start.
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ClaudeHomes } from "../accounts/claudeHome.js";
import { CodexHomes } from "../accounts/codexHome.js";
import { ClaudeSlot, CodexSlot, type CredentialSlot } from "../accounts/slots.js";
import { Vault } from "../accounts/vault.js";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { type Backend, type BackendHooks, LoginNeeded, OutOfQuota, type StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import type { ClientEvent } from "./manager.js";

const spawned = vi.hoisted(() => ({ claude: [] as Array<{ dir?: string; args?: unknown }>, codex: [] as Array<string | undefined> }));
vi.mock("@anthropic-ai/claude-agent-sdk", async (load) => ({
  ...(await load<object>()),
  query: ({ options }: { options: { env: NodeJS.ProcessEnv; extraArgs: object } }) => {
    spawned.claude.push({ dir: options.env.CLAUDE_CONFIG_DIR, args: options.extraArgs });
    return { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }), close: () => {}, interrupt: async () => {} };
  },
}));
vi.mock("../backends/codex/index.js", async (load) => ({
  ...(await load<object>()),
  defaultSpawn: (env: NodeJS.ProcessEnv) => {
    spawned.codex.push(env.CODEX_HOME);
    throw new Error("no Codex in tests");
  },
}));

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

interface Started {
  opts: StartOptions;
  hooks: BackendHooks;
  closed: boolean;
  /** Got a message. */
  asked?: boolean;
  /** Ends the turn that runs. */
  answer: () => void;
}

/** A slot whose accounts have folders of their own, as Claude's and Codex's; `used` = the one in use. */
class FolderSlot implements CredentialSlot {
  readonly unsupported = null;
  used: Buffer | null = null;
  /** Who the terminal is; without it nobody can say. */
  sharedKey?: () => Promise<string | undefined>;
  /** Neither the terminal nor an account that can be read. */
  broken = false;
  dropped: string[] = [];
  sharedWho?: () => Promise<{ email?: string; signedOut?: boolean }>;
  profile?: NonNullable<CredentialSlot["profile"]>;
  constructor(readonly cli: string) {}
  async newFolder() {
    return { dir: tmp("ca-new-"), drop: async () => {} };
  }
  async dropFolder(folder: string) {
    this.dropped.push(folder);
  }
  async read() {
    return this.used;
  }
  async write(data: Buffer) {
    this.used = data;
    this.broken = false;
  }
  async usesShared() {
    return this.used === null && !this.broken;
  }
  async useShared() {
    this.used = null;
  }
  identity(data: Buffer) {
    return JSON.parse(data.toString()) as { key: string; folder: string };
  }
}

/** What `setup` takes from a core that ended. */
type Again = { dataDir: string; vault: Vault; slots?: Record<"codex" | "claude", FolderSlot> };

function setup(o: Partial<Again> & { now?: number } = {}) {
  let now = o.now ?? Date.now();
  let timers: Array<{ at: number; fn: () => void }> = [];
  const starts: Record<"codex" | "claude", Started[]> = { codex: [], claude: [] };
  /** `slow`: turns wait for `answer`; `opening`: starts wait for it. */
  const ctl: { slow?: boolean; opening?: Promise<void> | undefined; fail?: (cli: string) => Error | undefined } = {};
  const ai = (cli: "codex" | "claude"): Backend => ({
    info: fakeInfo(cli),
    start: async (opts, hooks) => {
      await ctl.opening;
      const bad = ctl.fail?.(cli);
      if (bad) throw bad;
      const st: Started = { opts, hooks, closed: false, answer: () => {} };
      starts[cli].push(st);
      const session = opts.resume && !opts.resume.fork ? opts.resume.backendSessionId : `${cli}-s${starts[cli].length}`;
      return {
        send: async () => {
          if (st.closed) throw new Error("sent to a closed AI");
          st.asked = true;
          st.answer = () => {
            hooks.emit({ type: "ready", backendSessionId: session, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
            hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text: "ok" }], messageId: "m" });
            hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
          };
          if (!ctl.slow) setTimeout(st.answer, 1);
        },
        interrupt: async () => {},
        close: async () => void (st.closed = true),
      };
    },
  });
  const vault = o.vault ?? new Vault();
  if (!o.vault) vault.setKey(randomBytes(32));
  const dataDir = o.dataDir ?? tmp("ca-data-");
  const slots = o.slots ?? { codex: new FolderSlot("codex"), claude: new FolderSlot("claude") };
  const core = createCoreWithSessions({
    host: "test", dataDir, home: tmp("ca-home-"), vault,
    accounts: { slots, gate: { graceMs: 100, settleMs: 0 }, killTree: async () => {} },
    sessions: { backends: { codex: ai("codex"), claude: ai("claude") }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("ca-claude-"),
      limitClock: { now: () => now, after: (ms, fn) => { const t = { at: now + ms, fn }; timers.push(t); return () => void (timers = timers.filter((x) => x !== t)); } } },
  });
  const connect = (origin?: "remote") => {
    const [a, b] = memoryPair();
    core.server.attach(a, origin ? { origin } : {});
    return new RpcClient(b);
  };
  const client = connect();
  const events: Array<{ sid: string; ev: ClientEvent }> = [];
  client.onNotification((m, p) => {
    if (m === "session.event") events.push({ sid: (p as { session_id: string }).session_id, ev: (p as { event: ClientEvent }).event });
  });
  const dones = (sid: string) => events.filter((e) => e.sid === sid && e.ev.type === "done").length;
  const send = async (sid: string, cli = "codex") => void (await client.call("session.prompt", { session_id: sid, text: "hi", cli }));
  const turn = async (sid: string, cli = "codex") => {
    const n = dones(sid);
    await send(sid, cli);
    await vi.waitFor(() => expect(dones(sid)).toBe(n + 1));
    await core.sessions.settle();
  };
  const store = core.accounts["o"].store;
  const save = async (name: string, cli = "codex", folder = `f-${name}`) => (await store.put(cli, { key: `${cli}:${name}`, folder }, Buffer.from(JSON.stringify({ key: `${cli}:${name}`, folder })))).id;
  /** The clock jumps, and what was due has reached its AI or was turned off. */
  const go = async (to: number) => {
    now = to;
    for (let due; (due = timers.find((x) => x.at <= now)); ) {
      timers = timers.filter((x) => x !== due);
      due.fn();
    }
    const waits = (core.sessions.limits as unknown as { waits: Map<string, { sending?: true }> }).waits;
    for (let still = 0; still < 3; ) {
      await core.sessions.limits.settle();
      await core.sessions.settle();
      await new Promise((r) => setTimeout(r, 15));
      still = [...waits.values()].some((w) => w.sending) ? 0 : still + 1;
    }
  };
  /** The turn of `sid` stops at the limit of its account. */
  const runOut = async (sid: string, resetsAt: number | undefined, cli: "codex" | "claude" = "codex") => {
    const [n, slow] = [dones(sid), ctl.slow];
    ctl.slow = true;
    await send(sid, cli);
    const { hooks } = await vi.waitFor(() => {
      const st = starts[cli].find((x) => x.opts.sessionId === sid && x.asked && !x.closed);
      expect(st).toBeDefined();
      st!.asked = false;
      return st!;
    });
    hooks.emit({ type: "ready", backendSessionId: `${cli}-${sid}`, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
    hooks.emit({ type: "quota", status: "exhausted", ...(resetsAt ? { resetsAt } : {}) });
    hooks.emit({ type: "turn.end", stop: "quota", durationMs: 1 });
    await vi.waitFor(() => expect(dones(sid)).toBe(n + 1));
    ctl.slow = slow ?? false;
    await core.sessions.settle();
    await core.sessions.limits.settle();
  };
  return {
    go, runOut, dones, limits: core.sessions.limits,
    waitOf: (sid: string) => core.sessions.limits.shown(sid),
    use: (id: string, cli = "codex") => client.call("accounts.switch", { cli, id }),
    told: () => client.call<{ limits: Record<string, object>; accounts: Record<string, Record<string, object>>; in_use: Record<string, string> }>("ai.limits"),
    core, client, connect, events, starts, ctl, slots, store, dataDir, vault, save, send, turn,
    open: async (more: object = {}) => (await client.call<{ session_id: string }>("session.create", { workspace: tmp("ca-ws-"), backend: "codex", ...more })).session_id,
    pick: (sid: string, id: string, more: object = {}) => client.call("session.set_account", { session_id: sid, id, ...more }),
    remove: (id: string, cli = "codex") => client.call("accounts.remove", { cli, id }),
    errors: (sid: string) => events.flatMap((e) => (e.sid === sid && e.ev.type === "error" ? [e.ev as { code?: string; message: string }] : [])),
    log: (sid: string) => core.sessions["o"].chats.file(sid),
  };
}

describe("an account per chat (T-418.2)", () => {
  it.each(["codex", "claude"] as const)("two chats of %s run at once on two accounts, and a change stops neither the other chat nor the session", async (cli) => {
    const t = setup();
    const [a, b] = [await t.save("a", cli), await t.save("b", cli)];
    const [one, two] = [await t.open({ backend: cli }), await t.open({ backend: cli })];
    await t.turn(one, cli);
    await t.pick(one, a);
    await t.pick(two, b);
    t.ctl.slow = true;
    await t.send(one, cli);
    await t.send(two, cli);
    await vi.waitFor(() => expect(t.starts[cli]).toHaveLength(4));
    const [first, , forOne, forTwo] = t.starts[cli];
    expect([forOne!.opts.account, forTwo!.opts.account]).toEqual([a, b]);
    expect(forOne!.opts.resume).toMatchObject({ backendSessionId: `${cli}-s1`, fork: false });
    expect(first!.closed).toBe(true);
    await vi.waitFor(() => expect(t.core.sessions.cliBusy(cli)).toBe(2));
    // The running one is refused, the other one's change leaves it alone.
    await expect(t.pick(one, b)).rejects.toThrow(/already running/);
    forTwo!.answer();
    await vi.waitFor(() => expect(t.core.sessions.cliBusy(cli)).toBe(1));
    await t.pick(two, a);
    expect([forOne!.closed, forTwo!.closed]).toEqual([false, true]);
    forOne!.answer();
    await vi.waitFor(() => expect(t.core.sessions.cliBusy(cli)).toBe(0));
  });

  it("a chat without a choice goes by the account in use; one with a choice keeps it", async () => {
    const t = setup();
    const [a, b] = [await t.save("a"), await t.save("b")];
    const [free, own] = [await t.open(), await t.open()];
    await t.pick(own, a);
    await t.client.call("accounts.switch", { cli: "codex", id: b });
    await t.turn(free);
    await t.turn(own);
    expect(t.starts.codex.slice(2).map((s) => s.opts.account)).toEqual([undefined, a]);
  });

  it("the AI can ask which account it runs on, and hears of a change", async () => {
    const t = setup();
    const save = async (name: string) => (await t.store.put("codex", { key: `codex:${name}`, folder: name, email: `${name}@x.test` }, Buffer.from(JSON.stringify({ key: `codex:${name}`, folder: name })))).id;
    const [a, b] = [await save("a"), await save("b")];
    t.slots.codex.sharedWho = async () => ({ email: "terminal@x.test" });
    const sid = await t.open();
    const asked = async () => (await t.starts.codex.at(-1)!.opts.coreTools!.find((x) => x.name === "current_account")!.run({})).text;
    await t.turn(sid);
    expect(await asked()).toMatch(/terminal@x\.test.*terminal's own login/);
    await t.client.call("accounts.switch", { cli: "codex", id: b });
    await t.turn(sid);
    expect(await asked()).toContain("b@x.test");
    await t.pick(sid, a);
    await t.turn(sid);
    expect(await asked()).toContain("a@x.test");
    t.slots.codex.sharedWho = async () => ({ signedOut: true });
    await t.pick(sid, "shared");
    expect(await asked()).toMatch(/signed out/);
    t.slots.codex.sharedWho = async () => Promise.reject(new Error("no"));
    expect(await asked()).toMatch(/cannot tell/);
  });

  it("the AI of any chat hears of every account of every AI (T-438)", async () => {
    const t = setup();
    const a = await t.save("a");
    t.slots.codex.sharedWho = async () => ({ email: "terminal@x.test" });
    t.slots.claude.sharedWho = async () => ({ email: "claude@x.test" });
    t.slots.claude.profile = async () => ({ email: "claude@x.test", plan: "Claude Pro" });
    const sid = await t.open();
    await t.pick(sid, a);
    await t.turn(sid);
    t.starts.codex.at(-1)!.hooks.emit({ type: "quota", status: "ok", utilization: 0.4, windows: [{ name: "5h", used: 0.4, resetsAt: Date.now() + 3600_000 }] });
    const { text } = await t.starts.codex.at(-1)!.opts.coreTools!.find((x) => x.name === "current_account")!.run({});
    expect(text).toMatch(/claude@x\.test.*\n.*Claude Pro/);
    expect(text).toMatch(/terminal@x\.test.*in use for chats without/);
    expect(text).toMatch(/this chat runs on it.*\n.*\n.*5-hour limit 40% used/);
    expect(text).not.toContain(a);
  });

  it("the same account by name: written down, its process goes on", async () => {
    const t = setup();
    const sid = await t.open();
    await t.turn(sid);
    await t.pick(sid, "shared");
    await t.turn(sid);
    expect(t.starts.codex).toHaveLength(1);
    await t.pick(sid, await t.save("a"));
    await t.turn(sid);
    expect(t.starts.codex.at(-1)!.opts.account).toBeDefined();
  });

  it("to another account and back before the next message: the closed AI is not used again", async () => {
    const t = setup();
    const [a, b] = [await t.save("a"), await t.save("b")];
    const sid = await t.open();
    await t.pick(sid, a);
    await t.turn(sid);
    await t.pick(sid, b);
    await t.pick(sid, a);
    await t.turn(sid);
    expect(t.errors(sid)).toEqual([]);
    expect(t.starts.codex.at(-1)).toMatchObject({ closed: false, opts: { account: a, resume: { fork: false } } });
  });

  it("a cache lost to a switch in Settings stays lost when the chat takes that account by name", async () => {
    const t = setup();
    const sid = await t.open();
    await t.turn(sid);
    const s = t.core.sessions["sessions"].get(sid)!;
    s.cache = { turn: 1, cli: "codex", at: Date.now(), read: 1, total: 2, model: "" };
    const lost = () => t.core.sessions["cacheOf"]([], "codex", s).cache?.lost;
    const b = await t.save("b");
    await new Promise((r) => setTimeout(r, 5));
    await t.client.call("accounts.switch", { cli: "codex", id: b });
    expect(lost()).toBe("account");
    await t.pick(sid, b);
    expect(lost()).toBe("account");
  });

  it("kept after a restart, through a rewind, and in a copy", async () => {
    const t = setup();
    const [a, c] = [await t.save("a"), await t.save("c", "claude")];
    const sid = await t.open();
    await t.turn(sid);
    await t.pick(sid, a);
    await t.pick(sid, c, { cli: "claude" });
    await t.turn(sid);
    await t.client.call("session.rewind", { session_id: sid, keep_user_turns: 0, conversation: true, code: false });
    await t.turn(sid);
    const { session_id: copy } = await t.client.call<{ session_id: string }>("session.fork", { session_id: sid });
    expect(t.starts.codex.at(-1)!.opts.account).toBe(a);

    const later = setup({ dataDir: t.dataDir, vault: t.vault });
    for (const id of [sid, copy]) {
      await later.client.call("session.create", { workspace: "x", reopen_session_id: id });
      await later.turn(id);
      expect(later.starts.codex.at(-1)!.opts.account).toBe(a);
      await later.turn(id, "claude");
      expect(later.starts.claude.at(-1)!.opts.account).toBe(c);
    }
    // No email in a file that other AIs are sent to.
    expect(JSON.stringify(await t.core.sessions["o"].chats.read(sid))).not.toContain("codex:a");
  });

  it("a chat whose file cannot be read is not opened on some other account", async () => {
    const t = setup();
    const sid = await t.open();
    await t.pick(sid, await t.save("a"));
    await t.core.sessions.settle();
    appendFileSync(t.log(sid), "broken\n{}\n");
    const later = setup({ dataDir: t.dataDir, vault: t.vault });
    await expect(later.client.call("session.create", { workspace: "x", reopen_session_id: sid })).rejects.toThrow();
    expect(later.starts.codex).toEqual([]);
  });

  it("a choice that cannot be written down changes nothing", async () => {
    const t = setup();
    const sid = await t.open();
    await t.turn(sid);
    const a = await t.save("a");
    const write = vi.spyOn(t.core.sessions["o"].chats, "append").mockRejectedValueOnce(new Error("disk full"));
    await expect(t.pick(sid, a)).rejects.toThrow(/disk full/);
    write.mockRestore();
    await t.turn(sid);
    expect(t.starts.codex.map((s) => [s.opts.account, s.closed])).toEqual([[undefined, false]]);
  });

  it("commands in the background: refused until the user says so", async () => {
    const t = setup();
    const sid = await t.open();
    await t.turn(sid);
    t.starts.codex[0]!.hooks.emit({ type: "background", running: [{ id: "1", title: "dev server" }] } as never);
    const a = await t.save("a");
    await expect(t.pick(sid, a)).rejects.toMatchObject({ data: { code: "background", count: 1 } });
    expect(t.starts.codex[0]!.closed).toBe(false);
    await t.pick(sid, a, { force: true });
    expect(t.starts.codex[0]!.closed).toBe(true);
  });

  it("refuses an unknown account, and a remote client", async () => {
    const t = setup();
    const sid = await t.open();
    await expect(t.pick(sid, "nope")).rejects.toMatchObject({ data: { code: "not_found" } });
    await expect(t.pick(sid, "shared", { cli: "agy" })).rejects.toMatchObject({ data: { code: "unsupported" } });
    await expect(t.connect("remote").call("session.set_account", { session_id: sid, id: "shared" })).rejects.toThrow(/local clients only/);
  });

  it("helpers: the chat's own AI on the chat's account, another AI on the one in use", async () => {
    const t = setup();
    const [a, c] = [await t.save("a"), await t.save("c", "claude")];
    const sid = await t.open();
    await t.pick(sid, a);
    await t.pick(sid, c, { cli: "claude" });
    t.ctl.slow = true;
    const s = t.core.sessions["sessions"].get(sid)!;
    const run = (cli: string) => t.core.sessions["side"].runSide(s, { cli, id: `x-${cli}`, prompt: "p", systemAppend: "", maxTurns: 1, decide: async () => ({ action: "allow" }), taint: () => {} });
    const both = [run("codex"), run("claude")];
    await vi.waitFor(() => expect([t.starts.codex.length, t.starts.claude.length]).toEqual([2, 1]));
    expect([t.starts.codex[1]!.opts.account, t.starts.claude[0]!.opts.account]).toEqual([a, undefined]);
    // The account it runs on cannot be removed under it.
    await expect(t.remove(a)).rejects.toMatchObject({ data: { code: "busy" } });
    await new Promise((r) => setTimeout(r, 10));
    t.starts.codex[1]!.answer();
    t.starts.claude[0]!.answer();
    await Promise.all(both);
    await vi.waitFor(() => expect(t.core.sessions.cliBusy("codex")).toBe(0));
    await t.remove(a);
  });
});

describe("removing and signing in again (T-418.2)", () => {
  it("not while a turn runs on it; then the next message fails until the user chooses another", async () => {
    const t = setup();
    const [a, b] = [await t.save("a"), await t.save("b")];
    const sid = await t.open();
    await t.pick(sid, a);
    t.ctl.slow = true;
    await t.send(sid);
    await vi.waitFor(() => expect(t.starts.codex).toHaveLength(2));
    await expect(t.remove(a)).rejects.toMatchObject({ data: { code: "busy" } });
    expect(t.slots.codex.dropped).toEqual([]);
    await vi.waitFor(() => (t.starts.codex[1]!.answer(), expect(t.core.sessions.cliBusy("codex")).toBe(0)));
    t.ctl.slow = false;
    await t.core.sessions.settle();

    await t.remove(a);
    expect(t.starts.codex[1]!.closed).toBe(true);
    expect(t.slots.codex.dropped).toEqual(["f-a"]);
    expect(await t.store.everHad("codex")).toBe(true);
    // The stand-in starts whatever it is told: what the core hands it is still the account chosen, never another.
    await t.turn(sid);
    expect(t.starts.codex.at(-1)!.opts.account).toBe(a);
    await t.pick(sid, b);
    await t.turn(sid);
    expect(t.starts.codex.at(-1)!.opts.account).toBe(b);
  });

  it("the folder goes only once a process closed just before had time to end", async () => {
    const t = setup();
    const [a, b] = [await t.save("a"), await t.save("b")];
    t.core.accounts["o"].lingerMs = { codex: 150 };
    const sid = await t.open();
    await t.pick(sid, a);
    await t.turn(sid);
    await t.pick(sid, b);
    const removing = t.remove(a);
    await vi.waitFor(async () => expect((await t.store.list("codex")).map((e) => e.id)).toEqual([b]), { interval: 5 });
    expect(t.slots.codex.dropped).toEqual([]);
    await removing;
    expect(t.slots.codex.dropped).toEqual(["f-a"]);
  });

  it("a chat that is being opened holds its account, and a change waits for it", async () => {
    const t = setup();
    const a = await t.save("a");
    const sid = await t.open();
    await t.pick(sid, a);
    const later = setup({ dataDir: t.dataDir, vault: t.vault });
    let go = () => {};
    later.ctl.opening = new Promise((r) => (go = r));
    const opening = later.client.call("session.create", { workspace: "x", reopen_session_id: sid });
    await vi.waitFor(() => expect(later.core.sessions["sessions"].has(sid)).toBe(true));
    const changing = later.pick(sid, "shared");
    await expect(later.core.sessions.accounts.set({ session_id: sid, id: "shared" }, later.core.accounts)).rejects.toThrow(/already running/);
    await expect(later.remove(a)).rejects.toMatchObject({ data: { code: "busy" } });
    go();
    await opening;
    later.ctl.opening = undefined;
    await changing;
    await later.turn(sid);
    expect(later.starts.codex.map((s) => s.opts.account)).toEqual([a, "shared"]);
  });

  it("an account on its way out is taken by no switch and no chat", async () => {
    const t = setup();
    const a = await t.save("a");
    const [own, other] = [await t.open(), await t.open()];
    await t.pick(own, a);
    let go = () => {};
    const wait = new Promise<void>((r) => (go = r));
    const closing = vi.spyOn(t.core.sessions.accounts as unknown as { close(s: unknown[]): Promise<void> }, "close").mockReturnValueOnce(wait);
    const removing = t.remove(a);
    await vi.waitFor(() => expect(closing).toHaveBeenCalled());
    await expect(t.pick(other, a)).rejects.toMatchObject({ data: { code: "busy" } });
    await expect(t.client.call("accounts.switch", { cli: "codex", id: a })).rejects.toMatchObject({ data: { code: "busy" } });
    go();
    await removing;
    expect(t.slots.codex.used).toBeNull();
  });

  it("signed in to again: an idle chat opens its AI anew, a start under way does not pass for the new one", async () => {
    const t = setup();
    const a = await t.save("a");
    const sid = await t.open();
    await t.pick(sid, a);
    await t.turn(sid);
    await t.save("a", "codex", "f-a2");
    expect(t.core.sessions.accounts.renewed("codex", a)).toBe(true); // the old folder stays for now
    await t.turn(sid);
    expect(t.starts.codex).toHaveLength(3);

    await t.pick(sid, await t.save("b"));
    let go = () => {};
    t.ctl.opening = new Promise((r) => (go = r));
    const sent = t.send(sid);
    await new Promise((r) => setTimeout(r, 20));
    t.core.sessions.accounts.renewed("codex", await t.save("b"));
    go();
    t.ctl.opening = undefined;
    await sent;
    await vi.waitFor(() => expect(t.core.sessions.cliBusy("codex")).toBe(0));
    await t.core.sessions.settle();
    const n = t.starts.codex.length;
    await t.turn(sid);
    expect(t.starts.codex).toHaveLength(n + 1);
  });
});

describe.skipIf(process.platform !== "win32")("the folder each AI is started in (T-418.2)", () => {
  it("is that of the chat's account, and none at all once the account is gone", async () => {
    const [dataDir, claudeRoot, codexRoot, claudeMain, codexMain] = ["d", "cr", "xr", "cm", "xm"].map((n) => tmp(`caf-${n}-`)) as [string, string, string, string, string];
    mkdirSync(path.join(claudeMain, "projects"));
    writeFileSync(path.join(codexMain, "config.toml"), "");
    const vault = new Vault();
    vault.setKey(randomBytes(32));
    const env = { SILENCE_CLAUDE_ACCOUNTS: claudeRoot, CLAUDE_CONFIG_DIR: claudeMain, SILENCE_CODEX_ACCOUNTS: codexRoot, CODEX_HOME: codexMain };
    const homes = { claude: new ClaudeHomes(dataDir, env), codex: new CodexHomes(dataDir, env) };
    const core = createCoreWithSessions({
      host: "test", dataDir, home: tmp("caf-home-"), vault,
      accounts: { slots: { claude: new ClaudeSlot(dataDir, homes.claude, env, async () => ({})), codex: new CodexSlot(dataDir, homes.codex) }, gate: { graceMs: 100, settleMs: 0 }, killTree: async () => {} },
      sessions: { listExternal: async () => [], snapshot: async () => null, claudeDir: claudeMain },
    });
    const [x, y] = memoryPair();
    core.server.attach(x);
    const client = new RpcClient(y);
    const errors: string[] = [];
    client.onNotification((m, p) => {
      const ev = m === "session.event" ? (p as { event: { type: string; message?: string } }).event : undefined;
      if (ev?.type === "error") errors.push(ev.message!);
    });
    const save = async (cli: "claude" | "codex", name: string) => {
      const folder = cli === "claude" ? await homes.claude.create() : (await homes.codex.signInFolder()).folder;
      const who = { key: `${cli}:${name}`, folder };
      return { id: (await core.accounts["o"].store.put(cli, who, Buffer.from(JSON.stringify(who)))).id, dir: homes[cli].dir(folder) };
    };
    const open = async () => (await client.call<{ session_id: string }>("session.create", { workspace: tmp("caf-ws-"), backend: "claude" })).session_id;
    const [one, two] = [await open(), await open()];
    const [c1, c2, x1, x2] = [await save("claude", "1"), await save("claude", "2"), await save("codex", "1"), await save("codex", "2")];
    for (const [sid, c, x] of [[one, c1, x1], [two, c2, x2]] as const) {
      await client.call("session.set_account", { session_id: sid, id: c.id, cli: "claude" });
      await client.call("session.set_account", { session_id: sid, id: x.id, cli: "codex" });
    }
    const codexTurn = async (sid: string) => {
      const n = errors.length;
      await client.call("session.prompt", { session_id: sid, text: "hi", cli: "codex" });
      await vi.waitFor(() => expect(errors.length).toBeGreaterThan(n));
      await core.sessions.settle();
    };
    await codexTurn(one);
    await codexTurn(two);
    expect([...new Set(spawned.codex)]).toEqual([x1.dir, x2.dir]);
    const three = await open();
    await client.call("session.set_account", { session_id: three, id: x2.id, cli: "codex" });
    await client.call("accounts.remove", { cli: "codex", id: x2.id });
    spawned.codex.length = 0;
    await codexTurn(three);
    expect(errors.at(-1)).toMatch(/was removed/);
    expect(spawned.codex).toEqual([]);
    spawned.claude.length = 0;
    // Both Claudes run at once.
    await client.call("session.prompt", { session_id: one, text: "hi", cli: "claude" });
    await client.call("session.prompt", { session_id: two, text: "hi", cli: "claude" });
    await vi.waitFor(() => expect(spawned.claude.map((s) => s.dir)).toEqual([c1.dir, c2.dir]));
    await core.sessions.shutdown?.();
  }, 30_000);
});

describe("a limit belongs to an account (T-418.3)", () => {
  const HOUR = 3600_000;
  const T0 = 1_800_000_000_000;
  /** The same data, after 5ilence was closed. */
  const again = (t: ReturnType<typeof setup>, now = T0) => setup({ dataDir: t.dataDir, vault: t.vault, slots: t.slots, now });

  it("one account is out: only its chats stop, and each goes on at the time of its own", async () => {
    const t = setup({ now: T0 });
    t.limits.start();
    const [a, b] = [await t.save("a"), await t.save("b")];
    const [one, two, three] = [await t.open(), await t.open(), await t.open()];
    await t.pick(one, a);
    await t.pick(two, b);
    await t.pick(three, b);
    await t.runOut(one, T0 + 3 * HOUR);
    await t.turn(two);
    expect(t.errors(two)).toEqual([]);
    const side = t.core.sessions["side"];
    expect([side.notReady({ cli: "codex", account: a }), side.notReady({ cli: "codex", account: b }), side.notReady("codex")]).toEqual(["quota", undefined, undefined]);
    await t.runOut(three, T0 + HOUR);
    expect([t.waitOf(one)?.resets_at, t.waitOf(three)?.resets_at]).toEqual([T0 + 3 * HOUR, T0 + HOUR]);
    const before = [t.dones(one), t.dones(three)];
    await t.go(T0 + 2 * HOUR);
    await vi.waitFor(() => expect([t.dones(one), t.dones(three)]).toEqual([before[0], before[1]! + 1]));
    await t.go(T0 + 4 * HOUR);
    await vi.waitFor(() => expect(t.dones(one)).toBe(before[0]! + 1));
    expect(t.starts.codex.at(-1)!.opts.account).not.toBe("shared");
  });

  it("a login that is gone on one account does not put the AI out for the others", async () => {
    const t = setup();
    const a = await t.save("a");
    const sid = await t.open();
    await t.pick(sid, a);
    t.ctl.fail = () => new LoginNeeded("signed out", "signed out");
    await t.send(sid);
    await vi.waitFor(() => expect(t.errors(sid)).toHaveLength(1));
    const { limits, accounts } = await t.told();
    expect(limits).toEqual({});
    expect(accounts.codex).toEqual({ [a]: { not_ready_until: expect.any(Number) } });
  });

  it("what a closed process still says counts for its account, and not for the turn that runs", async () => {
    const t = setup({ now: T0 });
    const [a, b] = [await t.save("a"), await t.save("b")];
    const sid = await t.open();
    await t.pick(sid, a);
    await t.turn(sid);
    const old = t.starts.codex.at(-1)!;
    await t.pick(sid, b);
    old.hooks.emit({ type: "quota", status: "warning", utilization: 0.9, resetsAt: T0 + HOUR });
    t.ctl.slow = true;
    await t.send(sid);
    await vi.waitFor(() => expect(t.starts.codex.at(-1)).not.toBe(old));
    old.hooks.emit({ type: "quota", status: "exhausted", resetsAt: T0 + HOUR });
    old.hooks.emit({ type: "error", code: "quota_exhausted", message: "out", retryable: false });
    old.hooks.emit({ type: "error", code: "auth_required", message: "signed out", retryable: false });
    await vi.waitFor(() => (t.starts.codex.at(-1)!.answer(), expect(t.dones(sid)).toBe(2)));
    expect(t.events.filter((e) => e.sid === sid && e.ev.type === "done").at(-1)!.ev).toMatchObject({ stop: "completed" });
    expect(t.errors(sid)).toEqual([]);
    expect((await t.told()).accounts.codex).toEqual({ [a]: { use: undefined, out: { at: T0, resets_at: T0 + HOUR }, not_ready_until: expect.any(Number) } });
  });

  it("another account for a chat that waits, a switch in Settings, a removal: the old plan never sends itself", async () => {
    const t = setup({ now: T0 });
    t.limits.start();
    const [a, b, c] = [await t.save("a"), await t.save("b"), await t.save("c")];
    await t.use(a);
    const [own, moved, gone, plain] = [await t.open(), await t.open(), await t.open(), await t.open()];
    await t.pick(moved, b);
    await t.pick(gone, c);
    for (const sid of [own, moved, gone, plain]) await t.runOut(sid, T0 + HOUR);
    // By name only: the same account, but no switch in Settings is about this chat any more.
    await t.pick(own, a);
    await t.pick(moved, a);
    await t.remove(c);
    await t.use(b);
    expect([own, moved, gone, plain].map((x) => t.waitOf(x)?.off)).toEqual([undefined, "account", "account", "account"]);
    const before = [own, moved, gone, plain].map(t.dones);
    await t.go(T0 + 2 * HOUR);
    await vi.waitFor(() => expect([own, moved, gone, plain].map(t.dones)).toEqual([before[0]! + 1, ...before.slice(1)]));
    expect((await t.told()).accounts.codex![c]).toBeUndefined();
  });

  it("5ilence died between the change or the removal and the plan: it is not sent", async () => {
    for (const how of ["changed", "removed"] as const) {
      const t = setup({ now: T0 });
      const [a, b] = [await t.save("a"), await t.save("b")];
      const sid = await t.open();
      await t.pick(sid, a);
      await t.runOut(sid, T0 + HOUR);
      if (how === "changed") await t.core.sessions["o"].chats.append(sid, { type: "account", cli: "codex", id: b, moved: true });
      else await t.store.remove("codex", a);
      const next = again(t);
      next.limits.start();
      await next.limits.ready;
      await next.go(T0 + 2 * HOUR);
      await vi.waitFor(() => expect(next.waitOf(sid)).toMatchObject({ off: "account" }));
      expect(next.dones(sid)).toBe(0);
    }
  });

  it("due while the account is being switched: it waits for the end of that", async () => {
    const t = setup({ now: T0 });
    t.limits.start();
    const sid = await t.open();
    await t.runOut(sid, T0 + HOUR);
    const real = t.limits.switching;
    t.limits.switching = () => true;
    await t.go(T0 + 2 * HOUR);
    expect([t.dones(sid), t.waitOf(sid)?.off]).toEqual([1, undefined]);
    t.limits.switching = real;
    await t.go(T0 + 2 * HOUR + 60_000);
    await vi.waitFor(() => expect(t.dones(sid)).toBe(2));
  });

  it("an account that is out stays out when it is taken, and its number is there again after a switch back", async () => {
    const t = setup({ now: T0 });
    const [a, b, c] = [await t.save("a"), await t.save("b"), await t.save("c")];
    const note = (account: string, utilization: number, out = false) => t.limits.note({ cli: "codex", account }, { type: "quota", status: out ? "exhausted" : "ok", utilization, resetsAt: T0 + HOUR });
    note(a, 1, true);
    note(b, 0.7);
    note(c, 0.2);
    const seen: unknown[] = [];
    t.client.onNotification((m, p) => void (m === "ai.limits_changed" && seen.push((p as { in_use: Record<string, string> }).in_use.codex)));
    await t.told();
    await t.use(a);
    expect(await t.told()).toMatchObject({ limits: { codex: { out: { at: T0 } } }, in_use: { codex: a } });
    expect(seen.at(-1)).toBe(a);
    expect(await t.client.call("accounts.best", { cli: "codex" })).toMatchObject({ id: c, left: 80 });
    expect((await t.told()).in_use.codex, "nothing was switched").toBe(a);
    await t.use(b);
    expect((await t.told()).limits.codex).toMatchObject({ use: { used: 0.7 } });
    await expect(t.connect("remote").call("accounts.best", { cli: "codex" })).rejects.toThrow();
  });

  it("signed in to again, or somebody else in the terminal: no mark and no model list of before is left", async () => {
    const t = setup({ now: T0 });
    const b = await t.save("b");
    const sid = await t.open();
    await t.pick(sid, b);
    t.ctl.fail = () => new LoginNeeded("signed out", "signed out");
    await t.send(sid);
    await vi.waitFor(() => expect(t.errors(sid)).toHaveLength(1));
    const side = t.core.sessions["side"];
    side.notNow({ cli: "codex", account: b }, "login");
    expect(await t.client.call("accounts.best", { cli: "codex" })).toEqual({});
    t.core.accounts["o"].host.renewed("codex", b);
    expect(side.notReady({ cli: "codex", account: b })).toBeUndefined();
    expect(await t.client.call("accounts.best", { cli: "codex" })).toMatchObject({ id: b });

    const who = { now: "ann" };
    t.slots.codex.sharedKey = async () => who.now;
    await t.core.accounts.lookAtTerminal("codex");
    const forget = vi.spyOn(t.core.sessions["modelLists"], "forget");
    await t.core.accounts.lookAtTerminal("codex");
    expect(forget).not.toHaveBeenCalled();
    who.now = "bob";
    await t.core.accounts.lookAtTerminal("codex");
    expect(forget).toHaveBeenCalledWith("codex");
  });

  it.each(["turn", "side run"] as const)("somebody else signs in in the terminal while a %s goes on: what it says then is about nobody, and nothing is planned", async (what) => {
    const t = setup({ now: T0 });
    t.limits.start();
    const who = { now: "ann" };
    t.slots.codex.sharedKey = async () => who.now;
    await t.core.accounts.lookAtTerminal("codex");
    const sid = await t.open();
    t.ctl.slow = true;
    if (what === "turn") await t.send(sid);
    const s = t.core.sessions["sessions"].get(sid)!;
    const beside = what === "turn" ? undefined : t.core.sessions["side"].runSide(s, { cli: "codex", id: "x", prompt: "p", systemAppend: "", maxTurns: 1, decide: async () => ({ action: "deny", reason: "" }), taint: () => {} }).catch((e: Error) => e.message);
    const st = await vi.waitFor(() => {
      const x = t.starts.codex.find((y) => y.asked);
      expect(x).toBeDefined();
      return x!;
    });
    who.now = "bob";
    await t.core.accounts.lookAtTerminal("codex");
    st.hooks.emit({ type: "quota", status: "exhausted", resetsAt: T0 + HOUR });
    st.hooks.emit({ type: "turn.end", stop: "quota", durationMs: 1 });
    if (beside) expect(await beside).toBe("the other AI is out of quota");
    else await vi.waitFor(() => expect(t.waitOf(sid)).toEqual({ cli: "codex", off: "account" }));
    expect((await t.told()).accounts).toEqual({});
    expect(t.core.sessions["side"].notReady("codex"), "the new person has quota").toBeUndefined();
    await t.go(T0 + 2 * HOUR);
    expect(t.starts.codex.filter((x) => x.asked)).toHaveLength(1);
    // The next turn runs on the new login, and is that person's.
    t.ctl.slow = false;
    await t.turn(sid);
    await t.runOut(sid, T0 + 5 * HOUR);
    expect(t.waitOf(sid)).toMatchObject({ resets_at: T0 + 5 * HOUR, at: expect.any(Number) });
    expect((await t.told()).accounts.codex).toHaveProperty("shared");
  });

  it("somebody else signs in in the terminal while the chat is being opened for its planned message: it is not sent", async () => {
    const t = setup({ now: T0 });
    const who = { now: "ann", asked: 0 };
    t.slots.codex.sharedKey = async () => who.now;
    const sid = await t.open();
    await t.runOut(sid, T0 + HOUR);
    await t.core.accounts.lookAtTerminal("codex");
    await vi.waitFor(() => readFileSync(path.join(t.dataDir, "accounts", "terminal.json"), "utf8"));
    const next = again(t);
    // Right after the first look.
    t.slots.codex.sharedKey = async () => (who.asked++ ? "bob" : "ann");
    next.limits.start();
    await next.go(T0 + 2 * HOUR);
    await vi.waitFor(() => expect(next.waitOf(sid)).toMatchObject({ off: "account" }));
    expect(who.asked).toBeGreaterThan(1);
    expect(next.starts.codex.filter((x) => x.asked)).toEqual([]);
  });

  it("the best account: a terminal nobody runs on is asked who it is now", async () => {
    const t = setup({ now: T0 });
    const who = { now: "ann" };
    t.slots.codex.sharedKey = async () => who.now;
    await t.core.accounts.lookAtTerminal("codex");
    t.limits.note("codex", { type: "quota", status: "ok", utilization: 0.1, resetsAt: T0 + HOUR });
    await t.use(await t.save("a"));
    expect(await t.client.call("accounts.best", { cli: "codex" })).toEqual({ id: "shared", left: 90 });
    who.now = "bob";
    expect(await t.client.call("accounts.best", { cli: "codex" })).toEqual({ id: "shared" });
  });

  it("another AI that cannot start for its quota: the chat waits for the account of that AI", async () => {
    const t = setup({ now: T0 });
    const [a, x] = [await t.save("a", "claude"), await t.save("x")];
    await t.use(x);
    const sid = await t.open({ backend: "claude" });
    await t.pick(sid, a, { cli: "claude" });
    await t.turn(sid, "claude");
    t.ctl.fail = (cli) => (cli === "codex" ? new OutOfQuota("out", T0 + HOUR) : undefined);
    await t.send(sid, "codex");
    await vi.waitFor(() => expect(t.waitOf(sid)).toMatchObject({ cli: "codex", resets_at: T0 + HOUR }));
    expect((await t.told()).accounts).toEqual({ codex: { [x]: { out: { at: T0, resets_at: T0 + HOUR } } } });
    expect(t.limits.waitsFor({ cli: "codex", account: x })).toBe(true);
  });

  it("numbers and plans of an older version are those of the account in use; of nobody when that cannot be told", async () => {
    for (const known of [true, false]) {
      const t = setup({ now: T0 });
      const [a, b] = [await t.save("a"), await t.save("b")];
      if (known) await t.use(a);
      const sid = await t.open();
      await t.runOut(sid, T0 + HOUR);
      const file = path.join(t.dataDir, "limit-waits.json");
      const old = JSON.parse(readFileSync(file, "utf8")) as { waits: Record<string, { account?: string }> };
      delete old.waits[sid]!.account;
      writeFileSync(file, JSON.stringify(old));
      writeFileSync(path.join(t.dataDir, "limits.json"), JSON.stringify({ codex: { out: { at: T0, resets_at: T0 + HOUR } } }));
      if (!known) t.slots.codex.broken = true;
      const next = again(t);
      next.limits.start();
      await next.limits.ready;
      expect((await next.told()).limits).toMatchObject({ codex: { out: { at: T0 } } });
      if (known) {
        expect((await next.told()).accounts.codex).toHaveProperty(a);
        await next.go(T0 + 2 * HOUR);
        await vi.waitFor(() => expect(next.waitOf(sid)).toBeUndefined());
        continue;
      }
      await next.use(b);
      expect((await next.told()).accounts).toEqual({});
      expect(next.waitOf(sid)).toMatchObject({ off: "account" });
    }
  });

  it("somebody else signs in in the terminal, also while 5ilence is closed: its numbers and plans are dropped", async () => {
    for (const closed of [false, true]) {
      const t = setup({ now: T0 });
      const who = { now: "ann" };
      t.slots.codex.sharedKey = async () => who.now;
      const a = await t.save("a");
      const [pinned, other] = [await t.open(), await t.open()];
      await t.use(a);
      await t.pick(pinned, "shared");
      await t.pick(other, a);
      await t.runOut(pinned, T0 + HOUR);
      await t.runOut(other, T0 + HOUR);
      await t.core.accounts.lookAtTerminal("codex");
      const kept = await vi.waitFor(() => readFileSync(path.join(t.dataDir, "accounts", "terminal.json"), "utf8"));
      expect(kept).toContain("hash");
      expect(kept).not.toContain("ann");
      expect(t.waitOf(pinned)?.off).toBeUndefined();
      who.now = "bob";
      const next = closed ? again(t) : t;
      next.limits.start();
      await next.go(T0 + 2 * HOUR);
      await vi.waitFor(() => expect(next.waitOf(pinned)).toMatchObject({ off: "account" }));
      await vi.waitFor(() => expect(next.waitOf(other), "the other account is not the terminal's").toBeUndefined());
      expect((await next.told()).accounts.codex?.shared).toBeUndefined();
    }
  });
});
