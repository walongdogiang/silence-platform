// "Summarize from here / up to here" (T-103.13): a fresh Ask session of the chat's CLI summarizes the
// chosen turns; `chat.jsonl` keeps them and gets a `summary`; the next turn starts a new CLI session
// that gets the summary in place of those turns.
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, StartOptions, StopReason } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { SUMMARY_SYSTEM } from "../delegate/delegate.js";
import { ChatLog } from "../store/chatLog.js";
import type { ClientEvent } from "./manager.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

interface Started {
  opts: StartOptions;
  sent: string[];
  closed: boolean;
}

/** A CLI that answers "<id> answer <n>"; a summarizer session (id with `~sum-`) answers "SUMMARY <n>" or stops with `sumStop`. */
function fakeCli(id: string, o: { sumStop?: () => StopReason } = {}) {
  const started: Started[] = [];
  let answers = 0;
  const backend: Backend = {
    info: fakeInfo(id),
    start: async (opts, hooks) => {
      const st: Started = { opts, sent: [], closed: false };
      started.push(st);
      const session = opts.resume?.backendSessionId ?? `${id}-s${started.length}`;
      const side = opts.sessionId.includes("~sum-");
      return {
        send: async (m) => {
          st.sent.push(m.text);
          setTimeout(() => {
            hooks.emit({ type: "ready", backendSessionId: session, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
            const n = ++answers;
            hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text: side ? `SUMMARY ${n}` : `${id} answer ${n}` }], messageId: `${id}-m${n}` });
            hooks.emit({ type: "turn.end", stop: (side && o.sumStop?.()) || "completed", durationMs: 1 });
          }, 1);
        },
        interrupt: async () => {},
        close: async () => void (st.closed = true),
      };
    },
  };
  return { backend, started };
}

