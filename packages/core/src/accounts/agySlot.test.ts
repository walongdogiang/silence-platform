// agy accounts (T-227.4): token files in the core's own agy folder; the terminal's login is never touched.
import { existsSync, mkdtempSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { AGY_ACCOUNT_FILE, AGY_FILE_LOGIN, AGY_SESSION_FILE, AGY_TOKEN_FILE, agyAccountEnv, agyLoginHint } from "../backends/agy/account.js";
import type { Backend } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { TMP_PREFIX, type LoginSpawn } from "./login.js";
import { AgySlot, agyEmail } from "./slots.js";
import { Vault } from "./vault.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
/** The shape of a real agy 1.6.0 token file. */
const token = (who: string, n = 0) => JSON.stringify({ token: { access_token: `AT-${who}-${n}`, token_type: "Bearer", refresh_token: `RT-${who}-${n}`, expiry: "2099-01-01T00:00:00Z" }, auth_method: "consumer", unified: true, id_token_email: `${who}@x.invalid`, tier_display_name: "t" });

function setup() {
  const dataDir = tmp("agyacc-");
  const dir = path.join(dataDir, "agy");
  const vault = new Vault();
  vault.setKey(randomBytes(32));
  let who = "a";
  const slot = new AgySlot(dir, {}, async () => `Signed in as ${who}@x.invalid (Google OAuth).\n`);
  const seen: NodeJS.ProcessEnv[] = [];
  const loginSpawn: LoginSpawn = (_cli, env) => {
    seen.push(env);
    const p = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
    setTimeout(async () => {
      p.stdout.write("Opening browser. If it didn't open, visit:\n  https://accounts.google.com/o/oauth2/auth?x=1\n");
      const f = path.join(env.USERPROFILE!, ".gemini", AGY_TOKEN_FILE);
      await mkdir(path.dirname(f), { recursive: true });
      await writeFile(f, token(who));
      p.emit("exit", 0);
    }, 2);
    return p as never;
  };
  const agy: Backend = { info: fakeInfo("agy"), start: async () => Promise.reject(new Error("not used")) };
  const core = createCoreWithSessions({
    host: "test", dataDir, home: tmp("agyacc-home-"), vault,
    accounts: { slots: { agy: slot }, gate: { graceMs: 100, settleMs: 0 }, killTree: async () => {}, loginSpawn },
    sessions: { backends: { agy }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("agyacc-claude-") },
  });
  const [x, y] = memoryPair();
  core.server.attach(x);
  const client = new RpcClient(y);
  const ends: Array<(e: { status: string; account?: { id: string } }) => void> = [];
  client.onNotification((m, p) => {
    if (m === "accounts.login" && !["url", "checking"].includes((p as { status: string }).status)) ends.shift()?.(p as never);
  });
  const add = async (name: string) => {
    who = name;
    const end = new Promise<{ status: string; account?: { id: string } }>((r) => ends.push(r));
    await client.call("accounts.add", { cli: "agy" });
    const e = await end;
    expect(e.status).toBe("done");
    return e.account!.id;
  };
  const list = async () => (await client.call<{ clis: Array<{ cli: string; accounts: Array<{ id: string; email?: string; active: boolean }>; shared?: { active: boolean } }> }>("accounts.list")).clis[0]!;
  const use = (id: string) => client.call("accounts.switch", { cli: "agy", id });
  return { core, client, dir, dataDir, slot, seen, add, list, use, file: path.join(dir, AGY_TOKEN_FILE) };
}

describe("agy accounts (T-227.4)", () => {
  it("adds accounts in a temp home, leaves the terminal's login in use, stores no plain token", async () => {
    const t = setup();
    await t.add("a");
    await t.add("b");
    expect(t.seen[0]).toMatchObject({ [AGY_FILE_LOGIN]: "true", HOME: t.seen[0]!.USERPROFILE });
    expect(existsSync(t.seen[0]!.USERPROFILE!)).toBe(false);
    const l = await t.list();
    expect(l.accounts.map((a) => [a.email, a.active])).toEqual([["a@x.invalid", false], ["b@x.invalid", false]]);
    expect(l.shared).toMatchObject({ active: true, email: "b@x.invalid" });
    expect(agyAccountEnv(t.dir, {})[AGY_FILE_LOGIN]).toBeUndefined();
    // The folder the AI was asked in goes just after the answer.
    await vi.waitFor(async () => expect((await readdir(path.join(t.dataDir, "accounts"))).filter((f) => f.startsWith(TMP_PREFIX))).toEqual([]), 5_000);
    const files = (await readdir(t.dataDir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile());
    for (const f of files) expect((await readFile(path.join(f.parentPath, f.name))).includes("RT-"), f.name).toBe(false);
  });

  it("switches between accounts, keeps the refreshed token, and goes back to the terminal's login", async () => {
    const t = setup();
    const a = await t.add("a");
    const b = await t.add("b");
    await t.use(a);
    expect(await readFile(t.file, "utf8")).toBe(token("a"));
    expect(existsSync(path.join(t.dir, AGY_SESSION_FILE))).toBe(true);
    expect(agyAccountEnv(t.dir, {})[AGY_FILE_LOGIN]).toBe("true");
    await writeFile(t.file, token("a", 5)); // agy refreshed it
    await t.use(b);
    expect(await readFile(t.file, "utf8")).toBe(token("b"));
    expect((await t.list()).accounts.map((x) => x.active)).toEqual([false, true]);
    await t.use(a);
    expect(await readFile(t.file, "utf8")).toBe(token("a", 5));
    await t.use("shared");
    expect(existsSync(t.file)).toBe(false);
    expect(existsSync(path.join(t.dir, AGY_SESSION_FILE))).toBe(false);
    expect((await t.list()).shared).toMatchObject({ active: true });
    expect((await t.list()).accounts).toHaveLength(2);
  });

  it("signed in to again while another account is in use: it is not left out any more (T-418.3)", async () => {
    const t = setup();
    const a = await t.add("a");
    await t.use(await t.add("b"));
    const { table } = t.core.sessions.limits;
    table.notReady({ cli: "agy", account: a });
    expect(await t.add("a")).toBe(a);
    expect(table.get({ cli: "agy", account: a })).toEqual({});
  });

  it("removing the account in use goes back to the terminal's login and leaves no token", async () => {
    const t = setup();
    const a = await t.add("a");
    await t.use(a);
    await t.client.call("accounts.remove", { cli: "agy", id: a });
    expect(existsSync(t.file)).toBe(false);
    expect(await t.list()).toMatchObject({ accounts: [], shared: { active: true } });
  });

  it("a token agy dropped never falls back to the terminal's account by itself", async () => {
    const t = setup();
    await t.use(await t.add("a"));
    await rm(t.file);
    expect(agyAccountEnv(t.dir, {})[AGY_FILE_LOGIN]).toBe("true");
    expect((await t.list()).shared).toMatchObject({ active: false });
  });

  it("a damaged token is never saved over the good copy, and does not block a switch", async () => {
    const t = setup();
    const a = await t.add("a");
    const b = await t.add("b");
    await t.use(a);
    await writeFile(t.file, '{"tok');
    await t.core.accounts.saveBack("agy");
    await t.use(b);
    expect((await t.list()).accounts).toHaveLength(2);
    await t.use(a);
    expect(await readFile(t.file, "utf8")).toBe(token("a"));
  });

  it("logging in again to the account in use puts the new login in place", async () => {
    const t = setup();
    const a = await t.add("a");
    await t.use(a);
    await writeFile(t.file, token("a", 9)); // the old login, about to be replaced
    expect(await t.add("a")).toBe(a);
    await t.core.accounts.saveBack("agy");
    expect(await readFile(t.file, "utf8")).toBe(token("a"));
    await t.use("shared");
    await t.use(a);
    expect(await readFile(t.file, "utf8")).toBe(token("a"));
  });

  it("a switch that fails half-way leaves the account that was in use", async () => {
    const t = setup();
    const a = await t.add("a");
    const b = await t.add("b");
    await t.use(a);
    await t.core.accounts["o"].store.put("agy", { key: "agy:b@x.invalid" }, Buffer.from(JSON.stringify({ key: "agy:b@x.invalid", token: 5 })));
    await expect(t.use(b)).rejects.toThrow();
    expect((await t.list()).accounts.map((x) => x.active)).toEqual([true, false]);
    // The write itself failing: a folder sits where the token file goes.
    const w = t.slot as unknown as { file: string };
    const good = await readFile(t.file, "utf8");
    let calls = 0;
    Object.defineProperty(w, "file", { get: () => (calls++ === 1 ? path.join(t.dir, "no", "\0bad") : t.file), configurable: true });
    await expect(t.slot.write(Buffer.from(JSON.stringify({ key: "agy:b@x.invalid", token: Buffer.from(token("b")).toString("base64") })))).rejects.toThrow();
    expect(await readFile(t.file, "utf8")).toBe(good);
    expect(await t.slot.usesShared()).toBe(false);
  });

  it("a login that needs renewing names the right place", async () => {
    const t = setup();
    expect(agyLoginHint(t.dir)).toContain("run `agy` once");
    await t.use(await t.add("a"));
    expect(agyLoginHint(t.dir)).toContain("Settings → Accounts");
  });

  it("at start, a token left without a name by a cut-short switch is removed", async () => {
    const t = setup();
    await t.use(await t.add("a"));
    await rm(path.join(t.dir, AGY_ACCOUNT_FILE));
    await t.core.accounts.sweep();
    expect(existsSync(t.file)).toBe(false);
  });

  it("asks who the terminal's login is, without the file mode, and not on every call", async () => {
    const envs: NodeJS.ProcessEnv[] = [];
    const answers = ["Signed in as T@x.invalid (Google OAuth).", "Error: not signed in; run 'agy login' to sign in", "boom"];
    const ask = (i: number) => new AgySlot(tmp("agyacc-"), { [AGY_FILE_LOGIN]: "true", X: "1" }, async (env) => (envs.push(env), answers[i]!));
    const s = ask(0);
    expect(await s.sharedWho()).toEqual({ email: "t@x.invalid", key: "agy:t@x.invalid" });
    await s.sharedWho();
    expect(envs).toEqual([{ X: "1" }]);
    expect(await ask(1).sharedWho()).toEqual({ signedOut: true });
    expect(await ask(2).sharedWho()).toEqual({});
  });

  it("uses the file names agy writes", () => {
    expect(AGY_TOKEN_FILE.replaceAll("\\", "/")).toBe("antigravity-cli/antigravity-oauth-token-unified");
    expect(AGY_SESSION_FILE.replaceAll("\\", "/")).toBe("antigravity-cli/antigravity-oauth-token-unified-session");
  });

  it("takes the email from the token file, else asks agy", async () => {
    const dir = tmp("agyacc-");
    let asked = 0;
    const slot = new AgySlot(dir, {}, async () => (asked++, "Signed in as s@x.invalid (Google OAuth)."));
    expect(slot.identity(await slot.adopt(dir, Buffer.from(token("T"))))).toEqual({ key: "agy:t@x.invalid", email: "t@x.invalid" });
    expect(asked).toBe(0);
    expect(slot.identity(await slot.adopt(dir, Buffer.from("{}")))).toMatchObject({ email: "s@x.invalid" });
  });

  it("reads the email from agy's status line", () => {
    expect(agyEmail("Signed in as Some.One@Example.com (Google OAuth).")).toBe("some.one@example.com");
    expect(agyEmail("Error: not signed in; run 'agy login' to sign in")).toBeUndefined();
  });

  it("an inherited file-login variable never changes the terminal's login mode", () => {
    expect(agyAccountEnv(tmp("agyacc-"), { [AGY_FILE_LOGIN]: "true", X: "1" })).toEqual({ X: "1" });
  });
});
