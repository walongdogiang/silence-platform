// Adding an agy account that Google wants verified first (T-421): the steps in Settings, and that the link stays in the core.
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REMOTE_ALLOW } from "../api/remote.js";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { AGY_ACCOUNT_FILE, AGY_PLAIN_TOKEN_FILE, AGY_TOKEN_FILE } from "../backends/agy/account.js";
import { LoginNeeded, OutOfQuota, VerifyNeeded, type Backend } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import { TMP_PREFIX, type LoginSpawn } from "./login.js";
import * as slots from "./slots.js";
import { Heard, tryAgy } from "./tryAccount.js";
import { Vault } from "./vault.js";

vi.mock("./slots.js", { spy: true });

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const SECRET = "SECRETLINK";
const DEMAND = (host: string) => `Error: Account verification is required for your personal Antigravity plan. Verify your account to continue. (https://${host}/v3/signin/continue?plt=${SECRET})\n`;
type Ev = { status: string; login_id: string; reason?: string; link?: boolean; opened?: boolean; check?: unknown; missed?: string; account?: { id: string; email?: string; active: boolean } };

afterEach(() => void vi.restoreAllMocks());

function setup() {
  const dataDir = tmp("signin-");
  const vault = new Vault();
  vault.setKey(randomBytes(32));
  /** What each `agy login` does next: refuses, hangs, or signs `who` in. */
  let next: { refuse?: string; hang?: true; who?: string; words?: string; /** The browser opened first. */ page?: true } = {};
  /** As above, for the login command from before. */
  let nextOld: typeof next | undefined;
  const ran: string[] = [];
  let says = "";
  let logins = 0;
  const loginSpawn: LoginSpawn = (_cli, env, old) => {
    logins++;
    ran.push(old ? "old" : "new");
    const now = (old && nextOld) || next;
    const p = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => p.emit("exit", null) });
    setTimeout(async () => {
      if (now.page) p.stdout.write("http://127.0.0.1:1/a\n");
      if (now.hang) return;
      if (now.words) {
        p.stderr.end(`Error: ${now.words}\n`);
        p.stdout.end();
        return p.emit("exit", 2);
      }
      if (now.refuse) {
        p.stderr.end(DEMAND(now.refuse));
        p.stdout.end();
        return p.emit("exit", 1);
      }
      const f = path.join(env.USERPROFILE!, ".gemini", old ? AGY_TOKEN_FILE : AGY_PLAIN_TOKEN_FILE);
      await mkdir(path.dirname(f), { recursive: true });
      await writeFile(f, JSON.stringify({ token: { access_token: "AT", refresh_token: "RT" }, id_token_email: `${now.who}@x.invalid` }));
      p.emit("exit", 0);
    }, 2);
    return p as never;
  };
  let trouble: Error | undefined;
  let answer: Promise<void> = Promise.resolve();
  let starts = 0;
  const agy: Backend = {
    info: fakeInfo("agy"),
    start: async (_o, hooks) => {
      starts++;
      await answer;
      if (trouble) throw trouble;
      return {
        send: async () => {
          hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text: "ok" }], messageId: "m" });
          hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
        },
        interrupt: async () => {},
        close: async () => {},
      };
    },
  };
  const core = createCoreWithSessions({
    host: "test", dataDir, home: tmp("signin-home-"), vault,
    accounts: { slots: { agy: new slots.AgySlot(path.join(dataDir, "agy"), {}, async () => "Not signed in.\n") }, gate: { graceMs: 100, settleMs: 0 }, loginSpawn, agySays: () => says },
    sessions: { backends: { agy }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("signin-claude-") },
  });
  const client = (origin: "local" | "remote") => {
    const [x, y] = memoryPair();
    core.server.attach(x, origin === "remote" ? { origin, allow: REMOTE_ALLOW } : {});
    return new RpcClient(y);
  };
  const studio = client("local");
  const phone = client("remote");
  const evs: Ev[] = [];
  const phoneSaw: unknown[] = [];
  studio.onNotification((m, p) => m === "accounts.login" && evs.push(p as Ev));
  phone.onNotification((...a) => phoneSaw.push(a));
  const until = (status: string, n = 1) => vi.waitFor(() => (expect(evs.filter((e) => e.status === status).length).toBeGreaterThanOrEqual(n), evs.filter((e) => e.status === status).at(-1)!), 5000);
  const add = async (more: object = {}) => (await studio.call<{ login_id: string }>("accounts.add", { cli: "agy", ...more })).login_id;
  const open = (login_id: string) => studio.call<{ url: string }>("accounts.verify_link", { cli: "agy", login_id });
  const goOn = (login_id: string) => studio.call("accounts.verify_continue", { cli: "agy", login_id });
  const state = async () => (await studio.call<{ clis: Array<{ login?: object; accounts: Array<{ id: string; email?: string; active: boolean }> }> }>("accounts.list")).clis[0]!;
  return {
    core, dataDir, studio, phone, phoneSaw, evs, until, add, open, goOn, state,
    next: (n: typeof next, before?: typeof next) => ((next = n), (nextOld = before)), ran, says: (host = "") => (says = host && DEMAND(host)), logins: () => logins, starts: () => starts,
    trouble: (e?: Error) => (trouble = e), slow: (p: Promise<void>) => (answer = p),
  };
}
const GOOGLE = "accounts.google.com";
/** The folder an AI was asked in goes just after the answer. */
const swept = (dataDir: string) => vi.waitFor(async () => expect((await readdir(path.join(dataDir, "accounts"))).filter((f) => f.startsWith(TMP_PREFIX))).toEqual([]), 5_000);

