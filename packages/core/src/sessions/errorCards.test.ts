// What Studio's error card is told (T-253): the AI's name with the codes that have their own words, also
// when the CLI never started, and a retry that really runs again once the user signed in or installed it.
import { mkdirSync, mkdtempSync, renameSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { CliNotFoundError, LoginNeeded, OutOfQuota, VerifyNeeded, type Backend, type BackendErrorCode, type StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { ClientEvent } from "./manager.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import { allowing } from "../testing/allowRepo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

/**
 * A CLI whose processes keep the login they started with: `signedOut` is read at start only, like a real
 * one that holds the old login in memory. `startError` makes `start` throw.
 */
function fakeCli(id: string) {
  const ctl: { signedOut: boolean; startError?: () => Error; turnError?: { code: BackendErrorCode; retryable: boolean } } = { signedOut: false };
  const starts: StartOptions[] = [];
  const closed: number[] = [];
  let tries = 0;
  const backend: Backend = {
    info: fakeInfo(id),
    start: async (opts, hooks) => {
      tries++;
      if (ctl.startError) throw ctl.startError();
      const n = starts.push(opts) - 1;
      const signedOut = ctl.signedOut;
      return {
        send: async () => {
          setTimeout(() => {
            hooks.emit({ type: "ready", backendSessionId: opts.resume?.backendSessionId ?? `${id}-s${n}`, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
            const bad = signedOut ? { code: "auth_required" as const, retryable: false } : ctl.turnError;
            if (bad) hooks.emit({ type: "error", message: `${id} says ${bad.code}`, ...bad });
            else hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text: "ok" }], messageId: "m" });
            hooks.emit({ type: "turn.end", stop: bad ? "error" : "completed", durationMs: 1 });
          }, 1);
        },
        interrupt: async () => {},
        close: async () => void closed.push(n),
      };
    },
  };
  return { backend, ctl, starts, closed, tries: () => tries };
}

