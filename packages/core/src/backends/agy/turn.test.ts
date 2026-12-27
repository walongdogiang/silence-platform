// What must hold between the turns of an agy chat, whichever part of the adapter does it (T-367.4). In-memory `agy acp`.
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeServer } from "../shared/fakeServer.testkit.js";
import type { BackendEvent, Decision } from "../types.js";
import { OPTIONS, WRITE } from "./fixtures.testkit.js";
import { DENIED_PROMPT_HEAD } from "./history.js";
import { AgyBackend, STRICT_CHECK_FILE, type AgyBackendOptions } from "./index.js";

type Msg = Record<string, unknown>;
const VERSION = "1.6.0";
const TYPING = { toolCallId: "typing", name: "manage_task", kind: "other", rawInput: { Action: "send_input", TaskId: "x", Input: "y\n" } };
const REFUSED = { outcome: { outcome: "selected", optionId: "deny" } };

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
/** Lets messages through without a timer (they may be faked). */
const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

/** An open chat; `end` and `fail` answer the prompt that runs. */
async function chat(decide: () => Promise<Decision>, opts: AgyBackendOptions = {}) {
  const srv = new FakeServer();
  let running: { resolve: (m: Msg) => void; reject: (e: Error) => void } | undefined;
  srv.handlers.set("initialize", () => ({ protocolVersion: 1, agentInfo: { version: VERSION } }));
  srv.handlers.set("session/new", () => {
    srv.notify("session/update", { sessionId: "s1", update: { sessionUpdate: "available_commands_update", availableCommands: [{ name: "plan" }] } });
    return { sessionId: "s1" };
  });
  srv.handlers.set("session/prompt", () => new Promise<Msg>((resolve, reject) => (running = { resolve, reject })));
  const dataDir = mkdtempSync(path.join(tmpdir(), "agy-turn-"));
  writeFileSync(path.join(dataDir, STRICT_CHECK_FILE), JSON.stringify({ version: VERSION, ok: true }));
  const events: BackendEvent[] = [];
  const backend = new AgyBackend({ dataDir, spawnFn: () => Object.assign(srv.proc(), { pid: 77 }), ...opts });
  const h = await backend.start({ sessionId: "core1", cwd: "C:/repo", mode: "agent" }, { decide, emit: (e) => events.push(e) });
  return {
    srv, h, events, dataDir,
    ask: (toolCall: unknown) => srv.request("session/request_permission", { sessionId: "s1", toolCall, options: OPTIONS }),
    end: (stopReason = "end_turn") => running!.resolve({ stopReason }),
    fail: (message: string) => running!.reject(new Error(message)),
    prompts: () => srv.sent("session/prompt").map((m) => JSON.stringify((m.params as Msg).prompt)),
    ends: () => events.flatMap((e) => (e.type === "turn.end" ? [e.stop] : [])),
  };
}

describe("agy, from one turn to the next", () => {
  afterEach(() => void vi.useRealTimers());

  it("a refusal to type that comes after its turn ended does not stop the next one", async () => {
    let answer!: (d: Decision) => void;
    const t = await chat(() => new Promise((r) => (answer = r)));
    await t.h.send({ text: "one" });
    const late = t.ask(TYPING);
    await tick();
    t.end();
    await tick();
    await t.h.send({ text: "two" });
    answer({ action: "deny", reason: "too late" });
    expect((await late).result).toEqual(REFUSED);
    await tick(30);
    expect(t.srv.sent("session/cancel")).toEqual([]);
    expect(t.srv.killed).toBe(false);
    t.end();
    await tick();
    expect(t.ends()).toEqual(["completed", "completed"]);
  });

  it("a prompt that failed after a refusal to type leaves no timer that stops the next turn", async () => {
    const t = await chat(async () => ({ action: "deny", reason: "no" }));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await t.h.send({ text: "one" });
    await flush();
    expect((await t.ask(TYPING)).result).toEqual(REFUSED);
    vi.advanceTimersByTime(1);
    await flush();
    expect(t.srv.sent("session/cancel")).toHaveLength(1);
    t.fail("internal");
    await flush();
    expect(t.ends()).toEqual(["error"]);
    await t.h.send({ text: "two" });
    await flush();
    vi.advanceTimersByTime(60_000);
    await flush();
    expect(t.ends()).toEqual(["error"]);
    expect(t.srv.killed).toBe(false);
    t.end();
    await flush();
    expect(t.ends()).toEqual(["error", "completed"]);
  });

  it("Google out of capacity in a turn with a refused call: agy still gets the reason, then the turn ends as overloaded", async () => {
    const t = await chat(async () => ({ action: "deny", reason: "no" }), { retryPollMs: 15 });
    const logs = path.join(t.dataDir, "antigravity-cli", "log");
    mkdirSync(logs, { recursive: true });
    await t.h.send({ text: "go" });
    expect((await t.ask(WRITE)).result).toEqual(REFUSED);
    appendFileSync(path.join(logs, "acp-server-20261222_170000-77.log"), "I1222 x.go:599] Run: attempt 2 failed (transport error (Unavailable, HTTP 503): No capacity available for model m-1 on the server: UNAVAILABLE (code 503): x), retrying in 59s\n");
    await t.srv.waitSent("session/cancel");
    t.end();
    await t.srv.waitSent("session/prompt", 2);
    expect(t.prompts()[1]).toContain(DENIED_PROMPT_HEAD);
    expect(t.ends()).toEqual([]);
    t.end();
    await tick();
    expect(t.events.slice(-2)).toMatchObject([{ type: "error", code: "overloaded", retryable: true }, { type: "turn.end", stop: "error" }]);
  });

  it("an away job gets the reasons of refused calls at most ten times in a turn", async () => {
    const t = await chat(async () => ({ action: "deny", reason: "no" }), { away: { args: [], offers: () => undefined } });
    await t.h.send({ text: "go" });
    for (let i = 1; i <= 11; i++) {
      await t.srv.waitSent("session/prompt", i);
      await t.ask(WRITE);
      expect(t.ends()).toEqual([]);
      t.end();
    }
    await tick(30);
    expect(t.prompts()).toHaveLength(1 + 10);
    expect(t.ends()).toEqual(["completed"]);
  });
});