describe("an account to verify, while signing in", () => {
  it("Verify, Continue, Ready: under one sign-in, which Settings finds again when opened anew", async () => {
    const t = setup();
    t.next({ refuse: GOOGLE });
    const id = await t.add();
    expect(await t.until("verify")).toEqual({ cli: "agy", login_id: id, status: "verify", link: true, opened: false });
    expect((await t.state()).login).toEqual({ login_id: id, verify: { link: true, opened: false } });
    expect((await t.open(id)).url).toContain(SECRET);
    expect((await t.open(id)).url).toContain(SECRET);
    expect((await t.state()).login).toEqual({ login_id: id, verify: { link: true, opened: true } });
    // Not done there yet: the same question again, with a new link.
    await t.goOn(id);
    await vi.waitFor(async () => expect((await t.state()).login).toEqual({ login_id: id, verify: { link: true, opened: false } }));
    let go!: () => void;
    t.slow(new Promise((r) => (go = r)));
    t.next({ who: "a" });
    await Promise.all([t.goOn(id), t.goOn(id)]);
    expect(await t.until("checking")).toMatchObject({ login_id: id, account: { email: "a@x.invalid" } });
    expect(t.logins(), "two clicks sign in once").toBe(3);
    expect(await t.state()).toMatchObject({ login: { login_id: id, checking: true }, accounts: [{ email: "a@x.invalid", active: false }] });
    go();
    expect(await t.until("done")).toMatchObject({ login_id: id, account: { email: "a@x.invalid", active: false }, check: { state: "ok" } });
    expect((await t.state()).login).toBeUndefined();
  });

  it("an account that needs nothing goes straight to its answer; without one it is saved all the same", async () => {
    const t = setup();
    t.next({ who: "a" });
    await t.add();
    expect(await t.until("done")).toMatchObject({ check: { state: "ok" } });
    expect(t.evs.map((e) => e.status)).toEqual(["checking", "done"]);
    for (const [e, why] of [[new OutOfQuota("none left"), "quota"], [new LoginNeeded("x", "x"), "login"], [new Error("broken"), "failed"]] as const) {
      t.trouble(e);
      const n = t.evs.filter((x) => x.status === "done").length;
      await t.add();
      expect(await t.until("done", n + 1)).toMatchObject({ check: { state: "refused", why } });
    }
    expect((await t.state()).accounts).toHaveLength(1);
    // That was about this account, not about the one in use.
    expect(await t.studio.call("ai.list")).not.toMatchObject({ ais: [{ needsVerify: true }] });
  });

  it("Cancel ends it in either step, and a new one can begin", async () => {
    const t = setup();
    t.next({ refuse: GOOGLE });
    const id = await t.add();
    await t.until("verify");
    await expect(t.add()).rejects.toMatchObject({ data: { code: "login_running" } });
    await t.studio.call("accounts.add_cancel", { cli: "agy" });
    expect(await t.until("failed")).toMatchObject({ reason: "cancelled" });
    await expect(t.open(id)).rejects.toMatchObject({ data: { code: "no_link" } });
    await t.goOn(id);
    expect(t.logins()).toBe(1);
    const again = await t.add();
    await t.studio.call("accounts.add_cancel", { cli: "agy", login_id: id });
    expect((await t.state()).login, "Cancel of the one before").toMatchObject({ login_id: again });
    await t.until("verify", 2);
    t.next({ hang: true });
    await t.goOn(again);
    await t.studio.call("accounts.add_cancel", { cli: "agy" });
    await t.until("failed", 2);
    expect((await t.state()).login).toBeUndefined();
  });

  it("Cancel counts also while the folder of a refused login is still being removed", async () => {
    let gone!: () => void;
    vi.spyOn(slots, "removeTemp").mockImplementationOnce(() => new Promise((r) => (gone = r)));
    const t = setup();
    t.next({ refuse: GOOGLE });
    await t.add();
    await vi.waitFor(() => expect(gone).toBeDefined());
    await t.studio.call("accounts.add_cancel", { cli: "agy" });
    gone();
    expect(await t.until("failed")).toMatchObject({ reason: "cancelled" });
    expect(t.evs.map((e) => e.status)).toEqual(["failed"]);
    expect((await t.state()).login).toBeUndefined();
  });

  it("a link that is too old, or leads elsewhere, is not there to open; Continue still works", async () => {
    const t = setup();
    t.next({ refuse: "evil.example" });
    const id = await t.add();
    expect(await t.until("verify")).toMatchObject({ link: false });
    await expect(t.open(id)).rejects.toMatchObject({ data: { code: "no_link" } });
    const timers = vi.spyOn(globalThis, "setTimeout");
    t.next({ refuse: GOOGLE });
    await t.goOn(id);
    await vi.waitFor(() => expect(t.evs.at(-1)).toMatchObject({ status: "verify", link: true }));
    // The two of ten minutes: the login's own, then the link's.
    const tooOld = timers.mock.calls.filter(([, ms]) => ms === 600_000).at(-1)![0] as () => void;
    timers.mockRestore();
    tooOld();
    await vi.waitFor(() => expect(t.evs.at(-1)).toMatchObject({ status: "verify", link: false }));
    await expect(t.open(id)).rejects.toMatchObject({ data: { code: "no_link" } });
    t.next({ who: "a" });
    await t.goOn(id);
    expect(await t.until("done")).toMatchObject({ check: { state: "ok" } });
  });

  it("another account than the one it is about is refused, and not saved", async () => {
    const t = setup();
    t.next({ who: "b" });
    await t.add({ expect: "A@x.invalid" });
    expect((await t.state()).login).toMatchObject({ expect: "A@x.invalid" });
    expect(await t.until("failed")).toMatchObject({ reason: "other_account", detail: "A@x.invalid" });
    expect(await t.state()).toMatchObject({ accounts: [] });
    expect(t.starts()).toBe(0);
    t.next({ who: "a" });
    await t.add({ expect: "A@x.invalid" });
    expect(await t.until("done")).toMatchObject({ account: { email: "a@x.invalid" } });
  });

  it("the account in use, whose login agy dropped meanwhile, gets the new one put in place", async () => {
    const t = setup();
    t.next({ who: "a" });
    await t.add();
    const { account } = await t.until("done");
    await t.studio.call("accounts.switch", { cli: "agy", id: account!.id });
    const file = path.join(t.dataDir, "agy", AGY_PLAIN_TOKEN_FILE);
    rmSync(file);
    await t.add({ expect: "a@x.invalid" });
    expect(await t.until("done", 2)).toMatchObject({ account: { active: true } });
    expect(existsSync(file)).toBe(true);
  });

  it("the link is in no event, list, log or file, and the phone gets nothing", async () => {
    const log = (["log", "warn", "error", "info"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    const t = setup();
    t.next({ refuse: GOOGLE });
    const id = await t.add();
    await t.until("verify");
    const listed = JSON.stringify(await t.state());
    await t.open(id);
    await t.goOn(id);
    await t.until("verify", 3);
    for (const m of ["accounts.verify_link", "accounts.verify_continue"]) await expect(t.phone.call(m, { cli: "agy", login_id: id })).rejects.toMatchObject({ code: expect.any(Number) });
    await t.studio.call("accounts.add_cancel", { cli: "agy" });
    await t.until("failed");
    await new Promise((r) => setTimeout(r, 50));
    expect(JSON.stringify([t.evs, listed, t.phoneSaw, log.map((l) => l.mock.calls)])).not.toContain(SECRET);
    expect(JSON.stringify(t.phoneSaw)).not.toContain("accounts.login");
    await swept(t.dataDir);
    const files = (await readdir(t.dataDir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
    const texts = files.map((f) => readFileSync(f, "utf8"));
    expect(texts.join("\n"), "it was noted that the page was opened").toContain("account_verify_page");
    for (const s of texts) expect(s).not.toContain(SECRET);
  });
});

describe("an account to verify, whose login was saved at once (T-422)", () => {
  const demand = new VerifyNeeded("Verify your account to continue", { saved: true });

  it("Continue asks again and needs no browser; the page is the one agy named", async () => {
    const t = setup();
    t.next({ who: "a" });
    t.trouble(demand);
    t.says(GOOGLE);
    const id = await t.add();
    expect(await t.until("verify")).toEqual({ cli: "agy", login_id: id, status: "verify", link: true, opened: false, saved: true });
    expect(await t.state()).toMatchObject({ login: { login_id: id, verify: { link: true, opened: false, saved: true } }, accounts: [{ email: "a@x.invalid" }] });
    expect((await t.open(id)).url).toContain(SECRET);
    await t.goOn(id);
    await t.until("verify", 3);
    t.trouble();
    await Promise.all([t.goOn(id), t.goOn(id)]);
    expect(await t.until("done")).toMatchObject({ login_id: id, check: { state: "ok" }, account: { email: "a@x.invalid" } });
    expect(t.ran, "signed in once").toEqual(["new"]);
    expect(t.starts(), "two clicks ask once").toBe(3);
    expect((await t.state()).accounts).toHaveLength(1);
    expect(JSON.stringify(t.evs)).not.toContain(SECRET);
    await swept(t.dataDir);
    for (const f of (await readdir(t.dataDir, { recursive: true, withFileTypes: true })).filter((x) => x.isFile())) expect(readFileSync(path.join(f.parentPath, f.name), "utf8")).not.toContain(SECRET);
  });

  it("agy named no page: the login command from before has it, once; Continue then asks again", async () => {
    const t = setup();
    t.next({ who: "a" }, { refuse: GOOGLE });
    t.trouble(demand);
    const id = await t.add();
    expect(await t.until("browser")).toMatchObject({ expect: "a@x.invalid" });
    expect(await t.until("verify")).toMatchObject({ link: true, saved: true });
    t.trouble();
    await t.goOn(id);
    expect(await t.until("done")).toMatchObject({ check: { state: "ok" } });
    expect(t.ran).toEqual(["new", "old"]);
  });

  it("agy says it in other words, or that nobody is signed in: the command from before is asked, which knows", async () => {
    for (const e of [new LoginNeeded("Authentication required", "add it again"), demand]) {
      const t = setup();
      t.next({ who: "a" }, { refuse: GOOGLE });
      t.trouble(e);
      const id = await t.add();
      expect(await t.until("verify")).toMatchObject({ link: true, saved: true });
      t.trouble();
      await t.goOn(id);
      expect(await t.until("done")).toMatchObject({ check: { state: "ok" } });
      expect(t.ran).toEqual(["new", "old"]);
    }
  });

  it("refused before anything is saved, without a page or in unknown words: the command from before is asked too; a No is a No", async () => {
    for (const words of ["Verify your account to continue", "Authentication required"]) {
      const t = setup();
      t.next({ words }, { refuse: GOOGLE });
      const id = await t.add();
      expect(await t.until("verify")).toEqual({ cli: "agy", login_id: id, status: "verify", link: true, opened: false });
      t.next({ words }, { who: "a" });
      await t.goOn(id);
      expect(await t.until("done")).toMatchObject({ check: { state: "ok" } });
      expect(t.ran).toEqual(["new", "old", "old"]);
    }
    const t = setup();
    t.next({ words: "access denied" });
    await t.add();
    expect(await t.until("failed")).toMatchObject({ reason: "failed" });
    expect(t.ran).toEqual(["new"]);
  });

  it("says that the account has to be chosen again each time the browser opens once more, and only then", async () => {
    const t = setup();
    const login = async () => (await t.state()).login;
    t.next({ who: "a" }, { refuse: GOOGLE });
    t.trouble(demand);
    const id = await t.add();
    await t.until("verify");
    // Not verified yet, and again no page: the browser opens a third time.
    t.next({ who: "a" }, { hang: true });
    await t.goOn(id);
    expect(await t.until("browser", 2)).toMatchObject({ again: true });
    expect(await login()).toEqual({ login_id: id, expect: "a@x.invalid", again: true });
    await t.studio.call("accounts.add_cancel", { cli: "agy" });
    // Nothing saved: an account was chosen only when Google said something about it, not when its page merely opened.
    for (const [words, again] of [["sign-in failed: ineligible", true], ["Verify your account to continue", true], ["sign-in failed: unknown", undefined], ["unknown auth method: oauth-personal", undefined]] as const) {
      const u = setup();
      u.next({ words, page: true }, { hang: true });
      await u.add();
      expect((await u.until("browser") as { again?: true }).again, words).toBe(again);
      expect(((await u.state()).login as { again?: true }).again, words).toBe(again);
      await u.studio.call("accounts.add_cancel", { cli: "agy" });
    }
  });

  it("no page anywhere ends with the reason, and never opens the browser again and again", async () => {
    const t = setup();
    t.next({ who: "a" }, { who: "a" });
    t.trouble(demand);
    await t.add();
    expect(await t.until("done")).toMatchObject({ check: { state: "refused", why: "verify" } });
    expect(t.ran).toEqual(["new", "old"]);
    expect((await t.state()).login).toBeUndefined();
  });

  it("Cancel keeps the account that is saved, and says what is missing", async () => {
    const t = setup();
    t.next({ who: "a" }, { hang: true });
    t.trouble(demand);
    t.says(GOOGLE);
    await t.add();
    await t.until("verify");
    await t.studio.call("accounts.add_cancel", { cli: "agy" });
    expect(await t.until("done")).toMatchObject({ account: { email: "a@x.invalid" }, check: { state: "refused", why: "verify" } });
    // Also while the browser is open for the page.
    t.says();
    await t.add();
    await t.until("browser");
    await vi.waitFor(() => expect(t.ran).toEqual(["new", "new", "old"]));
    expect((await t.state()).login).toMatchObject({ expect: "a@x.invalid", again: true });
    await t.studio.call("accounts.add_cancel", { cli: "agy" });
    expect(await t.until("done", 2)).toMatchObject({ check: { why: "verify" } });
    expect(await t.state()).toMatchObject({ accounts: [{ email: "a@x.invalid" }] });
    expect((await t.state()).login).toBeUndefined();
  });

  it("signed in as someone else in the browser that opened once more: the end says so, and the saved account stays", async () => {
    const t = setup();
    t.next({ who: "a" }, { who: "b" });
    t.trouble(demand);
    await t.add();
    expect(await t.until("done")).toMatchObject({ account: { email: "a@x.invalid" }, check: { state: "refused" }, missed: "other_account" });
    expect((await t.state()).accounts.map((a) => a.email)).toEqual(["a@x.invalid"]);
    // Cancelled by the user: that is no reason to tell.
    t.next({ who: "a" }, { hang: true });
    await t.add();
    await vi.waitFor(() => expect(t.ran).toEqual(["new", "old", "new", "old"]));
    await t.studio.call("accounts.add_cancel", { cli: "agy" });
    expect(await t.until("done", 2)).not.toHaveProperty("missed");
  });

  it("the end says whether the account is in use then, not when it was saved", async () => {
    const t = setup();
    t.next({ who: "a" });
    t.trouble(demand);
    t.says(GOOGLE);
    let id = await t.add();
    await t.until("verify");
    const a = (await t.state()).accounts[0]!.id;
    await t.studio.call("accounts.switch", { cli: "agy", id: a });
    t.trouble();
    await t.goOn(id);
    expect(await t.until("done")).toMatchObject({ check: { state: "ok" }, account: { id: a, active: true } });
    // The other way round: left while the page to verify at was open.
    t.trouble(demand);
    id = await t.add();
    await t.until("verify", 2);
    await t.studio.call("accounts.switch", { cli: "agy", id: "shared" });
    t.trouble();
    await t.goOn(id);
    expect(await t.until("done", 2)).toMatchObject({ check: { state: "ok" }, account: { id: a, active: false } });
  });

  it("once it is verified, the account in use is no longer marked, whatever was refused meanwhile", async () => {
    const t = setup();
    const marked = async () => (await t.studio.call<{ clis: Array<{ needsVerify?: true }> }>("accounts.list")).clis[0]!.needsVerify;
    t.next({ who: "a" });
    await t.add();
    await t.studio.call("accounts.switch", { cli: "agy", id: (await t.until("done")).account!.id });
    t.trouble(demand);
    t.says(GOOGLE);
    const id = await t.add();
    await t.until("verify");
    await t.studio.call("accounts.verify_check", { cli: "agy" });
    expect(await marked()).toBe(true);
    t.trouble();
    await t.goOn(id);
    expect(await t.until("done", 2)).toMatchObject({ check: { state: "ok" }, account: { active: true } });
    expect(await marked()).toBeUndefined();
    expect(await t.state()).toMatchObject({ accounts: [{ email: "a@x.invalid", active: true }] });
  });

  it("no account is removed while a sign-in is open, and none signed in to while one is removed", async () => {
    const t = setup();
    t.next({ who: "a" });
    t.trouble(demand);
    t.says(GOOGLE);
    await t.add();
    await t.until("verify");
    const id = (await t.state()).accounts[0]!.id;
    const remove = () => t.studio.call("accounts.remove", { cli: "agy", id });
    await expect(remove()).rejects.toMatchObject({ data: { code: "login_running" } });
    expect((await t.state()).accounts).toHaveLength(1);
    await t.studio.call("accounts.add_cancel", { cli: "agy" });
    await t.until("done");
    const going = remove();
    await expect(t.add()).rejects.toMatchObject({ data: { code: "busy" } });
    await going;
    expect(await t.state()).toMatchObject({ accounts: [] });
    await t.add();
    await t.until("verify", 2);
  });

  it("an agy that does not know the new command, or writes no login with it, is asked with the one from before", async () => {
    const t = setup();
    t.next({ words: "unknown auth method: oauth-personal" }, { who: "a" });
    await t.add();
    expect(await t.until("done")).toMatchObject({ account: { email: "a@x.invalid" }, check: { state: "ok" } });
    expect(t.ran).toEqual(["new", "old"]);
  });

  it("switching puts the login back into the file it came in, and keeps only that one", async () => {
    const t = setup();
    t.next({ who: "a" });
    await t.add();
    const a = (await t.until("done")).account!;
    t.next({ words: "unknown auth method: oauth-personal" }, { who: "b" });
    await t.add();
    const b = (await t.until("done", 2)).account!;
    const has = () => [AGY_PLAIN_TOKEN_FILE, AGY_TOKEN_FILE].map((f) => existsSync(path.join(t.dataDir, "agy", f)));
    const use = (id: string) => t.studio.call("accounts.switch", { cli: "agy", id });
    await use(a.id);
    expect(has()).toEqual([true, false]);
    await use(b.id);
    expect(has()).toEqual([false, true]);
    await use(a.id);
    expect(has()).toEqual([true, false]);
    await use("shared");
    expect(has()).toEqual([false, false]);
    expect((await t.state()).accounts).toHaveLength(2);
  });
});

describe("Heard", () => {
  const LINK = `https://accounts.google.com/v3/signin/continue?plt=${SECRET}&x=1`;
  const words = `Verify your account to continue. (${LINK})`;
  const proc = (lines: object[], pid?: number) => {
    const p = Object.assign(new EventEmitter(), { stdout: new PassThrough(), pid });
    const text = lines.map((l) => `${JSON.stringify(l).replaceAll("&", "\\u0026")}\n`).join("");
    return { p, say: () => { for (let i = 0; i < text.length; i += 9) p.stdout.write(text.slice(i, i + 9)); } };
  };

  it("takes other words about verifying in an error for what they are, not in an answer", async () => {
    const dir = tmp("heard-verify-");
    const said = async (line: object, pid?: number) => {
      const h = new Heard();
      const { p, say } = proc([line], pid);
      h.listen(p as never);
      say();
      await new Promise((r) => setTimeout(r, 5));
      return h.verify(dir);
    };
    const answer = (text: string) => ({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } } });
    const error = (message: string) => ({ jsonrpc: "2.0", id: 1, error: { code: -1, message } });
    expect(await said(error("This account needs to be verified first"))).toBe(true);
    expect(await said(error("No capacity available. Your account is fine."))).toBe(false);
    expect(await said(answer("verify your account"))).toBe(false);
    expect(await said(answer("\n⚠ agent executor error: this account has to be verified"))).toBe(true);
    expect(await said(answer("\n⚠ agent executor error: no capacity"))).toBe(false);
    // It kept silent; its log knows.
    await mkdir(path.join(dir, "antigravity-cli", "log"), { recursive: true });
    const log = (text: string) => writeFile(path.join(dir, "antigravity-cli", "log", "acp-server-20270101_000000-9.log"), text);
    await log("I0101 OAuth: account verified by keyring\n");
    expect(await said({}, 9)).toBe(false);
    await log("E0101 Account ineligible: verification of this account is pending\n");
    expect(await said({}, 9)).toBe(true);
  });

  it("finds the page in an error, in an answer that comes in pieces, and in agy's log; nothing in other words", async () => {
    const dir = tmp("heard-");
    const from = async (lines: object[], pid?: number) => {
      const h = new Heard();
      const { p, say } = proc(lines, pid);
      h.listen(p as never);
      say();
      await new Promise((r) => setTimeout(r, 5));
      return h.link(dir);
    };
    const piece = (text: string) => ({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } } });
    expect(await from([{ jsonrpc: "2.0", id: 1, error: { code: -1, message: "refused", data: { details: words } } }])).toBe(LINK);
    expect(await from(words.match(/.{1,20}/g)!.map(piece))).toBe(LINK);
    expect(await from([piece(`See ${LINK}`)])).toBeUndefined();
    expect(await from([], 7)).toBeUndefined();
    await mkdir(path.join(dir, "antigravity-cli", "log"), { recursive: true });
    await writeFile(path.join(dir, "antigravity-cli", "log", "acp-server-20270101_000000-7.log"), `x\nE0101 Account ineligible: ${words}\ny https://example.invalid/\n`);
    expect(await from([], 7)).toBe(LINK);
  });
});

