// Added Claude accounts (T-227.3): folders with real junctions to a made-up main folder; no Claude runs and no login is read.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import type { Options, Query } from "@anthropic-ai/claude-agent-sdk";
import { ClaudeBackend } from "../backends/claude/index.js";
import type { Backend, ToolCall } from "../backends/types.js";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { createCoreWithSessions } from "../core.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import { asInMain, ClaudeHomes } from "./claudeHome.js";
import type { LoginSpawn } from "./login.js";
import { ClaudeSlot } from "./slots.js";
import { AccountStore, Vault } from "./vault.js";

/** Holds up the next sweep at its first step. */
let slowSweep: Promise<void> | undefined;
vi.mock("./login.js", async (load) => {
  const real = await load<typeof import("./login.js")>();
  return {
    ...real,
    sweepTempLogins: async (dir: string) => {
      const wait = slowSweep;
      slowSweep = undefined;
      await wait;
      return real.sweepTempLogins(dir);
    },
  };
});

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const SECRET = "made-up-claude-token";

function setup(o: { dataDir?: string; root?: string } = {}) {
  const dataDir = o.dataDir ?? tmp("clacc-");
  const root = o.root ?? tmp("clacc-root-");
  const main = tmp("clacc-main-");
  mkdirSync(path.join(main, "projects", "p"), { recursive: true });
  writeFileSync(path.join(main, "projects", "p", "chat.jsonl"), "history");
  writeFileSync(path.join(main, "settings.json"), '{"cleanupPeriodDays":365}');
  const env = { SILENCE_CLAUDE_ACCOUNTS: root, CLAUDE_CONFIG_DIR: main };
  let who = "b";
  let terminal = "a";
  /** Holds up what `claude auth status` says of the terminal. */
  let answer: Promise<void> | undefined;
  const homes = new ClaudeHomes(dataDir, env);
  const slot = new ClaudeSlot(dataDir, homes, env, async (e) => {
    if (e.CLAUDE_CONFIG_DIR === main) await answer;
    return { loggedIn: true, authMethod: "claude.ai", orgId: "o", email: `${e.CLAUDE_CONFIG_DIR === main ? terminal : who}@x.invalid` };
  });
  const vault = new Vault();
  vault.setKey(randomBytes(32));
  let exit = 0;
  const loginSpawn: LoginSpawn = (_cli, e) => {
    const p = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
    setTimeout(() => {
      // Claude's own files, among them the login.
      writeFileSync(path.join(e.CLAUDE_CONFIG_DIR!, ".credentials.json"), SECRET);
      writeFileSync(path.join(e.CLAUDE_CONFIG_DIR!, ".claude.json"), JSON.stringify({ who }));
      mkdirSync(path.join(e.CLAUDE_CONFIG_DIR!, "projects"), { recursive: true });
      p.stdout.write("Visit: https://claude.ai/oauth/authorize?code=true&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Fcode \n");
      const back = "https://claude.ai/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A5123%2Fcallback&state=s";
      writeFileSync(e.SILENCE_SIGN_IN_LINK!, `"${back}"\r\n`);
      setTimeout(() => p.emit("exit", exit), 500);
    }, 2);
    return p as never;
  };
  const claude: Backend = { info: fakeInfo("claude"), start: async () => Promise.reject(new Error("not used")) };
  const core = createCoreWithSessions({
    host: "test", dataDir, home: tmp("clacc-home-"), vault,
    accounts: { slots: { claude: slot }, gate: { graceMs: 100, settleMs: 0 }, killTree: async () => {}, loginSpawn },
    sessions: { backends: { claude }, listExternal: async () => [], snapshot: async () => null, claudeDir: main },
  });
  const [x, y] = memoryPair();
  core.server.attach(x);
  const client = new RpcClient(y);
  const events: Array<Record<string, unknown>> = [];
  let ended = () => {};
  const changed: unknown[] = [];
  client.onNotification((m, p) => {
    if (m === "context.changed") changed.push(p);
    if (m !== "accounts.login") return;
    events.push(p as never);
    if ((p as { status: string }).status !== "url") ended();
  });
  const add = async (name: string, code = 0) => {
    who = name;
    exit = code;
    const end = new Promise<void>((r) => (ended = r));
    await client.call("accounts.add", { cli: "claude" });
    await end;
    return events.at(-1) as { status: string; reason?: string; account?: { id: string } };
  };
  const list = async () => (await client.call<{ clis: Array<{ accounts: Array<{ id: string; email?: string; active: boolean }>; shared?: { active: boolean; email?: string } }> }>("accounts.list")).clis[0]!;
  const folders = () => readdirSync(root);
  const history = () => readFileSync(path.join(main, "projects", "p", "chat.jsonl"), "utf8");
  return { store: new AccountStore(dataDir, vault), core, client, dataDir, root, main, homes, slot, events, add, list, folders, history, changed, terminalIs: (name: string) => void (terminal = name), answersAfter: (p: Promise<void>) => void (answer = p) };
}

