// Added Codex accounts (T-418.1): folders with real junctions to a made-up main folder; no Codex runs, the logins are made up.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { type Backend, SessionBusy } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import { accountConfig, CodexHomes, mergeIds } from "./codexHome.js";
import type { LoginSpawn } from "./login.js";
import { CodexSlot } from "./slots.js";
import { AccountStore, Vault } from "./vault.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const SECRET = "made-up-codex-token";
const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;
const auth = (who: string) => JSON.stringify({ tokens: { id_token: jwt({ email: `${who}@x.invalid` }), refresh_token: `${SECRET}-${who}`, account_id: `acc-${who}` } });

function setup() {
  const [dataDir, root, main] = [tmp("cxacc-"), tmp("cxacc-root-"), tmp("cxacc-main-")];
  mkdirSync(path.join(main, "sessions", "2027"), { recursive: true });
  writeFileSync(path.join(main, "sessions", "2027", "chat.jsonl"), "history");
  writeFileSync(path.join(main, "auth.json"), auth("a"));
  writeFileSync(path.join(main, "config.toml"), 'model = "m"\n[windows]\nsandbox = "unelevated"\n');
  vi.stubEnv("CODEX_API_KEY", "k");
  const env: NodeJS.ProcessEnv = { SILENCE_CODEX_ACCOUNTS: root, CODEX_HOME: main, CODEX_API_KEY: "k" };
  const homes = new CodexHomes(dataDir, env);
  const slot = new CodexSlot(dataDir, homes);
  const vault = new Vault();
  vault.setKey(randomBytes(32));
  let who = "b";
  let exit = 0;
  const logins: NodeJS.ProcessEnv[] = [];
  let seen = (_home: string) => {};
  let login: string | undefined;
  const loginSpawn: LoginSpawn = (_cli, e) => {
    logins.push(e);
    seen(e.CODEX_HOME!);
    const p = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
    setTimeout(() => {
      if (exit === 0) writeFileSync(path.join(e.CODEX_HOME!, "auth.json"), login ?? auth(who));
      p.emit("exit", exit);
    }, 2);
    return p as never;
  };
  const ctl: { busy?: boolean } = {};
  const starts: Array<{ resume?: string }> = [];
  const codex: Backend = {
    info: fakeInfo("codex"),
    start: async (o, h) => {
      if (ctl.busy && o.resume) throw new SessionBusy("open elsewhere");
      starts.push(o.resume ? { resume: o.resume.backendSessionId } : {});
      return {
        send: async () =>
          void setTimeout(() => {
            h.emit({ type: "ready", backendSessionId: o.resume?.backendSessionId ?? `th${starts.length}`, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
            h.emit({ type: "message", role: "assistant", content: [{ type: "text", text: "ok" }], messageId: "m" });
            h.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
          }, 1),
        interrupt: async () => {},
        close: async () => {},
      };
    },
  };
  const core = createCoreWithSessions({
    host: "test", dataDir, home: tmp("cxacc-home-"), vault,
    accounts: { slots: { codex: slot }, gate: { graceMs: 100, settleMs: 0 }, killTree: async () => {}, loginSpawn },
    sessions: { backends: { codex, claude: { ...codex, info: fakeInfo("claude") } }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("cxacc-claude-") },
  });
  const [x, y] = memoryPair();
  core.server.attach(x);
  const client = new RpcClient(y);
  const events: Array<Record<string, unknown>> = [];
  const errors: string[] = [];
  let ended = () => {};
  let done = () => {};
  client.onNotification((m, p) => {
    const ev = m === "session.event" ? (p as { event: { type: string; message?: string } }).event : undefined;
    if (ev?.type === "error") errors.push(ev.message!);
    if (ev?.type === "done") done();
    if (m !== "accounts.login") return;
    events.push(p as never);
    if ((p as { status: string }).status !== "url") ended();
  });
  const add = async (name: string, code = 0) => {
    [who, exit] = [name, code];
    const end = new Promise<void>((r) => (ended = r));
    await client.call("accounts.add", { cli: "codex" });
    await end;
    return events.at(-1) as { status: string; reason?: string; account?: { id: string } };
  };
  const use = (id: string) => client.call("accounts.switch", { cli: "codex", id });
  const turn = async (sid: string, text: string, cli = "codex") => {
    const end = new Promise<void>((r) => (done = r));
    await client.call("session.prompt", { session_id: sid, text, cli });
    await end;
    await core.sessions.settle();
  };
  type Row = { accounts: Array<{ id: string; email?: string; active: boolean; broken?: boolean }>; shared?: { active: boolean; email?: string; signedOut?: boolean }; supported: boolean };
  const list = async () => (await client.call<{ clis: Array<Row & { cli: string }> }>("accounts.list")).clis.find((c) => c.cli === "codex")!;
  return { signsInWith: (text: string) => void (login = text), onLogin: (f: (home: string) => void) => void (seen = f), dataDir, root, main, env, homes, slot, core, client, logins, events, add, use, list, turn, errors, ctl, starts, store: new AccountStore(dataDir, vault), folders: () => readdirSync(root), at: (f: string) => path.join(root, f) };
}

afterEach(() => void vi.unstubAllEnvs());

describe.skipIf(process.platform !== "win32")("Codex accounts (T-418.1)", () => {
  it("adds and uses an account; the terminal's login keeps every byte, and no token is copied", async () => {
    const t = setup();
    const { account } = await t.add("b");
    expect(await t.list()).toMatchObject({ accounts: [{ email: "b@x.invalid", active: false }], shared: { active: true, email: "a@x.invalid" } });
    expect(t.logins[0]).toMatchObject({ CODEX_SQLITE_HOME: t.main });
    // The terminal's own key is not there to sign in with.
    expect(t.logins[0]!.CODEX_API_KEY).toBeUndefined();
    expect(await t.slot.account()).toBeUndefined();

    await t.use(account!.id);
    const on = (await t.slot.account())!;
    expect(on.env).toMatchObject({ CODEX_HOME: on.home, CODEX_SQLITE_HOME: t.main });
    expect(on.env.CODEX_API_KEY).toBeUndefined();
    for (const name of ["sessions", "archived_sessions", "thread-writer-locks", "skills"]) expect(realpathSync(path.join(on.home, name)), name).toBe(realpathSync(path.join(t.main, name)));
    expect(readFileSync(path.join(on.home, "config.toml"), "utf8")).toBe('cli_auth_credentials_store = "file"\nmodel = "m"\n[windows]\nsandbox = "unelevated"\n');
    expect((await t.list()).shared?.active).toBe(false);
    expect(readFileSync(path.join(t.main, "auth.json"), "utf8")).toBe(auth("a"));
    expect(readFileSync(path.join(on.home, "auth.json"), "utf8")).toBe(auth("b"));
    const kept = (await t.store.get("codex", account!.id)).secret.toString();
    const all = readdirSync(t.dataDir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(path.join(f.parentPath, f.name), "utf8"));
    expect(kept + all.join("\n") + JSON.stringify(t.events)).not.toContain(SECRET);

    await t.use("shared");
    expect(await t.slot.account()).toBeUndefined();
    expect(readFileSync(path.join(t.main, "auth.json"), "utf8")).toBe(auth("a"));
  });

  it("signs in with the user's settings there already, and their database", async () => {
    const t = setup();
    writeFileSync(path.join(t.main, "config.toml"), 'sqlite_home = "db"\n');
    let config = "";
    t.onLogin((home) => (config = readFileSync(path.join(home, "config.toml"), "utf8")));
    await t.use((await t.add("b")).account!.id);
    expect(config).toBe('cli_auth_credentials_store = "file"\n');
    expect(t.logins[0]).toMatchObject({ CODEX_SQLITE_HOME: path.join(t.main, "db") });
    expect((await t.slot.account())!.env).toMatchObject({ CODEX_SQLITE_HOME: path.join(t.main, "db") });
  });

  it("removed: the login is gone, the way to its chats stays, also after more sweeps", async () => {
    const t = setup();
    const { account } = await t.add("b");
    await t.use(account!.id);
    const [folder] = t.folders();
    await t.client.call("accounts.remove", { cli: "codex", id: account!.id });
    expect((await t.list()).shared?.active).toBe(true);
    for (let i = 0; i < 2; i++) {
      expect(readdirSync(t.at(folder!)).sort()).toEqual([".5ilence.json", "archived_sessions", "generated_images", "sessions"]);
      expect(readFileSync(path.join(t.at(folder!), "sessions", "2027", "chat.jsonl"), "utf8")).toBe("history");
      // A Codex left over from a dead core wrote its login once more.
      writeFileSync(path.join(t.at(folder!), "auth.json"), auth("b"));
      await t.core.accounts.sweep();
    }
    expect(existsSync(path.join(t.at(folder!), "auth.json"))).toBe(false);
    await expect(t.homes.open(folder!)).rejects.toMatchObject({ hint: expect.stringContaining("Settings → Accounts") });
    expect(readFileSync(path.join(t.main, "sessions", "2027", "chat.jsonl"), "utf8")).toBe("history");
  });

  it("pictures Codex made are the main folder's: they stay, and the chat still finds them, however they were written", async () => {
    const t = setup();
    const { account } = await t.add("b");
    await t.use(account!.id);
    const dir = (await t.slot.account())!.home;
    writeFileSync(path.join(dir, "generated_images", "one.png"), "1");
    // Made while the folder was no link.
    rmSync(path.join(dir, "generated_images"));
    mkdirSync(path.join(dir, "generated_images"));
    writeFileSync(path.join(dir, "generated_images", "two.png"), "2");
    await t.client.call("accounts.remove", { cli: "codex", id: account!.id });
    for (const at of [t.main, dir]) expect(readdirSync(path.join(at, "generated_images")).sort(), at).toEqual(["one.png", "two.png"]);
  });

  it("signed in to again: same entry, a new folder, and the old one still leads to its chats", async () => {
    const t = setup();
    const first = await t.add("b");
    await t.use(first.account!.id);
    const [old] = t.folders();
    expect((await t.add("b")).account!.id).toBe(first.account!.id);
    const on = (await t.slot.account())!;
    expect(path.basename(on.home)).not.toBe(old);
    expect(readdirSync(t.at(old!)).sort()).toEqual([".5ilence.json", "archived_sessions", "generated_images", "sessions"]);
  });

  it("a sign-in that fails leaves no folder", async () => {
    const t = setup();
    expect(await t.add("b", 1)).toMatchObject({ status: "failed", reason: "failed" });
    expect(t.folders()).toEqual([]);
  });

  it("the account of the terminal can be added too; using and removing it leaves the terminal's login as it is (T-437.1)", async () => {
    const t = setup();
    const { account } = await t.add("a");
    expect(await t.list()).toMatchObject({ accounts: [{ email: "a@x.invalid", active: false }], shared: { active: true, same: account!.id } });
    expect(await t.core.accounts.others("codex")).toEqual([]);
    await t.use(account!.id);
    expect((await t.slot.account())!.home).toBe(t.at(t.folders()[0]!));
    await t.client.call("accounts.remove", { cli: "codex", id: account!.id });
    expect(existsSync(path.join(t.at(t.folders()[0]!), "auth.json"))).toBe(false);
    expect(readFileSync(path.join(t.main, "auth.json"), "utf8")).toBe(auth("a"));
  });

  it("an account saved by an older version asks for a new sign-in, and closes no chat when chosen", async () => {
    const t = setup();
    const { id } = await t.store.put("codex", { key: "codex:acc-b:b@x.invalid", email: "b@x.invalid" }, Buffer.from(auth("b")));
    expect((await t.list()).accounts).toMatchObject([{ id, broken: true, active: false }]);
    const close = vi.spyOn(t.core.sessions, "closeCli");
    await expect(t.use(id)).rejects.toThrow(/sign in to it again/);
    expect(close).not.toHaveBeenCalled();
    expect((await t.add("b")).account!.id).toBe(id);
    expect((await t.store.get("codex", id)).secret.toString()).not.toContain(SECRET);
    await t.use(id);
  });

  it("older copies stay at the next start, the terminal's own account among them: signing in again makes them good (T-437.1)", async () => {
    const t = setup();
    for (const who of ["a", "b"]) await t.store.put("codex", { key: `codex:acc-${who}:${who}@x.invalid`, email: `${who}@x.invalid` }, Buffer.from(auth(who)));
    await t.core.accounts.sweep();
    expect((await t.list()).accounts.map((a) => a.email)).toEqual(["a@x.invalid", "b@x.invalid"]);
    expect((await t.add("a")).status).toBe("done");
    expect((await t.list()).accounts).toMatchObject([{ email: "a@x.invalid" }, { email: "b@x.invalid", broken: true }]);
    expect((await t.list()).accounts[0]).not.toHaveProperty("broken");
    expect(readFileSync(path.join(t.main, "auth.json"), "utf8")).toBe(auth("a"));
  });

  it("all the user has in the main folder comes along, as it is now; what is an account's own does not", async () => {
    const t = setup();
    const put = (name: string, text = name) => (mkdirSync(path.dirname(path.join(t.main, name)), { recursive: true }), writeFileSync(path.join(t.main, name), text));
    const files = ["AGENTS.override.md", "hooks.json", ".env", "later.json"];
    for (const f of [...files, "agents/one.toml", "later/x"]) put(f);
    const own = [".credentials.json", "models_cache.json", "state_5.sqlite", "logs_2.sqlite-wal", "history.jsonl", "auth.lock", "log/a.log", ".sandbox/x"];
    for (const f of own) put(f);
    writeFileSync(path.join(t.main, "big.bin"), Buffer.alloc(1024 * 1024 + 1));
    await t.use((await t.add("b")).account!.id);
    const { home } = (await t.slot.account())!;
    for (const f of [...files, "agents/one.toml", "later/x"]) expect(readFileSync(path.join(home, f), "utf8"), f).toBe(f);
    for (const f of [...own, "big.bin"]) expect(existsSync(path.join(home, f)), f).toBe(false);
    // Changed and taken out there: the same here. What Codex made here itself stays.
    writeFileSync(path.join(home, "made-here.json"), "x");
    put("hooks.json", "new");
    rmSync(path.join(t.main, "later.json"));
    await t.slot.account();
    expect(readFileSync(path.join(home, "hooks.json"), "utf8")).toBe("new");
    expect(existsSync(path.join(home, "later.json"))).toBe(false);
    expect(existsSync(path.join(home, "made-here.json"))).toBe(true);
    // A folder Codex made here goes to the main one before the account goes, its own ones do not.
    for (const d of ["fresh", ".secret", "cache"]) (mkdirSync(path.join(home, d)), writeFileSync(path.join(home, d, "f"), d));
    await t.client.call("accounts.remove", { cli: "codex", id: (await t.list()).accounts[0]!.id });
    expect(readFileSync(path.join(t.main, "fresh", "f"), "utf8")).toBe("fresh");
    for (const d of [".secret", "cache", "made-here.json"]) expect(existsSync(path.join(t.main, d)), d).toBe(false);
    for (const f of ["agents/one.toml", "later/x"]) expect(readFileSync(path.join(t.main, f), "utf8")).toBe(f);
    expect(readdirSync(home).sort()).toEqual([".5ilence.json", "archived_sessions", "generated_images", "sessions"]);
  });

  it("a file that cannot be copied keeps nobody from Codex", async () => {
    const t = setup();
    writeFileSync(path.join(t.main, "held.json"), "x");
    writeFileSync(path.join(t.main, "later.json"), "y");
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await t.use((await t.add("b")).account!.id);
    const { home } = (await t.slot.account())!;
    rmSync(path.join(home, "held.json"));
    // A folder in its place: no file can be written there.
    mkdirSync(path.join(home, "held.json", "x"), { recursive: true });
    writeFileSync(path.join(t.main, "later.json"), "z");
    await t.slot.account();
    expect(readFileSync(path.join(home, "later.json"), "utf8")).toBe("z");
    expect(warned.mock.calls.join()).toContain("held.json");
    // Taken out in the main folder: this copy cannot go now, and goes once it can.
    rmSync(path.join(t.main, "held.json"));
    await t.slot.account();
    expect(existsSync(path.join(home, "held.json"))).toBe(true);
    rmSync(path.join(home, "held.json"), { recursive: true });
    writeFileSync(path.join(home, "held.json"), "old");
    await t.slot.account();
    expect(existsSync(path.join(home, "held.json"))).toBe(false);
    warned.mockRestore();
  });

  it("a login without a name, an API key, is an account too", async () => {
    const t = setup();
    t.signsInWith(JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: SECRET }));
    const { account } = await t.add("b");
    await t.use(account!.id);
    expect((await t.list()).accounts).toMatchObject([{ active: true }]);
    expect((await t.store.get("codex", account!.id)).secret.toString()).not.toContain(SECRET);
    // The same key again is the same account, and the terminal's own can be added.
    expect((await t.add("b")).account!.id).toBe(account!.id);
    writeFileSync(path.join(t.main, "auth.json"), JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: "the terminal's" }));
    t.signsInWith(JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: "the terminal's" }));
    const own = await t.add("b");
    expect(own.account!.id).not.toBe(account!.id);
    expect(await t.list()).toMatchObject({ shared: { same: own.account!.id } });
  });

  it("the keyring in the user's settings keeps nobody on an account", async () => {
    const t = setup();
    const { account } = await t.add("b");
    await t.use(account!.id);
    writeFileSync(path.join(t.main, "config.toml"), 'cli_auth_credentials_store = "keyring"\n');
    expect(readFileSync(path.join((await t.slot.account())!.home, "config.toml"), "utf8")).toBe('cli_auth_credentials_store = "file"\n');
    expect(await t.list()).toMatchObject({ supported: true, shared: { active: false } });
    await t.use("shared");
  });

  it("what Codex made itself under a shared name goes to the main folder; its locks do not", async () => {
    const t = setup();
    const { account } = await t.add("b");
    await t.use(account!.id);
    const dir = (await t.slot.account())!.home;
    for (const name of ["sessions", "thread-writer-locks"]) {
      rmSync(path.join(dir, name));
      mkdirSync(path.join(dir, name));
      writeFileSync(path.join(dir, name, "own"), name);
    }
    await t.slot.account();
    expect(readFileSync(path.join(t.main, "sessions", "own"), "utf8")).toBe("sessions");
    expect(existsSync(path.join(t.main, "thread-writer-locks", "own"))).toBe(false);
    for (const name of ["sessions", "thread-writer-locks"]) expect(lstatSync(path.join(dir, name)).isSymbolicLink()).toBe(true);
  });

  it("does not open Codex when the chats cannot be shared", async () => {
    const t = setup();
    const { account } = await t.add("b");
    rmSync(path.join(t.main, "archived_sessions"), { recursive: true, force: true });
    writeFileSync(path.join(t.main, "archived_sessions"), "a file");
    await expect(t.use(account!.id)).rejects.toThrow();
    expect((await t.list()).shared?.active).toBe(true);
  });

  it("a chat another Codex has open: an error, and the same conversation once it is free, also after another AI", async () => {
    const t = setup();
    const sid = (await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("cxacc-ws-"), backend: "codex" })).session_id;
    await t.turn(sid, "first");
    await t.use((await t.add("b")).account!.id);
    t.ctl.busy = true;
    await t.turn(sid, "x");
    expect(t.errors).toEqual(["open elsewhere"]);
    expect(t.starts).toEqual([{}]);
    t.ctl.busy = false;
    await t.turn(sid, "second");
    expect(t.starts.at(-1)).toEqual({ resume: "th1" });

    await t.turn(sid, "to the other", "claude");
    const n = t.starts.length;
    t.ctl.busy = true;
    await t.turn(sid, "back").catch(() => undefined);
    expect(t.errors).toHaveLength(2);
    expect(t.starts).toHaveLength(n);
    t.ctl.busy = false;
    await t.turn(sid, "back", "codex");
    expect(t.starts.at(-1)).toEqual({ resume: "th1" });
  });
});

