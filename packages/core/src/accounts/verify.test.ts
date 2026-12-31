// The mark on an AI whose account the provider wants verified, and the terminal for it (T-417).
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { memoryPair } from "../api/transport.js";
import { AGY_ACCOUNT_FILE, AGY_FILE_LOGIN } from "../backends/agy/account.js";
import { type AiAccount, type Backend, type BackendEvent, type BackendHooks, LoginNeeded, OutOfQuota, type StartOptions, VerifyNeeded } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { Notice } from "../push/webPush.js";
import { browser } from "../push/push.testkit.js";
import { newKeys } from "../push/webPush.js";
import type { PtyOptions } from "../terminal/terminals.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import { AgySlot } from "./slots.js";
import { oneCheck, type VerifyCheck, VerifyMarks, verifyTerminal } from "./verify.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const A: AiAccount = { email: "a@x.invalid" };
const demand = (account: AiAccount = A): BackendEvent => ({ type: "error", code: "verify_required", message: "Account verification is required", retryable: false, account });
const end = (stop: "completed" | "error"): BackendEvent => ({ type: "turn.end", stop, durationMs: 1 });

describe("VerifyMarks", () => {
  function setup() {
    const changed = vi.fn();
    const marked = vi.fn();
    const m = new VerifyMarks({ changed, marked });
    const open = async () => {
      let hooks!: BackendHooks;
      const b = { start: async (_o: StartOptions, h: BackendHooks) => ((hooks = h), {}) } as unknown as Backend;
      const seen: BackendEvent[] = [];
      await m.start("agy", b, {} as StartOptions, { decide: async () => ({ action: "allow" }) as never, emit: (e) => void seen.push(e) });
      return { say: (e: BackendEvent) => hooks.emit(e), seen };
    };
    return { m, changed, marked, open };
  }

  it("two chats that meet it give one mark, and only a process from after it takes it away", async () => {
    const t = setup();
    const [one, two] = [await t.open(), await t.open()];
    one.say(demand());
    one.say(end("error"));
    two.say(demand());
    expect(t.m.get("agy")).toEqual(A);
    expect(t.marked).toHaveBeenCalledTimes(1);
    expect(one.seen.map((e) => e.type)).toEqual(["error", "turn.end"]);
    two.say(end("completed")); // its login is from before
    expect(t.m.get("agy")).toEqual(A);
    const three = await t.open();
    three.say(end("error"));
    expect(t.m.get("agy")).toEqual(A);
    three.say(end("completed"));
    expect(t.m.get("agy")).toBeUndefined();
    expect(t.changed).toHaveBeenCalledTimes(2);
  });

  it("a demand that comes late, from before the account was verified or changed, sets none; a new process may set it again", async () => {
    const t = setup();
    const old = await t.open();
    t.m.clear("agy");
    expect(t.changed).not.toHaveBeenCalled();
    old.say(demand());
    expect(t.m.get("agy")).toBeUndefined();
    (await t.open()).say(demand());
    expect(t.m.get("agy")).toEqual(A);
  });

  it("a turn that works says nothing about a process that started later, and all about one from before", async () => {
    const t = setup();
    const [old, check, later] = [await t.open(), await t.open(), await t.open()];
    later.say(demand({ email: "b@x.invalid" })); // another account, while the check of the first one runs
    check.say(end("completed"));
    expect(t.m.get("agy")).toEqual({ email: "b@x.invalid" });
    const u = setup();
    const [stale, asks] = [await u.open(), await u.open()];
    stale.say(demand()); // also when it comes while the check runs
    asks.say(end("completed"));
    expect(u.m.get("agy")).toBeUndefined();
    old.say(end("completed"));
    expect(t.m.get("agy")).toEqual({ email: "b@x.invalid" });
  });

  it("a session that cannot open sets it, any other error does not", async () => {
    const t = setup();
    await expect(t.m.call("agy", async () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(t.m.get("agy")).toBeUndefined();
    await expect(t.m.call("agy", async () => Promise.reject(new VerifyNeeded("verify", { saved: true })))).rejects.toThrow("verify");
    expect(t.m.get("agy")).toEqual({ saved: true });
  });

  it("is of the login read last: another account replaces it, an older process does not bring the first one back", async () => {
    const t = setup();
    const B: AiAccount = { email: "b@x.invalid" };
    const [old, one, two] = [await t.open(), await t.open(), await t.open()];
    one.say(demand());
    two.say(demand(B)); // open already when the mark was set, but it read its login later
    expect(t.m.get("agy")).toEqual(B);
    old.say(demand());
    one.say(demand());
    expect(t.m.get("agy")).toEqual(B);
    expect(t.marked).toHaveBeenCalledTimes(2);
    (await t.open()).say(end("completed"));
    expect(t.m.get("agy")).toBeUndefined();
  });

  it("the same account refused again is no news, but only a process from after that ends it", async () => {
    const t = setup();
    (await t.open()).say(demand());
    const [before, again] = [await t.open(), await t.open()];
    again.say(demand({ email: "A@x.invalid" }));
    expect([t.changed.mock.calls.length, t.marked.mock.calls.length]).toEqual([1, 1]);
    before.say(end("completed"));
    expect(t.m.get("agy")).toEqual(A);
    (await t.open()).say(end("completed"));
    expect(t.m.get("agy")).toBeUndefined();
  });

  it("a mark waits for the user until they did something about it; one that is gone does not speak for the next", async () => {
    const t = setup();
    const waits = (i: number) => (t.marked.mock.calls[i]![1] as () => boolean)();
    (await t.open()).say(demand());
    expect(waits(0)).toBe(true);
    const left = t.m.attend("agy");
    left();
    expect(waits(0)).toBe(false);
    t.m.clear("agy");
    (await t.open()).say(demand());
    expect([waits(0), waits(1)]).toEqual([false, true]);
  });
});

describe("told and asked", () => {
  const refused = (m: VerifyMarks) => m.call("agy", async () => Promise.reject(new VerifyNeeded("v", A))).catch(() => undefined);
  it("the process whose turn worked can be refused again later", async () => {
    const m = new VerifyMarks({ changed: () => {}, marked: () => {} });
    await refused(m);
    let say!: (e: BackendEvent) => void;
    await m.start("agy", { start: async (_o: StartOptions, h: BackendHooks) => ((say = h.emit), {}) } as unknown as Backend, {} as StartOptions, { decide: async () => ({ action: "allow" }) as never, emit: () => {} });
    say(end("completed"));
    expect(m.get("agy")).toBeUndefined();
    say(demand());
    expect(m.get("agy")).toEqual(A);
  });
  it("a mark that comes while the user is at it does not wait for them", async () => {
    const waits: Array<() => boolean> = [];
    const m = new VerifyMarks({ changed: () => {}, marked: (_c, w) => void waits.push(w) });
    const [terminal, check] = [m.attend("agy"), m.attend("agy")];
    check();
    await refused(m);
    terminal();
    m.clear("agy");
    await refused(m);
    expect([waits.length, waits[1]!()]).toEqual([2, true]);
    m.clear("agy");
    m.attend("agy");
    await refused(m);
    expect(waits[2]!()).toBe(false);
  });
  it("who asks while a check runs that fails gets a new one, shared", async () => {
    const done: Array<(r: VerifyCheck) => void> = [];
    const check = oneCheck(() => new Promise((r) => done.push(r)));
    const [a, b, c] = [check(), check(), check()];
    done[0]!({ state: "refused", why: "login" });
    expect(await a).toEqual({ state: "refused", why: "login" });
    await vi.waitFor(() => expect(done).toHaveLength(2));
    done[1]!({ state: "ok" });
    expect(await Promise.all([b, c])).toEqual([{ state: "ok" }, { state: "ok" }]);
    const [d, e] = [check(), check()];
    done[2]!({ state: "ok" });
    expect(await Promise.all([d, e])).toEqual([{ state: "ok" }, { state: "ok" }]);
    expect(done).toHaveLength(3);
  });
});

describe("verifyTerminal", () => {
  it("starts agy alone, in a new empty folder that goes again, on the terminal's own login", async () => {
    const v = verifyTerminal({ PATH: "p", [AGY_FILE_LOGIN]: "true" }, "win32");
    expect(v.run).toEqual({ file: "powershell.exe", args: ["-NoLogo", "-NoProfile", "-Command", "agy"] });
    expect(v.env).toEqual({ PATH: "p" });
    expect(readdirSync(v.cwd)).toEqual([]);
    await v.done();
    expect(existsSync(v.cwd)).toBe(false);
  });
});

describe("in the core", () => {
  function setup(o: { push?: boolean; tellPhoneMs?: number } = {}) {
    const dataDir = tmp("verify-");
    const ws = tmp("verify-ws-");
    let fails = true;
    let starts = 0;
    const cwds: string[] = [];
    let refuse: Error | undefined;
    const agy: Backend = {
      info: fakeInfo("agy"),
      start: async (o, hooks) => {
        starts++;
        cwds.push(o.cwd);
        if (refuse) throw refuse;
        return {
          send: async () => {
            if (fails) hooks.emit(demand());
            else hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text: "ok" }], messageId: "m" });
            hooks.emit(end(fails ? "error" : "completed"));
          },
          interrupt: async () => {},
          close: async () => {},
        };
      },
    };
    const ptys: Array<{ opts: PtyOptions; emit: (d: string) => void; exit: (c: number) => void }> = [];
    const sent: Notice[] = [];
    if (o.push) {
      writeFileSync(path.join(dataDir, "remote.json"), JSON.stringify({ enabled: true, keyHash: "a".repeat(64) }));
      writeFileSync(path.join(dataDir, "push.json"), JSON.stringify({ keys: newKeys(), phone: browser().phone }));
    }
    const core = createCoreWithSessions({
      host: "test", dataDir, home: tmp("verify-home-"),
      accounts: { slots: { agy: new AgySlot(path.join(dataDir, "agy"), {}, async () => "Signed in as a@x.invalid (Google OAuth).\n") }, gate: { graceMs: 100, settleMs: 0 }, killTree: async () => {} },
      sessions: { backends: { agy }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("verify-claude-") },
      ...(o.push ? { remote: { port: 0 }, sendPush: async (_k, _p, what) => (sent.push(what), { ok: true }) } : {}),
      tellPhoneMs: o.tellPhoneMs ?? 20,
      killRun: async (pid) => ptys[pid - 1]!.exit(1),
      spawnPty: (opts) => {
        let say: (d: string) => void = () => undefined;
        let over: (c: number) => void = () => undefined;
        ptys.push({ opts, emit: (d) => say(d), exit: (c) => over(c) });
        return { write: () => {}, resize: () => {}, kill: () => {}, onData: (c) => (say = c), pid: ptys.length, onExit: (c) => (over = c) };
      },
    });
    const client = (origin: "local" | "remote") => {
      const [x, y] = memoryPair();
      core.server.attach(x, origin === "remote" ? { origin, allow: REMOTE_ALLOW } : {});
      return new RpcClient(y);
    };
    const studio = client("local");
    const told: Array<{ ais: Array<{ id: string; needsVerify?: true }> }> = [];
    studio.onNotification((m, p) => m === "ai.changed" && told.push(p as never));
    const marked = async () => (await studio.call<(typeof told)[0]>("ai.list")).ais[0]!.needsVerify === true;
    const chat = async () => {
      const { session_id } = await studio.call<{ session_id: string }>("session.create", { workspace: ws, cli: "agy" });
      const prompt = async () => {
        await studio.call("session.prompt", { session_id, text: "hi" }).catch(() => undefined);
        await vi.waitFor(() => expect(core.sessions.cliBusy("agy")).toBe(0));
      };
      const verify = (more: object = {}) => studio.call<{ state: string; run?: { run_id: string } }>("accounts.verify", { cli: "agy", account: A, session_id, run_id: "v~1", ...more });
      return { session_id, prompt, verify };
    };
    return { core, dataDir, ws, studio, client, ptys, sent, told, marked, chat, starts: () => starts, cwds, check: () => studio.call("accounts.verify_check", { cli: "agy" }), refuse: (e?: Error) => (refuse = e), verified: () => (fails = false) };
  }

  it("marks the AI and its account, and tells Studio; a turn that works takes it off", async () => {
    const t = setup();
    expect(await t.marked()).toBe(false);
    const c = await t.chat();
    await c.prompt();
    expect(await t.marked()).toBe(true);
    await vi.waitFor(() => expect(t.told.at(-1)?.ais[0]).toMatchObject({ needsVerify: true }));
    expect(await t.studio.call("accounts.list")).toMatchObject({ clis: [{ cli: "agy", needsVerify: true }] });
    expect(await t.client("remote").call("ai.list")).toMatchObject({ ais: [{ id: "agy", needsVerify: true }] });
    t.verified();
    const before = t.starts();
    await c.prompt();
    expect(t.starts()).toBe(before + 1);
    expect(await t.marked()).toBe(false);
    await c.prompt();
    expect(t.starts(), "the agy that works stays open").toBe(before + 1);
  });

  it("Check asks agy itself, outside every chat: only an answer takes the mark off", async () => {
    const t = setup();
    const c = await t.chat();
    await c.prompt();
    expect(await t.check()).toEqual({ state: "refused", why: "verify" });
    expect(await t.marked()).toBe(true);
    t.refuse(new LoginNeeded("Authentication required", "agy login required"));
    expect(await t.check()).toEqual({ state: "refused", why: "login" });
    t.refuse(new OutOfQuota("no quota"));
    expect(await t.check()).toEqual({ state: "refused", why: "quota" });
    t.refuse(new Error("agy is broken"));
    expect(await t.check()).toEqual({ state: "refused", why: "failed", detail: "agy is broken" });
    expect(await t.marked()).toBe(true);
    t.refuse();
    t.verified();
    const before = t.starts();
    expect(await Promise.all([t.check(), t.check()])).toEqual([{ state: "ok" }, { state: "ok" }]);
    expect(t.starts(), "asked once").toBe(before + 1);
    expect(path.basename(t.cwds.at(-1)!)).toMatch(/^5ilence-ask-/);
    expect(await t.marked()).toBe(false);
    await expect(t.client("remote").call("accounts.verify_check", { cli: "agy" })).rejects.toMatchObject({ code: -32011 });
    await expect(t.studio.call("accounts.verify_check", { cli: "codex" })).rejects.toThrow(/only for agy/);
  });

  it("once the check passed, a chat opened while the account was refused opens agy anew; with no mark it stays as it is", async () => {
    const t = setup();
    const [c, other] = [await t.chat(), await t.chat()];
    await c.prompt();
    await other.prompt();
    t.verified();
    await t.check();
    let before = t.starts();
    await other.prompt();
    expect(t.starts()).toBe(before + 1);
    await t.check();
    before = t.starts();
    await other.prompt();
    expect(t.starts()).toBe(before);
  });

  it("a chat whose agy holds the refused login still: its turn fails once, then it opens agy anew", async () => {
    const t = setup();
    const [a, b] = [await t.chat(), await t.chat()];
    await a.prompt();
    await b.prompt(); // refused, on an agy opened while the mark was there
    t.verified();
    await a.prompt(); // takes the mark off, without a check
    expect(await t.marked()).toBe(false);
    const before = t.starts();
    await b.prompt();
    expect(t.starts()).toBe(before + 1);
    expect(await t.marked()).toBe(false);
  });

  it("Verify runs agy in an empty folder, once per chat; that it closes proves nothing", async () => {
    const t = setup();
    const c = await t.chat();
    await c.prompt();
    const [a, b] = await Promise.all([c.verify(), c.verify({ run_id: "v~2" })]);
    expect(a).toMatchObject({ state: "started", run: { run_id: expect.stringMatching(/^v~[12]$/), command: "agy", account: true } });
    expect(b).toEqual(a);
    expect(t.ptys).toHaveLength(1);
    const { opts } = t.ptys[0]!;
    expect(opts.run?.args.at(-1)).toBe("agy");
    expect(opts.cwd).not.toBe(path.resolve(t.ws));
    expect(readdirSync(opts.cwd)).toEqual([]);
    expect(opts.env).not.toHaveProperty(AGY_FILE_LOGIN);
    t.ptys[0]!.emit("open https://accounts.example/v?t=SECRET");
    await expect(t.studio.call("terminal.run_report", { session_id: c.session_id, run_id: a.run!.run_id })).rejects.toThrow(/not for the AI/);
    expect(await t.marked()).toBe(true);
    t.ptys[0]!.exit(0);
    expect(await t.marked()).toBe(true);
    await vi.waitFor(() => expect(existsSync(opts.cwd)).toBe(false));
    const log = readFileSync(path.join(t.dataDir, "audit.jsonl"), "utf8");
    expect(log).toContain("accounts.verify");
    expect(log).not.toContain("SECRET");
  });

  it("refuses the phone, another account than the card's, and accounts of Settings", async () => {
    const t = setup();
    const c = await t.chat();
    await expect(t.client("remote").call("accounts.verify", { cli: "agy", account: A, session_id: c.session_id, run_id: "v~1" })).rejects.toMatchObject({ code: -32011 });
    await expect(c.verify({ cli: "codex" })).rejects.toThrow(/only for agy/);
    await expect(c.verify({ account: { email: "b@x.invalid" } })).resolves.toEqual({ state: "other_account" });
    await expect(c.verify({ account: { ...A, saved: true } })).resolves.toEqual({ state: "other_account" });
    mkdirSync(path.join(t.dataDir, "agy"), { recursive: true });
    writeFileSync(path.join(t.dataDir, "agy", AGY_ACCOUNT_FILE), "{}"); // Studio runs on a saved one now
    await expect(c.verify()).resolves.toEqual({ state: "other_account" });
    expect(t.ptys).toHaveLength(0);
  });

  it("no more than four commands of a chat at once", async () => {
    const t = setup();
    const c = await t.chat();
    for (let i = 0; i < 4; i++) t.core.runs.start(c.session_id, `r~${i}`, "x", { cwd: t.ws, cols: 80, rows: 24 }, () => {});
    await expect(c.verify()).resolves.toEqual({ state: "too_many" });
  });

  it("tells the phone once, and not when the user is at it already", async () => {
    const t = setup({ push: true, tellPhoneMs: 150 });
    await t.core.remote.start();
    const c = await t.chat();
    await c.prompt();
    await c.prompt();
    await vi.waitFor(() => expect(t.sent).toEqual(["acct"]));
    const u = setup({ push: true, tellPhoneMs: 150 });
    await u.core.remote.start();
    const d = await u.chat();
    await d.prompt();
    await d.verify();
    await new Promise((r) => setTimeout(r, 400));
    expect([t.sent, u.sent]).toEqual([["acct"], []]);
    for (const x of [t, u]) {
      x.core.push.stop();
      await x.core.remote.stop();
    }
  });
});
