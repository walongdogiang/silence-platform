// The mark on an AI whose account the provider wants verified, and the terminal for it (T-417).
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { memoryPair } from "../api/transport.js";
import { AGY_ACCOUNT_FILE, AGY_FILE_LOGIN } from "../backends/agy/account.js";
import { type AiAccount, type Backend, type BackendEvent, type BackendHooks, type StartOptions, VerifyNeeded } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { Notice } from "../push/webPush.js";
import { browser } from "../push/push.testkit.js";
import { newKeys } from "../push/webPush.js";
import type { PtyOptions } from "../terminal/terminals.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import { AgySlot } from "./slots.js";
import { VerifyMarks, verifyTerminal } from "./verify.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const A: AiAccount = { email: "a@x.invalid" };
const demand = (account: AiAccount = A): BackendEvent => ({ type: "error", code: "verify_required", message: "Account verification is required", retryable: false, account });
const end = (stop: "completed" | "error"): BackendEvent => ({ type: "turn.end", stop, durationMs: 1 });

describe("VerifyMarks", () => {
  function setup(who: () => Promise<{ email?: string }> = async () => ({})) {
    let now = 0;
    const changed = vi.fn();
    const marked = vi.fn();
    const m = new VerifyMarks({ changed, marked, who, now: () => now });
    const open = async () => {
      let hooks!: BackendHooks;
      const b = { start: async (_o: StartOptions, h: BackendHooks) => ((hooks = h), {}) } as unknown as Backend;
      const seen: BackendEvent[] = [];
      await m.start("agy", b, {} as StartOptions, { decide: async () => ({ action: "allow" }) as never, emit: (e) => void seen.push(e) });
      return { say: (e: BackendEvent) => hooks.emit(e), seen };
    };
    return { m, changed, marked, open, later: (ms: number) => (now += ms) };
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

  it("a session that cannot open sets it, any other error does not", async () => {
    const t = setup();
    await expect(t.m.call("agy", async () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(t.m.get("agy")).toBeUndefined();
    await expect(t.m.call("agy", async () => Promise.reject(new VerifyNeeded("verify", { saved: true })))).rejects.toThrow("verify");
    expect(t.m.get("agy")).toEqual({ saved: true });
  });

  it("goes when the terminal is somebody else's, by an answer that is newer than the mark", async () => {
    let email = "b@x.invalid";
    const t = setup(async () => ({ email }));
    (await t.open()).say(demand());
    await t.m.look("agy"); // that answer may be from before
    expect(t.m.get("agy")).toEqual(A);
    t.later(60_000);
    email = "A@x.invalid";
    await t.m.look("agy");
    expect(t.m.get("agy")).toEqual(A);
    email = "b@x.invalid";
    await t.m.look("agy");
    expect(t.m.get("agy")).toBeUndefined();
  });

  it("an account of Settings is not compared with the terminal's", async () => {
    const t = setup(async () => ({ email: "b@x.invalid" }));
    (await t.open()).say(demand({ ...A, saved: true }));
    t.later(60_000);
    await t.m.look("agy");
    expect(t.m.get("agy")).toBeDefined();
  });

  it("a mark waits for the user until they opened the terminal; one that is gone does not speak for the next", async () => {
    const t = setup();
    const waits = (i: number) => (t.marked.mock.calls[i]![1] as () => boolean)();
    (await t.open()).say(demand());
    expect(waits(0)).toBe(true);
    t.m.opened("agy");
    expect(waits(0)).toBe(false);
    t.m.clear("agy");
    (await t.open()).say(demand());
    expect([waits(0), waits(1)]).toEqual([false, true]);
  });
});

describe("the terminal closes", () => {
  const setup = () => {
    const m = new VerifyMarks({ changed: () => {}, marked: () => {} });
    const refuse = (account: AiAccount) => m.call("agy", async () => Promise.reject(new VerifyNeeded("v", account))).catch(() => undefined);
    return { m, refuse };
  };
  it("takes away the mark it was opened for, not that of the account chosen since", async () => {
    const { m, refuse } = setup();
    await refuse(A);
    const closed = m.opened("agy");
    m.clear("agy"); // another account is chosen
    await refuse({ email: "b@x.invalid" });
    closed();
    expect(m.get("agy")).toEqual({ email: "b@x.invalid" });
    m.opened("agy")();
    expect(m.get("agy")).toBeUndefined();
  });
  it("with no mark left, a process that is open can still set one", async () => {
    const { m, refuse } = setup();
    await refuse(A);
    const closed = m.opened("agy");
    m.clear("agy"); // a turn worked meanwhile
    let fail!: (e: Error) => void;
    const open = m.call("agy", () => new Promise((_, no) => (fail = no))).catch(() => undefined);
    closed();
    fail(new VerifyNeeded("v", A));
    await open;
    expect(m.get("agy")).toEqual(A);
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
    let email = "a@x.invalid";
    let fails = true;
    let starts = 0;
    const agy: Backend = {
      info: fakeInfo("agy"),
      start: async (_o, hooks) => {
        starts++;
        return {
          send: async () => {
            if (fails) hooks.emit(demand());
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
      accounts: { slots: { agy: new AgySlot(path.join(dataDir, "agy"), {}, async () => `Signed in as ${email} (Google OAuth).\n`) }, gate: { graceMs: 100, settleMs: 0 }, killTree: async () => {} },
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
    return { core, dataDir, ws, studio, client, ptys, sent, told, marked, chat, starts: () => starts, signIn: (e: string) => (email = e), verified: () => (fails = false) };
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
  });

  it("Verify runs agy in an empty folder, once per chat, and its end lets every chat try again", async () => {
    const t = setup();
    const [c, other] = [await t.chat(), await t.chat()];
    await c.prompt();
    const [a, b] = await Promise.all([c.verify(), c.verify({ run_id: "v~2" })]);
    expect(a).toMatchObject({ state: "started", run: { run_id: "v~1", command: "agy", account: true } });
    expect(b).toEqual(a);
    expect(t.ptys).toHaveLength(1);
    const { opts } = t.ptys[0]!;
    expect(opts.run?.args.at(-1)).toBe("agy");
    expect(opts.cwd).not.toBe(path.resolve(t.ws));
    expect(readdirSync(opts.cwd)).toEqual([]);
    expect(opts.env).not.toHaveProperty(AGY_FILE_LOGIN);
    t.ptys[0]!.emit("open https://accounts.example/v?t=SECRET");
    await expect(t.studio.call("terminal.run_report", { session_id: c.session_id, run_id: "v~1" })).rejects.toThrow(/not for the AI/);
    expect(await t.marked()).toBe(true);
    t.ptys[0]!.exit(0);
    expect(await t.marked()).toBe(false);
    await vi.waitFor(() => expect(existsSync(opts.cwd)).toBe(false));
    const log = readFileSync(path.join(t.dataDir, "audit.jsonl"), "utf8");
    expect(log).toContain("accounts.verify");
    expect(log).not.toContain("SECRET");
    const before = t.starts();
    await other.prompt();
    expect(t.starts(), "opened anew").toBe(before + 1);
    expect(await t.marked(), "still refused").toBe(true);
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
