// Out of quota (T-103.7, ADR 0007 Decision 8): whatever way a CLI says it, the turn ends as `quota` with one
// error for the card, no checks or review run, the client learns which AI is out, and the next CLI is told.
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { ChatLog } from "../store/chatLog.js";
import type { ClientEvent } from "./manager.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

type Turn = (h: BackendHooks, n: number) => void;

/** A CLI whose turns follow `turns[n]` (the last one repeats). */
function fakeCli(id: string, turns: Turn[]) {
  const sent: string[] = [];
  const backend: Backend = {
    info: fakeInfo(id),
    start: async (_opts, hooks) => ({
      send: async (m) => {
        const n = sent.push(m.text) - 1;
        setTimeout(() => {
          hooks.emit({ type: "ready", backendSessionId: `${id}-s`, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
          (turns[n] ?? turns.at(-1)!)(hooks, n);
        }, 1);
      },
      interrupt: async () => {},
      close: async () => {},
    }),
  };
  return { backend, sent };
}

const answer = (h: BackendHooks, text: string) => h.emit({ type: "message", role: "assistant", content: [{ type: "text", text }], messageId: `m-${text}` });

function setup(backends: Record<string, Backend>) {
  const dataDir = tmp("quota-data-");
  const core = createCoreWithSessions({ host: "test", dataDir, home: tmp("quota-home-"), sessions: { backends, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("quota-claude-") } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const events: ClientEvent[] = [];
  let waiter: (() => void) | null = null;
  client.onNotification((method, params) => {
    if (method !== "session.event") return;
    const ev = (params as { event: ClientEvent }).event;
    events.push(ev);
    if (ev.type === "done") waiter?.();
  });
  const ws = tmp("quota-ws-");
  let sid = "";
  /** One user turn; returns the events of that turn. */
  const turn = async (text: string, cli?: string) => {
    if (!sid) sid = (await client.call<{ session_id: string }>("session.create", { workspace: ws })).session_id;
    const from = events.length;
    const done = new Promise<void>((r) => (waiter = r));
    await client.call("session.prompt", { session_id: sid, text, ...(cli ? { cli } : {}) });
    await done;
    await core.sessions.settle();
    return events.slice(from);
  };
  const records = async () => (await new ChatLog(dataDir).read(sid)).map(({ v: _v, seq: _s, ts: _t, ...b }) => b);
  return { turn, records, events };
}

const errors = (evs: ClientEvent[]) => evs.filter((e) => e.type === "error");
const done = (evs: ClientEvent[]) => evs.find((e) => e.type === "done");

describe("out of quota (T-103.7)", () => {
  it("Claude's way: quota exhausted, its limit notice as the answer, stop quota without an error → the core adds one", async () => {
    const claude = fakeCli("claude", [
      (h) => {
        h.emit({ type: "quota", status: "exhausted", resetsAt: 1_800_000_000_000, utilization: 1, window: "five_hour" });
        answer(h, "You've hit your limit · resets 3pm");
        h.emit({ type: "turn.end", stop: "quota", durationMs: 1 });
      },
    ]);
    const t = setup({ claude: claude.backend });
    const evs = await t.turn("write tests");
    expect(evs).toContainEqual({ type: "quota", cli: "claude", account: "shared", status: "exhausted", resets_at: 1_800_000_000_000, utilization: 1, window: "five_hour" });
    expect(errors(evs)).toEqual([{ type: "error", message: "Claude usage limit reached", error: { code: "quota_exhausted", retryable: false, detail: "Claude usage limit reached", cli: "claude" } }]);
    expect(done(evs)).toEqual({ type: "done", stop: "quota" });
    expect(evs.some((e) => e.type === "verify" || e.type === "review")).toBe(false);
    expect((await t.records()).find((r) => r.type === "turn_end")).toMatchObject({ stop: "quota" });
  });

  it("Codex's way: an error quota_exhausted then stop quota → the CLI's error only, not a second one", async () => {
    const codex = fakeCli("codex", [
      (h) => {
        h.emit({ type: "error", code: "quota_exhausted", message: "You've hit your usage limit.", retryable: false });
        h.emit({ type: "turn.end", stop: "quota", durationMs: 1 });
      },
    ]);
    const t = setup({ claude: codex.backend });
    const evs = await t.turn("x");
    expect(errors(evs)).toHaveLength(1);
    expect(errors(evs)[0]).toMatchObject({ error: { code: "quota_exhausted", retryable: false, cli: "claude" } });
    expect(done(evs)).toEqual({ type: "done", stop: "quota" });
  });

  it("agy's way: an error quota_exhausted and turn.end error → stop quota", async () => {
    const agy = fakeCli("agy", [
      (h) => {
        h.emit({ type: "error", code: "quota_exhausted", message: "RESOURCE_EXHAUSTED", retryable: false });
        h.emit({ type: "turn.end", stop: "error", durationMs: 1 });
      },
    ]);
    const t = setup({ claude: agy.backend });
    const evs = await t.turn("x");
    expect(errors(evs)).toHaveLength(1);
    expect(done(evs)).toEqual({ type: "done", stop: "quota" });
  });

  it("a retryable rate limit in a turn already out of quota is not offered as a retry", async () => {
    const claude = fakeCli("claude", [
      (h) => {
        h.emit({ type: "quota", status: "exhausted" });
        h.emit({ type: "error", code: "rate_limited", message: "rate limited", retryable: true });
        h.emit({ type: "turn.end", stop: "quota", durationMs: 1 });
      },
    ]);
    const t = setup({ claude: claude.backend });
    const evs = await t.turn("x");
    expect(errors(evs)).toEqual([{ type: "error", message: "rate limited", error: { code: "rate_limited", retryable: false, detail: "rate limited", cli: "claude" } }]);
    expect(done(evs)).toEqual({ type: "done", stop: "quota" });
  });

  it("a turn the CLI completed stays completed even if a report hit 100% meanwhile", async () => {
    const codex = fakeCli("codex", [
      (h) => {
        h.emit({ type: "quota", status: "exhausted", utilization: 1 });
        answer(h, "done");
        h.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
      },
    ]);
    const t = setup({ claude: codex.backend });
    const evs = await t.turn("x");
    expect(evs).toContainEqual({ type: "quota", cli: "claude", account: "shared", status: "exhausted", utilization: 1 });
    expect(errors(evs)).toEqual([]);
    expect(done(evs)).toEqual({ type: "done", stop: "completed" });
  });

  it("a warning or ok report only reaches the client; Stop keeps the turn interrupted", async () => {
    const claude = fakeCli("claude", [
      (h) => {
        h.emit({ type: "quota", status: "warning", utilization: 0.9 });
        answer(h, "fine");
        h.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
      },
      (h) => {
        h.emit({ type: "quota", status: "exhausted" });
        h.emit({ type: "turn.end", stop: "interrupted", durationMs: 1 });
      },
    ]);
    const t = setup({ claude: claude.backend });
    const first = await t.turn("one");
    expect(first).toContainEqual({ type: "quota", cli: "claude", account: "shared", status: "warning", utilization: 0.9 });
    expect(errors(first)).toEqual([]);
    expect(done(first)).toEqual({ type: "done", stop: "completed" });
    const second = await t.turn("two");
    expect(done(second)).toEqual({ type: "done", stop: "interrupted" });
    expect(errors(second)).toEqual([]);
  });

  it("the next turn starts clean, and the CLI picked after a Claude quota turn is told why it stopped", async () => {
    const claude = fakeCli("claude", [
      (h) => {
        h.emit({ type: "quota", status: "exhausted" });
        answer(h, "You've hit your limit");
        h.emit({ type: "turn.end", stop: "quota", durationMs: 1 });
      },
    ]);
    const codex = fakeCli("codex", [
      (h) => {
        answer(h, "done");
        h.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
      },
    ]);
    const t = setup({ claude: claude.backend, codex: codex.backend });
    await t.turn("write tests");
    const evs = await t.turn("write tests", "codex");
    expect(done(evs)).toEqual({ type: "done", stop: "completed" });
    expect(errors(evs)).toEqual([]);
    expect(codex.sent[0]).toContain("[turn 1 · claude] stopped: quota · changed: nothing");
  });
});
