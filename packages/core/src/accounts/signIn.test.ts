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
import { AGY_ACCOUNT_FILE, AGY_TOKEN_FILE } from "../backends/agy/account.js";
import { LoginNeeded, OutOfQuota, type Backend } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import type { LoginSpawn } from "./login.js";
import * as slots from "./slots.js";
import { tryAgy } from "./tryAccount.js";
import { Vault } from "./vault.js";

vi.mock("./slots.js", { spy: true });

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const SECRET = "SECRETLINK";
const DEMAND = (host: string) => `Error: Account verification is required for your personal Antigravity plan. Verify your account to continue. (https://${host}/v3/signin/continue?plt=${SECRET})\n`;
type Ev = { status: string; login_id: string; reason?: string; link?: boolean; opened?: boolean; check?: unknown; account?: { id: string; email?: string; active: boolean } };

afterEach(() => void vi.restoreAllMocks());

function setup() {
  const dataDir = tmp("signin-");
  const vault = new Vault();
  vault.setKey(randomBytes(32));
  /** What each `agy login` does next: refuses, hangs, or signs `who` in. */
  let next: { refuse?: string; hang?: true; who?: string } = {};
  let logins = 0;
  const loginSpawn: LoginSpawn = (_cli, env) => {
    logins++;
    const now = next;
    const p = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => p.emit("exit", null) });
    setTimeout(async () => {
      if (now.hang) return;
      if (now.refuse) {
        p.stderr.end(DEMAND(now.refuse));
        p.stdout.end();
        return p.emit("exit", 1);
      }
      const f = path.join(env.USERPROFILE!, ".gemini", AGY_TOKEN_FILE);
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
    accounts: { slots: { agy: new slots.AgySlot(path.join(dataDir, "agy"), {}, async () => "Not signed in.\n") }, gate: { graceMs: 100, settleMs: 0 }, loginSpawn },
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
  const state = async () => (await studio.call<{ clis: Array<{ login?: object; accounts: Array<{ email?: string; active: boolean }> }> }>("accounts.list")).clis[0]!;
  return {
    core, dataDir, studio, phone, phoneSaw, evs, until, add, open, goOn, state,
    next: (n: typeof next) => (next = n), logins: () => logins, starts: () => starts,
    trouble: (e?: Error) => (trouble = e), slow: (p: Promise<void>) => (answer = p),
  };
}
const GOOGLE = "accounts.google.com";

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
    const file = path.join(t.dataDir, "agy", AGY_TOKEN_FILE);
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
    const files = (await readdir(t.dataDir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
    const texts = files.map((f) => readFileSync(f, "utf8"));
    expect(texts.join("\n"), "it was noted that the page was opened").toContain("account_verify_page");
    for (const s of texts) expect(s).not.toContain(SECRET);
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
    expect(r).toEqual({ state: "ok" });
    expect(path.basename(dir)).toMatch(/^tmp-/);
    expect(existsSync(dir), "its process may still be there").toBe(true);
    over();
    await vi.waitFor(() => expect(existsSync(dir)).toBe(false));
    expect(existsSync(path.join(root, "agy"))).toBe(false);
  });
});