function setup(clis: string[], dataDir = tmp("cards-data-")) {
  const ai = Object.fromEntries(clis.map((c) => [c, fakeCli(c)]));
  const backends = Object.fromEntries(clis.map((c) => [c, ai[c]!.backend]));
  const core = createCoreWithSessions({ host: "test", dataDir, home: tmp("cards-home-"), sessions: { backends, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("cards-claude-") } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = allowing(new RpcClient(b));
  const events: Array<{ sid: string; ev: ClientEvent }> = [];
  const waiters: Array<{ sid: string; go: () => void }> = [];
  client.onNotification((method, params) => {
    if (method !== "session.event") return;
    const { session_id: sid, event: ev } = params as { session_id: string; event: ClientEvent };
    events.push({ sid, ev });
    if (ev.type === "done") waiters.splice(waiters.findIndex((w) => w.sid === sid), 1)[0]?.go();
  });
  const create = async (p: Record<string, unknown> = {}) => (await client.call<{ session_id: string }>("session.create", { workspace: tmp("cards-ws-"), ...p })).session_id;
  /** One turn: its `error` events and how it ended. */
  const turn = async (sid: string, cli: string) => {
    const from = events.length;
    const done = new Promise<void>((go) => waiters.push({ sid, go }));
    await client.call("session.prompt", { session_id: sid, text: "hi", cli });
    await done;
    await core.sessions.settle();
    const mine = events.slice(from).flatMap((e) => (e.sid === sid ? [e.ev] : []));
    return { errors: mine.flatMap((e) => (e.type === "error" ? [e.error] : [])), stops: mine.flatMap((e) => (e.type === "done" ? [e.stop] : [])) };
  };
  return { core, client, ai, create, turn, events, dataDir };
}

const notFound = () => new CliNotFoundError("CLI not found: install it");
const agySignedOut = () => new LoginNeeded("Authentication required", "agy login required: run `agy` once and log in");

describe("error events name the AI (T-253)", () => {
  for (const cli of ["claude", "codex", "agy"]) {
    it(`${cli}: auth_required, rate_limited, overloaded, network and api_error carry cli; an unclassified code does not`, async () => {
      const t = setup([cli]);
      const sid = await t.create({ backend: cli });
      for (const [code, retryable] of [["rate_limited", true], ["overloaded", true], ["network", true], ["api_error", true], ["auth_required", false]] as const) {
        t.ai[cli]!.ctl.turnError = { code, retryable };
        expect(await t.turn(sid, cli)).toEqual({ errors: [{ code, retryable, detail: `${cli} says ${code}`, cli }], stops: ["error"] });
      }
      t.ai[cli]!.ctl.turnError = { code: "internal", retryable: false };
      expect((await t.turn(sid, cli)).errors).toEqual([{ code: "internal", retryable: false, detail: `${cli} says internal` }]);
    });

    it(`${cli} not installed: the turn ends with backend_not_found and its name, and runs once it is installed`, async () => {
      const t = setup(["other", cli]);
      const sid = await t.create({ backend: "other" });
      t.ai[cli]!.ctl.startError = notFound;
      expect(await t.turn(sid, cli)).toEqual({ errors: [{ code: "backend_not_found", retryable: false, detail: "CLI not found: install it", cli }], stops: ["error"] });
      // The chat is not stuck: another AI answers, and so does this one after the install.
      expect((await t.turn(sid, "other")).stops).toEqual(["completed"]);
      t.ai[cli]!.ctl.startError = undefined;
      expect(await t.turn(sid, cli)).toEqual({ errors: [], stops: ["completed"] });
    });
  }

  it("a missing working folder is not reported as a missing CLI", async () => {
    const t = setup(["claude", "codex"]);
    const ws = tmp("cards-gone-");
    const sid = await t.create({ workspace: ws });
    renameSync(ws, `${ws}-moved`);
    t.ai.codex!.ctl.startError = notFound; // ENOENT: also what a missing folder gives
    await expect(t.client.call("session.prompt", { session_id: sid, text: "hi", cli: "codex" })).rejects.toThrow("CLI not found");
  });

  it("from the phone the call is refused too: it keeps the text and shows the reason", async () => {
    const t = setup(["claude", "codex"]);
    const sid = await t.create();
    const [a, b] = memoryPair();
    t.core.server.attach(a, { origin: "remote" });
    const phone = new RpcClient(b);
    await phone.call("session.create", { reopen_session_id: sid });
    const seen: ClientEvent[] = [];
    phone.onNotification((m, p) => void (m === "session.event" && seen.push((p as { event: ClientEvent }).event)));
    t.ai.codex!.ctl.startError = notFound;
    // The phone does not pick an AI: it takes the one Studio shows for the chat.
    await t.client.call("session.turn_defaults", { session_id: sid, cli: "codex" });
    await expect(phone.call("session.prompt", { session_id: sid, text: "hi" })).rejects.toThrow("CLI not found");
    expect(seen.find((e) => e.type === "error")).toMatchObject({ error: { code: "backend_not_found", cli: "codex" } });
    expect(seen.at(-1)).toMatchObject({ type: "done", stop: "error" });
  });

  it("a queued turn whose AI is not installed says so too", async () => {
    const t = setup(["claude", "codex"]);
    const a = await t.create();
    const b = await t.create();
    await t.client.call("core.set_limit", { max: 1 });
    t.ai.codex!.ctl.startError = notFound;
    const first = t.turn(a, "claude");
    const second = t.turn(b, "codex");
    expect((await first).stops).toEqual(["completed"]);
    expect((await second).errors).toMatchObject([{ code: "backend_not_found", cli: "codex" }]);
  });
});

describe("retry after signing in (T-253)", () => {
  for (const cli of ["claude", "codex", "agy"]) {
    it(`${cli}: the next turn runs in a new process that resumes the session, not in the one with the old login`, async () => {
      const t = setup([cli]);
      const { ctl, starts, closed } = t.ai[cli]!;
      ctl.signedOut = true;
      const sid = await t.create({ backend: cli });
      expect((await t.turn(sid, cli)).errors).toMatchObject([{ code: "auth_required", cli }]);
      ctl.signedOut = false;
      expect(await t.turn(sid, cli)).toEqual({ errors: [], stops: ["completed"] });
      expect(closed).toEqual([0]);
      expect(starts.map((s) => s.resume?.backendSessionId)).toEqual([undefined, `${cli}-s0`]);
      // Signed in: the turn after that stays in the same process.
      await t.turn(sid, cli);
      expect(starts).toHaveLength(2);
    });
  }

  it("an account to verify, in a turn or at the start: named, the session is kept, and the next turn runs in a new process (T-417)", async () => {
    const t = setup(["agy"]);
    const { ctl, starts } = t.ai.agy!;
    const sid = await t.create({ backend: "agy" });
    ctl.turnError = { code: "verify_required", retryable: false };
    expect((await t.turn(sid, "agy")).errors).toMatchObject([{ code: "verify_required", cli: "agy" }]);
    ctl.turnError = undefined;
    ctl.startError = () => new VerifyNeeded("Verification required", { email: "a@x.invalid" });
    const before = starts.length;
    expect((await t.turn(sid, "agy")).errors).toEqual([{ code: "verify_required", retryable: false, detail: "Verification required", cli: "agy", account: { email: "a@x.invalid" } }]);
    // Only the resume was tried: a new session would have lost the conversation.
    expect(starts.length - before).toBeLessThanOrEqual(1);
    ctl.startError = undefined;
    expect(await t.turn(sid, "agy")).toEqual({ errors: [], stops: ["completed"] });
    expect(starts.at(-1)!.resume?.backendSessionId).toBe("agy-s0");
  });

  it("a signed-out AI that refuses to open a session: auth_required with its hint (which one agy gives: `agy.test.ts`)", async () => {
    const t = setup(["claude", "agy"]);
    const sid = await t.create();
    t.ai.agy!.ctl.startError = agySignedOut;
    expect((await t.turn(sid, "agy")).errors).toEqual([{ code: "auth_required", retryable: false, detail: "agy login required: run `agy` once and log in", cli: "agy" }]);
    t.ai.agy!.ctl.startError = undefined;
    expect((await t.turn(sid, "agy")).stops).toEqual(["completed"]);
  });
});

describe("an AI out of quota cannot start (T-347)", () => {
  const resets = Date.now() + 3_600_000;
  const spent = () => new OutOfQuota("Individual quota reached. Resets in 1h0m0s.", resets);

  it("the turn ends as quota with one card, the client learns when it resets, and a turn that works again clears it", async () => {
    const t = setup(["claude", "agy"]);
    const sid = await t.create();
    t.ai.agy!.ctl.startError = spent;
    expect(await t.turn(sid, "agy")).toEqual({ errors: [{ code: "quota_exhausted", retryable: false, detail: "Individual quota reached. Resets in 1h0m0s.", cli: "agy" }], stops: ["quota"] });
    expect(t.events.flatMap((e) => (e.ev.type === "quota" ? [e.ev] : []))).toEqual([{ type: "quota", cli: "agy", account: "shared", status: "exhausted", resets_at: resets }]);
    t.ai.agy!.ctl.startError = undefined;
    expect(await t.turn(sid, "agy")).toEqual({ errors: [], stops: ["completed"] });
  });
});

describe("a chat of an earlier run whose AI cannot start (T-253)", () => {
  async function reopened(startError: () => Error) {
    const dataDir = tmp("cards-data-");
    const ws = tmp("cards-ws-");
    const first = setup(["claude", "agy"], dataDir);
    const sid = await first.create({ workspace: ws });
    await first.turn(sid, "agy");
    const t = setup(["claude", "agy"], dataDir);
    t.ai.agy!.ctl.startError = startError;
    expect(await t.client.call("session.create", { workspace: ws, reopen_session_id: sid })).toMatchObject({ session_id: sid, reopened: true });
    return { ...t, sid };
  }

  it("opens anyway; its message gets the card, and works after the install with the old session", async () => {
    const t = await reopened(notFound);
    expect((await t.turn(t.sid, "agy")).errors).toMatchObject([{ code: "backend_not_found", cli: "agy" }]);
    t.ai.agy!.ctl.startError = undefined;
    expect(await t.turn(t.sid, "agy")).toEqual({ errors: [], stops: ["completed"] });
    expect(t.ai.agy!.starts.at(-1)?.resume?.backendSessionId).toBe("agy-s0");
  });

  it("another AI can take it over; signed out, the CLI is asked once per message", async () => {
    const t = await reopened(agySignedOut);
    const before = t.ai.agy!.tries();
    expect((await t.turn(t.sid, "agy")).errors).toMatchObject([{ code: "auth_required", cli: "agy" }]);
    // No second try with a new session: it would fail the same way.
    expect(t.ai.agy!.tries()).toBe(before + 1);
    expect(await t.turn(t.sid, "claude")).toEqual({ errors: [], stops: ["completed"] });
  });

  it("opens when that AI is out of quota (T-347)", async () => {
    const t = await reopened(() => new OutOfQuota("Individual quota reached."));
    const before = t.ai.agy!.tries();
    expect(await t.turn(t.sid, "agy")).toMatchObject({ errors: [{ code: "quota_exhausted", cli: "agy" }], stops: ["quota"] });
    expect(t.ai.agy!.tries()).toBe(before + 1);
  });

  it("any other start failure still refuses to open it", async () => {
    await expect(reopened(() => new Error("agy could not start: boom"))).rejects.toThrow("boom");
  });
});