/** Every look at the terminal so far is over, however slow the disk is: a fixed wait was too short on CI. */
function looksOf(t: ReturnType<typeof setup>): () => Promise<void> {
  const looks = vi.spyOn(t.core.accounts, "lookAtTerminal");
  return async () => {
    await Promise.all(looks.mock.results.map((r) => r.value as Promise<void>));
    await new Promise((r) => setTimeout(r, 5));
  };
}

describe.skipIf(process.platform !== "win32")("Claude accounts (T-227.3)", () => {
  it("adds, uses, and removes an account; the main folder's history stays", async () => {
    const t = setup();
    const { account } = await t.add("b");
    expect(await t.list()).toMatchObject({ accounts: [{ email: "b@x.invalid", active: false }], shared: { active: true, email: "a@x.invalid" } });
    // The link that comes back to this PC, not the one that ends in a code to paste.
    expect(t.events.filter((e) => e.status === "url").map((e) => String(e.url))).toEqual([expect.stringContaining("localhost")]);
    expect(await t.slot.home()).toBeUndefined();

    await t.client.call("accounts.switch", { cli: "claude", id: account!.id });
    const dir = (await t.slot.home())!;
    expect(realpathSync(path.join(dir, "projects"))).toBe(realpathSync(path.join(t.main, "projects")));
    expect(readFileSync(path.join(dir, "projects", "p", "chat.jsonl"), "utf8")).toBe("history");
    expect(readFileSync(path.join(dir, "settings.json"), "utf8")).toContain("365");
    expect(readFileSync(path.join(dir, "CLAUDE.md"), "utf8")).toContain(path.join(t.main, "CLAUDE.md").replaceAll("\\", "/"));
    expect((await t.list()).shared?.active).toBe(false);

    await t.client.call("accounts.remove", { cli: "claude", id: account!.id });
    expect((await t.list()).shared?.active).toBe(true);
    expect(t.folders()).toEqual([]);
    expect(t.history()).toBe("history");
  });

  it("the cache of a chat is lost with another account, and there again with the one that made it (T-387)", async () => {
    const t = setup();
    const { account } = await t.add("b");
    const made = { type: "cache", turn: 1, cli: "claude", at: Date.now(), read: 1, total: 2, model: "" };
    const seen = () => (t.core.sessions as unknown as { cacheOf(r: unknown[], cli: string): { cache: object } }).cacheOf([made], "claude").cache;
    expect(seen()).not.toHaveProperty("lost");
    await new Promise((r) => setTimeout(r, 5));
    await t.client.call("accounts.switch", { cli: "claude", id: account!.id });
    expect(seen()).toHaveProperty("lost", "account");
    await t.client.call("accounts.switch", { cli: "claude", id: "shared" });
    expect(seen()).not.toHaveProperty("lost");
    // Someone else signed in in the terminal while the added account was in use.
    await t.client.call("accounts.switch", { cli: "claude", id: account!.id });
    t.terminalIs("c");
    await t.client.call("accounts.switch", { cli: "claude", id: "shared" });
    expect(seen()).toHaveProperty("lost", "account");
  });

  it("notices that someone else signed in in the terminal while its login is the one in use (T-387)", async () => {
    const t = setup();
    const { account } = await t.add("b");
    const made = (at: number) => ({ type: "cache", turn: 1, cli: "claude", at, read: 1, total: 2, model: "" });
    const seen = (r: object) => (t.core.sessions as unknown as { cacheOf(r: unknown[], cli: string): { cache: object } }).cacheOf([r], "claude").cache;
    const old = made(Date.now());
    const wait = looksOf(t);
    // What a client asks when the chat is opened, when a turn ended, and when the user comes back to the window.
    const look = () => t.client.call("session.context", { session_id: "none" }).catch(() => undefined).then(wait);
    t.core.sessions.onTurnEnd!("claude");
    await wait();
    await look();
    expect(seen(old)).not.toHaveProperty("lost");

    t.terminalIs("c");
    await look();
    expect(seen(old)).toHaveProperty("lost", "account");
    // The next answer comes from the new one: its cache is there.
    await wait();
    const next = made(Date.now());
    t.core.sessions.onTurnEnd!("claude");
    await wait();
    expect(seen(next)).not.toHaveProperty("lost");

    // Changed again, and only the switches notice: away and back is not the one that made it.
    t.terminalIs("d");
    await t.client.call("accounts.switch", { cli: "claude", id: account!.id });
    await t.client.call("accounts.switch", { cli: "claude", id: "shared" });
    expect(seen(next)).toHaveProperty("lost", "account");
    t.terminalIs("c");
    await look();
    expect(seen(next)).not.toHaveProperty("lost");
  });

  it("a slow disk does not keep the next change of the terminal from being noticed (T-418.3)", async () => {
    const t = setup();
    const made = { type: "cache", turn: 1, cli: "claude", at: Date.now(), read: 1, total: 2, model: "" };
    const settle = vi.spyOn(t.core.sessions.limits, "settle").mockReturnValue(new Promise(() => {}));
    const over = looksOf(t);
    const look = () => (t.core.accounts.lookAtTerminals(), over());
    const lost = () => (t.core.sessions as unknown as { cacheOf(r: unknown[], cli: string): { cache: object } }).cacheOf([made], "claude").cache;
    for (const who of ["c", "d"]) {
      await look();
      t.terminalIs(who);
    }
    await look();
    expect(settle).toHaveBeenCalledTimes(2);
    expect(lost()).toHaveProperty("lost", "account");
  });

  it("session.context does not wait for who is signed in in the terminal; a change is told once it is known (T-387)", async () => {
    const t = setup();
    const over = looksOf(t);
    const look = () => t.client.call("session.context", { session_id: "none" }).catch(() => undefined);
    await look();
    await over();
    expect(t.changed).toEqual([]);

    t.terminalIs("c");
    let answer = () => {};
    t.answersAfter(new Promise<void>((r) => (answer = r)));
    const from = Date.now();
    await look();
    expect(Date.now() - from).toBeLessThan(500);
    expect(t.changed).toEqual([]);
    answer();
    await vi.waitFor(() => expect(t.changed).toEqual([{ cli: "claude" }]));
    // The question that follows finds nothing new: no endless asking.
    await over();
    await look();
    await over();
    expect(t.changed).toHaveLength(1);
  });

  it("never copies the login: not in the core's data, not in an event", async () => {
    const t = setup();
    await t.client.call("accounts.switch", { cli: "claude", id: (await t.add("b")).account!.id });
    // The store is sealed: opened, it holds who and which folder.
    const [e] = await t.store.list("claude");
    expect(JSON.parse((await t.store.get("claude", e!.id)).secret.toString())).toEqual({ key: "claude:o:b@x.invalid", email: "b@x.invalid", folder: t.folders()[0] });
    const all = readdirSync(t.dataDir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(path.join(f.parentPath, f.name), "utf8"));
    expect(all.join("\n") + JSON.stringify(t.events)).not.toContain(SECRET);
  });

  it("a sign-in that fails leaves no folder", async () => {
    const t = setup();
    expect(await t.add("b", 1)).toMatchObject({ status: "failed", reason: "failed" });
    expect(t.folders()).toEqual([]);
    expect((await t.list()).accounts).toEqual([]);
  });

  it("the account of the terminal can be added too, with a sign-in of its own (T-437.1)", async () => {
    const t = setup();
    const { account } = await t.add("a");
    const id = account!.id;
    const both = async () => (await t.list()) as { accounts: unknown[]; shared?: { same?: string } };
    expect(await both()).toMatchObject({ accounts: [{ id, email: "a@x.invalid", active: false }], shared: { active: true, same: id } });
    // One person under two names is no way out of a usage limit.
    expect(await t.core.accounts.others("claude")).toEqual([]);

    const lost = () => t.core.sessions.accountTimes.lost("claude", 0);
    await t.client.call("accounts.switch", { cli: "claude", id });
    expect(path.basename((await t.slot.home())!)).toBe(t.folders()[0]);
    expect(lost(), "the same account reads the cache").toBe(false);
    expect(await t.core.accounts.others("claude")).toEqual([]);
    await t.client.call("accounts.switch", { cli: "claude", id: "shared" });
    expect(await t.slot.home()).toBeUndefined();
    expect(lost()).toBe(false);

    // Neither is in use: offered once.
    const { account: b } = await t.add("b");
    await t.client.call("accounts.switch", { cli: "claude", id: b!.id });
    expect((await t.core.accounts.others("claude")).map((x) => x.id)).toEqual([id]);
    await t.client.call("accounts.remove", { cli: "claude", id });
    expect((await both()).shared).not.toHaveProperty("same");
    expect(t.history()).toBe("history");
  });

  it("signing in to a saved account again keeps its entry and drops the old folder", async () => {
    const t = setup();
    const first = await t.add("b");
    const [old] = t.folders();
    writeFileSync(path.join(t.homes.dir(old!), ".claude.json"), '{"mcpServers":{"mine":{"command":"x"}}}');
    const again = await t.add("b");
    expect(again.account!.id).toBe(first.account!.id);
    expect(t.folders()).toHaveLength(1);
    expect(t.folders()).not.toContain(old);
    expect(JSON.parse(readFileSync(path.join(t.homes.dir(t.folders()[0]!), ".claude.json"), "utf8"))).toEqual({ who: "b", mcpServers: { mine: { command: "x" } } });
  });

  it("signed in to again while it ran, then the core restarted: the newer folder wins, and is kept", async () => {
    const t = setup();
    const { account } = await t.add("b");
    await t.client.call("accounts.switch", { cli: "claude", id: account!.id });
    const newer = await t.homes.create();
    const [e] = await t.store.list("claude");
    const who = { key: e!.key, email: e!.email!, folder: newer };
    await t.store.put("claude", who, Buffer.from(JSON.stringify(who)));
    await t.core.accounts.saveBack("claude");
    expect(path.basename((await t.slot.home())!)).toBe(newer);
    expect((await t.store.list("claude"))[0]!.folder).toBe(newer);
  });

  it("signed in to again while in use, then removed: neither login is left", async () => {
    const t = setup();
    const { account } = await t.add("b");
    await t.client.call("accounts.switch", { cli: "claude", id: account!.id });
    await t.add("b");
    expect(t.folders()).toHaveLength(1);
    expect(path.basename((await t.slot.home())!)).toBe(t.folders()[0]);
    const busy = vi.spyOn(t.core.sessions, "cliBusy").mockReturnValue(1);
    await t.add("b");
    busy.mockRestore();
    expect(t.folders()).toHaveLength(2);
    await t.client.call("accounts.remove", { cli: "claude", id: account!.id });
    expect(t.folders()).toEqual([]);
    expect(t.history()).toBe("history");
  });

  it("an account chosen after a new sign-in stays chosen", async () => {
    const t = setup();
    const { account } = await t.add("b");
    await t.client.call("accounts.switch", { cli: "claude", id: account!.id });
    const busy = vi.spyOn(t.core.sessions, "cliBusy").mockReturnValue(1);
    await t.add("b");
    busy.mockRestore();
    await t.client.call("accounts.switch", { cli: "claude", id: "shared" });
    await t.core.accounts.saveBack("claude");
    expect(await t.slot.home()).toBeUndefined();
  });

  it("the startup sweep takes this core's leftovers only, never another core's or one in use", async () => {
    const t = setup();
    await t.client.call("accounts.switch", { cli: "claude", id: (await t.add("b")).account!.id });
    const [used] = t.folders();
    const left = await t.homes.create();
    const other = await new ClaudeHomes("another core", { SILENCE_CLAUDE_ACCOUNTS: t.root, CLAUDE_CONFIG_DIR: t.main }).create();
    await t.core.accounts.sweep();
    expect(t.folders().sort()).toEqual([used, other].sort());
    expect(existsSync(t.homes.dir(left))).toBe(false);
  });

  it("a sweep asked for while the startup one still runs ends after it: a folder made next is no leftover", async () => {
    slowSweep = new Promise((r) => setTimeout(r, 300));
    const t = setup();
    const sweeps = vi.spyOn(t.slot, "sweepFolders");
    await t.core.accounts.sweep();
    const folder = await t.homes.create();
    await vi.waitFor(() => expect(sweeps).toHaveBeenCalledTimes(2), 5000);
    await Promise.all(sweeps.mock.results.map((r) => r.value as Promise<void>));
    expect(t.folders()).toEqual([folder]);
  });

  it("does not start Claude in a folder that is gone, and moves a history of its own to the shared one", async () => {
    const t = setup();
    await t.client.call("accounts.switch", { cli: "claude", id: (await t.add("b")).account!.id });
    const dir = (await t.slot.home())!;
    rmSync(path.join(dir, "projects"));
    mkdirSync(path.join(dir, "projects"));
    expect(lstatSync(path.join((await t.slot.home())!, "projects")).isSymbolicLink()).toBe(true);
    rmSync(path.join(dir, "projects"));
    mkdirSync(path.join(dir, "projects", "own"), { recursive: true });
    writeFileSync(path.join(dir, "projects", "own", "c.jsonl"), "own chat");
    await t.slot.home();
    expect(readFileSync(path.join(t.main, "projects", "own", "c.jsonl"), "utf8")).toBe("own chat");
    expect(t.history()).toBe("history");
    rmSync(dir, { recursive: true, force: true });
    await expect(t.slot.home()).rejects.toMatchObject({ hint: expect.stringContaining("Settings → Accounts") });
  });

  it("starts although an optional folder cannot be shared, and leaves the name of the user's styles free", async () => {
    const t = setup();
    await t.core.accounts.sweep();
    const folder = await t.homes.create();
    const gone = tmp("clacc-gone-");
    symlinkSync(gone, path.join(t.main, "agents"), "junction");
    rmSync(gone, { recursive: true });
    const dir = await t.homes.prepare(folder);
    expect(existsSync(path.join(dir, "projects", "p", "chat.jsonl"))).toBe(true);
    expect(existsSync(path.join(t.main, "output-styles"))).toBe(false);
  });

  it("rules written into the account's CLAUDE.md reach the main one, once, and before the account goes", async () => {
    const t = setup();
    await t.core.accounts.sweep();
    const folder = await t.homes.create();
    const dir = await t.homes.prepare(folder);
    const [mine, main] = [path.join(dir, "CLAUDE.md"), path.join(t.main, "CLAUDE.md")];
    const line = readFileSync(mine, "utf8");
    writeFileSync(main, "- old rule\n");
    writeFileSync(mine, `${line}\n- rule one\n`);
    await t.homes.prepare(folder);
    await t.homes.prepare(folder);
    expect(readFileSync(main, "utf8")).toBe("- old rule\n\n- rule one\n");
    expect(readFileSync(mine, "utf8")).toBe(line);
    // A part of an older line is a rule of its own.
    writeFileSync(mine, "- rule\n");
    await t.homes.prepare(folder);
    expect(readFileSync(main, "utf8")).toBe("- old rule\n\n- rule one\n\n- rule\n");
    writeFileSync(mine, "- rule two\n");
    writeFileSync(path.join(dir, "agent-memory", "note.md"), "learned");
    await t.homes.remove(folder);
    expect(readFileSync(main, "utf8")).toBe("- old rule\n\n- rule one\n\n- rule\n\n- rule two\n");
    expect(readFileSync(path.join(t.main, "agent-memory", "note.md"), "utf8")).toBe("learned");
  });

  it("moves the user's files to the main folder before an account goes, and keeps what it cannot move", async () => {
    const t = setup();
    await t.core.accounts.sweep();
    const folder = await t.homes.create();
    const dir = await t.homes.prepare(folder);
    const put = (d: string, name: string, text: string) => (mkdirSync(path.join(d, path.dirname(name)), { recursive: true }), writeFileSync(path.join(d, name), text));
    put(dir, "output-styles/brief.md", "brief");
    rmSync(path.join(dir, "agents"));
    put(dir, "agents/a.md", "new");
    put(t.main, "agents/a.md", "old");
    rmSync(path.join(t.main, "commands"), { recursive: true });
    const gone = tmp("clacc-gone-");
    symlinkSync(gone, path.join(t.main, "commands"), "junction");
    rmSync(gone, { recursive: true });
    rmSync(path.join(dir, "commands"));
    put(dir, "commands/c.md", "kept");
    put(dir, ".credentials.json", SECRET);
    // The main rules cannot be written either.
    mkdirSync(path.join(t.main, "CLAUDE.md"));
    writeFileSync(path.join(dir, "CLAUDE.md"), "- mine\n");
    await expect(t.homes.remove(folder)).rejects.toThrow("commands");
    await expect(t.homes.remove(folder), "again: no second copy of a.md").rejects.toThrow("commands");
    expect(readFileSync(path.join(t.main, "output-styles", "brief.md"), "utf8")).toBe("brief");
    expect(readdirSync(path.join(t.main, "agents")).map((n) => readFileSync(path.join(t.main, "agents", n), "utf8")).sort()).toEqual(["new", "old"]);
    // The login is gone although the folder stays for the next try.
    expect(readdirSync(dir).sort()).toEqual([".5ilence.json", "CLAUDE.md", "commands"]);
    await t.homes.prepare(folder);
    expect(readFileSync(path.join(dir, "CLAUDE.md"), "utf8")).toBe("- mine\n");
    rmSync(path.join(t.main, "CLAUDE.md"), { recursive: true });
    rmSync(path.join(t.main, "commands"));
    await t.homes.remove(folder);
    expect(readFileSync(path.join(t.main, "commands", "c.md"), "utf8")).toBe("kept");
    expect(readFileSync(path.join(t.main, "CLAUDE.md"), "utf8")).toBe("- mine\n");
    expect(existsSync(dir)).toBe(false);
  });

  it("judges a path behind a link by where it is, and only while the link leads there", async () => {
    const t = setup();
    await t.core.accounts.sweep();
    const folder = await t.homes.create();
    const dir = await t.homes.prepare(folder);
    expect(await asInMain(path.join(dir, "plans", "x.md"), dir, t.main)).toBe(path.join(t.main, "plans", "x.md"));
    const own = path.join(dir, "settings.json");
    expect(await asInMain(own, dir, t.main)).toBe(own);
    const out = path.join(dir, "plans", "..", "settings.json");
    expect(await asInMain(out, dir, t.main)).toBe(out);
    rmSync(path.join(dir, "plans"));
    mkdirSync(path.join(dir, "plans"));
    expect(await asInMain(path.join(dir, "plans", "x.md"), dir, t.main)).toBe(path.join(dir, "plans", "x.md"));
  });

  it("starts Claude in the account's folder, allowed to go on with a chat of the other account", async () => {
    const t = setup();
    await t.core.accounts.sweep();
    const dir = await t.homes.prepare(await t.homes.create());
    const seen: Options[] = [];
    const queryFn = ({ options }: { options: Options }) => {
      seen.push(options);
      return Object.assign((async function* () {})(), { interrupt: async () => {}, close: () => {} }) as unknown as Query;
    };
    const calls: ToolCall[] = [];
    const hooks = { decide: async (c: ToolCall) => (calls.push(c), { action: "deny" as const, reason: "no" }), emit: () => {} };
    const start = { sessionId: "s", cwd: t.main, mode: "agent" as const };
    let account: { home?: string; added: boolean } = { added: false };
    const b = new ClaudeBackend({ queryFn: queryFn as never, env: {}, claudeDir: t.main, account: async () => account });
    await b.start({ ...start, resume: { backendSessionId: "x", fork: false } }, hooks);
    account = { home: dir, added: true };
    await b.start({ ...start, resume: { backendSessionId: "x", fork: false } }, hooks);
    await b.start(start, hooks);
    expect(seen.map((o) => o.env!.CLAUDE_CONFIG_DIR)).toEqual([undefined, dir, dir]);
    expect(seen.map((o) => "allow-account-switch" in o.extraArgs!)).toEqual([false, true, false]);
    const plan = { file_path: path.join(dir, "plans", "x.md"), content: "p" };
    await seen[1]!.canUseTool!("Write", plan, { toolUseID: "1", signal: new AbortController().signal } as never);
    expect(calls[0]!.args.path).toBe(path.join(t.main, "plans", "x.md"));
  });
});