describe("files of an account's folder", () => {
  it("the login goes to a file, the database where the user's settings have it, and files they name are found", () => {
    const main = tmp("cxacc-cfg-");
    writeFileSync(path.join(main, "mine.md"), "x");
    const conf = (toml: string) => accountConfig(toml, main);
    const FILE = 'cli_auth_credentials_store = "file"\n';
    expect(conf('a = 1\ncli_auth_credentials_store = "keyring"\n[t]\ncli_auth_credentials_store = "x"')).toEqual({ text: `${FILE}a = 1\n[t]\ncli_auth_credentials_store = "x"` });
    expect(conf("sqlite_home = 'db'\nb = 2")).toEqual({ text: `${FILE}b = 2`, database: path.join(main, "db") });
    expect(conf(`sqlite_home = ${JSON.stringify(path.join(main, "abs"))} # mine`).database).toBe(path.join(main, "abs"));
    expect(conf('sqlite_home = "~/db"').database).toBe(path.join(os.homedir(), "db"));
    expect(conf('model_instructions_file = "mine.md" # note').text).toBe(`${FILE}model_instructions_file = ${JSON.stringify(path.join(main, "mine.md"))} # note`);
    // A text or a list over several lines is no table, and no setting stands in it.
    const text = 'i = """\n[Rules]\nsqlite_home = "no"\n\\""" still\n"""\nl = [\n  "a", # ]\n  [1],\n]\n';
    expect(conf(`${text}cli_auth_credentials_store = "keyring"\nsqlite_home = "db"\n[t]\nsqlite_home = "x"`)).toEqual({ text: `${FILE}${text}[t]\nsqlite_home = "x"`, database: path.join(main, "db") });
    for (const same of ['model_instructions_file = "gone.md"', 'x = "mine.md"', "y_file = [1]"]) expect(conf(same).text).toBe(FILE + same);
  });

  it("sandbox ids: the main folder's first, those of other workspaces stay", () => {
    expect(JSON.parse(mergeIds('{"workspace":"M","by":{"a":"1"}}', '{"workspace":"B","by":{"a":"2","b":"3"}}'))).toEqual({ workspace: "M", by: { a: "1", b: "3" } });
    for (const bad of [null, "", "no json"]) expect(mergeIds('{"workspace":"M"}', bad)).toBe('{"workspace":"M"}');
    expect(mergeIds("old format", "{}")).toBe("old format");
  });
});