describe("tryAgy", () => {
  it("asks in a folder of its own that has the login, and is gone once the AI is; the one in use stays", async () => {
    const root = tmp("tryagy-");
    const accountsDir = path.join(root, "accounts");
    const login = Buffer.from(JSON.stringify({ key: "agy:a@x.invalid", email: "a@x.invalid", token: Buffer.from('{"t":1}').toString("base64") }));
    let dir = "";
    let over!: () => void;
    const r = await tryAgy({
      accountsDir, coreAgyDir: path.join(root, "agy"), login,
      backend: (d) => ((dir = d), { info: fakeInfo("agy") } as Backend),
      ask: async (_b, o) => {
        over = o;
        expect(readFileSync(path.join(dir, AGY_TOKEN_FILE), "utf8")).toBe('{"t":1}');
        expect(existsSync(path.join(dir, AGY_ACCOUNT_FILE))).toBe(true);
      },
    });
    expect(r).toEqual({ check: { state: "ok" } });
    expect(path.basename(dir)).toMatch(/^tmp-/);
    expect(existsSync(dir), "its process may still be there").toBe(true);
    over();
    await vi.waitFor(() => expect(existsSync(dir)).toBe(false));
    expect(existsSync(path.join(root, "agy"))).toBe(false);
  });
});