function setup(backends: Record<string, Backend>, dataDir = tmp("sum-data-"), ws = tmp("sum-ws-")) {
  const core = createCoreWithSessions({ host: "test", dataDir, home: tmp("sum-home-"), sessions: { backends, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("sum-claude-") } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  let waiter: (() => void) | null = null;
  client.onNotification((method, params) => {
    if (method !== "session.event") return;
    if ((params as { event: ClientEvent }).event.type === "done") waiter?.();
  });
  const turn = async (sid: string, text: string, cli?: string) => {
    const done = new Promise<void>((r) => (waiter = r));
    await client.call("session.prompt", { session_id: sid, text, ...(cli ? { cli } : {}) });
    await done;
    await core.sessions.settle();
  };
  const chat = async (sid: string) => (await new ChatLog(dataDir).read(sid)).map(({ v: _v, seq: _s, ts: _t, ...b }) => b);
  return { core, client, turn, chat, ws };
}

const main = (s: Started[]) => s.filter((x) => !x.opts.sessionId.includes("~"));
const side = (s: Started[]) => s.filter((x) => x.opts.sessionId.includes("~sum-"));

describe("session.summarize (T-103.13)", () => {
  it("finds a message whose copy in chat.jsonl is masked (T-293)", async () => {
    const t = setup({ claude: fakeCli("claude").backend });
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    const typed = `is "password": "${"hunter2".repeat(2)}" right`;
    await t.turn(sid, "one");
    await t.turn(sid, typed);
    expect(JSON.stringify(await t.chat(sid))).not.toContain("hunter2");
    await expect(t.client.call("session.summarize", { session_id: sid, keep_user_turns: 1, text: "two", range: "upto" })).rejects.toThrow(/message not found/);
    await expect(t.client.call("session.summarize", { session_id: sid, keep_user_turns: 1, text: typed, range: "upto" })).resolves.toMatchObject({ from_turn: 1, to_turn: 1 });
  });

  it("up to here: summarizes the turns before the message, keeps them in chat.jsonl, the next turn is a new session with the summary", async () => {
    const claude = fakeCli("claude");
    const t = setup({ claude: claude.backend });
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.turn(sid, "one");
    await t.turn(sid, "two");
    await t.turn(sid, "three");

    const r = await t.client.call<{ summary: string; from_turn: number; to_turn: number }>("session.summarize", { session_id: sid, keep_user_turns: 2, text: "three", range: "upto" });
    expect(r).toMatchObject({ ok: true, from_turn: 1, to_turn: 2 });
    expect(r.summary).toMatch(/^SUMMARY \d+$/);

    const [sum] = side(claude.started);
    expect(sum!.opts.mode).toBe("ask");
    expect(sum!.opts.systemAppend).toBe(SUMMARY_SYSTEM);
    expect(sum!.opts.limits?.maxTurns).toBe(1);
    expect(sum!.sent[0]).toContain("[turn 1 · user] one");
    expect(sum!.sent[0]).toContain("[turn 2 · user] two");
    expect(sum!.sent[0]).not.toContain("three");
    expect(sum!.closed).toBe(true);

    const recs = await t.chat(sid);
    expect(recs.filter((x) => x.type === "user").map((x) => x.type === "user" && x.text)).toEqual(["one", "two", "three"]);
    expect(recs).toContainEqual({ type: "summary", from_turn: 1, to_turn: 2, cli: "claude", text: r.summary });
    expect(recs).toContainEqual({ type: "link", cli: "claude", session: "" });
    // The old session is closed; a new one, not resumed, starts at once.
    expect(main(claude.started)).toHaveLength(2);
    expect(main(claude.started)[0]!.closed).toBe(true);
    expect(main(claude.started)[1]!.opts.resume).toBeUndefined();

    await t.turn(sid, "four");
    const sent = main(claude.started)[1]!.sent[0]!;
    expect(sent).toContain(`[turns 1–2 · summary by claude; the original turns are in the file above] ${r.summary}`);
    expect(sent).not.toContain("[turn 1 · user] one");
    expect(sent).toContain("[turn 3 · user] three");
    expect(sent.endsWith("four")).toBe(true);
  });

  it("from here: summarizes the message and the turns after it, with the user's focus", async () => {
    const claude = fakeCli("claude");
    const t = setup({ claude: claude.backend });
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.turn(sid, "one");
    await t.turn(sid, "two");
    await t.turn(sid, "three");
    const r = await t.client.call<{ from_turn: number; to_turn: number }>("session.summarize", { session_id: sid, keep_user_turns: 1, text: "two", range: "from", instructions: "the login bug" });
    expect(r).toMatchObject({ from_turn: 2, to_turn: 3 });
    const prompt = side(claude.started)[0]!.sent[0]!;
    expect(prompt).toContain("focus on: the login bug");
    expect(prompt).not.toContain("[turn 1 · user] one");
    expect(prompt).toContain("[turn 3 · user] three");
    expect((await t.chat(sid)).find((x) => x.type === "summary")).toMatchObject({ instructions: "the login bug" });
  });

  it("a new summary over an older one covers it whole", async () => {
    const claude = fakeCli("claude");
    const t = setup({ claude: claude.backend });
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    for (const x of ["one", "two", "three", "four"]) await t.turn(sid, x);
    await t.client.call("session.summarize", { session_id: sid, keep_user_turns: 1, range: "from" });
    const r = await t.client.call<{ from_turn: number; to_turn: number }>("session.summarize", { session_id: sid, keep_user_turns: 2, range: "from" });
    expect(r).toMatchObject({ from_turn: 2, to_turn: 4 });
  });

  it("a failed or stopped summarizer changes nothing", async () => {
    const claude = fakeCli("claude", { sumStop: () => "interrupted" });
    const t = setup({ claude: claude.backend });
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.turn(sid, "one");
    await t.turn(sid, "two");
    const before = await t.chat(sid);
    await expect(t.client.call("session.summarize", { session_id: sid, keep_user_turns: 1, range: "upto" })).rejects.toThrow(/summary failed/);
    expect(await t.chat(sid)).toEqual(before);
    expect(main(claude.started)).toHaveLength(1);
    await t.turn(sid, "three");
    expect(main(claude.started)[0]!.sent.at(-1)).toBe("three");
  });

  it("refuses a bad range, an empty range, or a message the core does not have", async () => {
    const claude = fakeCli("claude");
    const t = setup({ claude: claude.backend });
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.turn(sid, "one");
    await expect(t.client.call("session.summarize", { session_id: sid, keep_user_turns: 0, range: "sideways" })).rejects.toThrow(/range/);
    await expect(t.client.call("session.summarize", { session_id: sid, keep_user_turns: 0, range: "upto" })).rejects.toThrow(/no turns/);
    await expect(t.client.call("session.summarize", { session_id: sid, keep_user_turns: 0, text: "other", range: "from" })).rejects.toThrow(/not found/);
    expect(side(claude.started)).toHaveLength(0);
  });
});
