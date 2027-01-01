// An account per chat (T-418.2). The AIs are stand-ins and no login is read; the last test opens the real adapters up to the process they would start.
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ClaudeHomes } from "../accounts/claudeHome.js";
import { CodexHomes } from "../accounts/codexHome.js";
import { ClaudeSlot, CodexSlot, type CredentialSlot } from "../accounts/slots.js";
import { Vault } from "../accounts/vault.js";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, StartOptions } from "../backends/types.js";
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
  /** Ends the turn that runs. */
  answer: () => void;
}

/** A slot whose accounts have folders of their own, as Claude's and Codex's; `used` = the one in use. */
class FolderSlot implements CredentialSlot {
  readonly unsupported = null;
  used: Buffer | null = null;
  dropped: string[] = [];
  sharedWho?: () => Promise<{ email?: string; signedOut?: boolean }>;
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
  }
  async usesShared() {
    return this.used === null;
  }
  async useShared() {
    this.used = null;
  }
  identity(data: Buffer) {
    return JSON.parse(data.toString()) as { key: string; folder: string };
  }
}

function setup(o: { dataDir?: string; vault?: Vault } = {}) {
  const starts: Record<"codex" | "claude", Started[]> = { codex: [], claude: [] };
  /** `slow`: turns wait for `answer`; `opening`: starts wait for it. */
  const ctl: { slow?: boolean; opening?: Promise<void> | undefined } = {};
  const ai = (cli: "codex" | "claude"): Backend => ({
    info: fakeInfo(cli),
    start: async (opts, hooks) => {
      await ctl.opening;
      const st: Started = { opts, hooks, closed: false, answer: () => {} };
      starts[cli].push(st);
      const session = opts.resume && !opts.resume.fork ? opts.resume.backendSessionId : `${cli}-s${starts[cli].length}`;
      return {
        send: async () => {
          if (st.closed) throw new Error("sent to a closed AI");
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
  const slots = { codex: new FolderSlot("codex"), claude: new FolderSlot("claude") };
  const core = createCoreWithSessions({
    host: "test", dataDir, home: tmp("ca-home-"), vault,
    accounts: { slots, gate: { graceMs: 100, settleMs: 0 }, killTree: async () => {} },
    sessions: { backends: { codex: ai("codex"), claude: ai("claude") }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("ca-claude-") },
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
  return {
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
