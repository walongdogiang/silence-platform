// The CLI process dies, mid-turn or while the chat is idle (T-268): the next message (Retry sends one too) runs in a
// new process that goes on with the old session, instead of being sent to the dead one. Real adapters, fake processes.
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Options, Query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { AgyBackend, STRICT_CHECK_FILE } from "../backends/agy/index.js";
import { ClaudeBackend, type QueryFn } from "../backends/claude/index.js";
import { CodexBackend } from "../backends/codex/index.js";
import { FakeServer } from "../backends/shared/fakeServer.testkit.js";
import type { Backend } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { ClientEvent } from "./manager.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One fake process: the session it resumed, what it was sent, and a way to kill it while idle. */
interface Proc {
  resume?: string;
  /** Claude: the SDK permission mode it started in. */
  mode?: string;
  got: string[];
  kill(): void;
}
interface Fake {
  backend: Backend;
  procs: Proc[];
}

const textOf = (m: SDKUserMessage) => (m.message.content as Array<{ text?: string }>).map((c) => c.text ?? "").join("");

/** A message ending in "die" → the process exits after `init`; `resumeFails` → a resumed one exits on its first message, before `init`. */
function claude(ctl: { resumeFails?: boolean | "result" } = {}): Fake {
  const procs: Proc[] = [];
  const queryFn: QueryFn = ({ prompt, options }) => {
    const n = procs.length;
    const resume = (options as Options).resume;
    let kill = () => {};
    const killed = new Promise<never>((_, reject) => (kill = () => reject(new Error("Claude Code process exited with code 1"))));
    killed.catch(() => {});
    const p: Proc = { got: [], kill, mode: (options as Options).permissionMode, ...(resume ? { resume } : {}) };
    procs.push(p);
    const input = prompt[Symbol.asyncIterator]();
    async function* run(): AsyncGenerator<Record<string, unknown>> {
      for (;;) {
        const m = await Promise.race([input.next(), killed]);
        if (m.done) return;
        const text = textOf(m.value);
        p.got.push(text);
        // Claude closes the turn by itself, then goes (T-227.3).
        if (ctl.resumeFails === "result" && resume) yield { type: "result", subtype: "error_during_execution", is_error: true, errors: ["Failed to resume session"], usage: {} };
        if (ctl.resumeFails && resume) throw new Error("No conversation found");
        yield { type: "system", subtype: "init", session_id: resume ?? `claude-s${n}`, model: "m", tools: [], claude_code_version: "2", apiKeySource: "none" };
        if (/\bdie$/.test(text)) throw new Error("Claude Code process exited with code 1");
        yield { type: "assistant", parent_tool_use_id: null, message: { id: `m${n}-${p.got.length}`, content: [{ type: "text", text: "ok" }] } };
        yield { type: "result", subtype: "success", usage: {}, duration_ms: 1, stop_reason: "end_turn" };
      }
    }
    return Object.assign(run(), { interrupt: async () => {}, close: () => {}, setPermissionMode: async () => {}, setModel: async () => {}, applyFlagSettings: async () => {} }) as unknown as Query;
  };
  return { backend: new ClaudeBackend({ queryFn, env: {}, claudeDir: tmp("dead-claude-") }), procs };
}

function codex(): Fake {
  const procs: Proc[] = [];
  const spawnFn = () => {
    const srv = new FakeServer();
    const p: Proc = { got: [], kill: () => srv.exit(1) };
    const n = procs.push(p) - 1;
    srv.handlers.set("initialize", () => ({ userAgent: "codex/0" }));
    srv.handlers.set("thread/start", () => ({ thread: { id: `codex-s${n}` }, model: "m" }));
    srv.handlers.set("thread/resume", (q) => ({ thread: { id: (p.resume = String(q.threadId)) }, model: "m" }));
    srv.handlers.set("turn/start", (q) => {
      const text = (q.input as Array<{ text: string }>).map((i) => i.text).join("");
      p.got.push(text);
      const id = `t${p.got.length}`;
      setTimeout(() => (/\bdie$/.test(text) ? srv.exit(1) : srv.notify("turn/completed", { threadId: q.threadId, turn: { id, status: "completed" } })), 5);
      return { turn: { id, status: "inProgress" } };
    });
    return srv.proc();
  };
  return { backend: new CodexBackend({ spawnFn }), procs };
}

function agy(): Fake {
  const procs: Proc[] = [];
  const dataDir = tmp("dead-agy-");
  writeFileSync(path.join(dataDir, STRICT_CHECK_FILE), JSON.stringify({ version: "1.6.0", ok: true }));
  const spawnFn = () => {
    const srv = new FakeServer();
    const p: Proc = { got: [], kill: () => srv.exit(1) };
    const n = procs.push(p) - 1;
    srv.handlers.set("initialize", () => ({ protocolVersion: 1, agentInfo: { name: "agy", version: "1.6.0" }, agentCapabilities: { loadSession: true } }));
    srv.handlers.set("session/new", () => ({ sessionId: `agy-s${n}` }));
    srv.handlers.set("session/load", (q) => {
      p.resume = String(q.sessionId);
      return {};
    });
    srv.handlers.set("session/prompt", (q) => {
      const text = (q.prompt as Array<{ text: string }>).map((i) => i.text).join("");
      p.got.push(text);
      if (!/\bdie$/.test(text)) return { stopReason: "end_turn" };
      setTimeout(() => srv.exit(1), 5);
      return new Promise(() => {});
    });
    return srv.proc();
  };
  return { backend: new AgyBackend({ spawnFn, dataDir }), procs };
}

async function setup(cli: string, fake: Fake) {
  const core = createCoreWithSessions({
    host: "test",
    dataDir: tmp("dead-data-"),
    home: tmp("dead-home-"),
    sessions: { backends: { [cli]: fake.backend }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("dead-cdir-") },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const events: ClientEvent[] = [];
  let done = () => {};
  client.onNotification((method, params) => {
    if (method !== "session.event") return;
    const ev = (params as { event: ClientEvent }).event;
    events.push(ev);
    if (ev.type === "done") done();
  });
  const { session_id: sid } = await client.call<{ session_id: string }>("session.create", { workspace: tmp("dead-ws-"), backend: cli });
  /** One turn: its error codes and how it ended ("hung" when it never did). */
  const turn = async (text: string) => {
    const from = events.length;
    const ended = new Promise<void>((r) => (done = r));
    await client.call("session.prompt", { session_id: sid, text, cli });
    const hung = await Promise.race([ended.then(() => false), wait(2000).then(() => true)]);
    await core.sessions.settle();
    const mine = events.slice(from);
    return { errors: mine.flatMap((e) => (e.type === "error" ? [e.error?.code] : [])), stops: hung ? ["hung"] : mine.flatMap((e) => (e.type === "done" ? [e.stop] : [])) };
  };
  /** The process dies while no turn runs. */
  const killIdle = async () => {
    fake.procs.at(-1)!.kill();
    await wait(20);
  };
  return { client, sid, events, turn, killIdle, procs: fake.procs };
}

const ok = { errors: [], stops: ["completed"] };
const crashed = { errors: ["backend_crashed"], stops: ["error"] };

describe("the CLI process died (T-268)", () => {
  for (const [cli, fake] of Object.entries({ claude, codex, agy })) {
    it(`${cli} dies mid-turn: the next turn runs in a new process that resumes the session`, async () => {
      const t = await setup(cli, fake());
      expect(await t.turn("hi")).toEqual(ok);
      expect(await t.turn("die")).toEqual(crashed);
      expect(await t.turn("again")).toEqual(ok);
      expect(t.procs.map((p) => p.resume)).toEqual([undefined, `${cli}-s0`]);
      expect(t.procs[1]!.got).toHaveLength(1);
      // Alive again: the turn after that stays in the same process.
      expect(await t.turn("more")).toEqual(ok);
      expect(t.procs).toHaveLength(2);
    });

    it(`${cli} dies while the chat is idle: nothing is shown, and the next message runs in a new process`, async () => {
      const t = await setup(cli, fake());
      expect(await t.turn("hi")).toEqual(ok);
      const before = t.events.length;
      await t.killIdle();
      expect(t.events.slice(before)).toEqual([]);
      expect(await t.turn("again")).toEqual(ok);
      expect(t.procs.map((p) => p.resume)).toEqual([undefined, `${cli}-s0`]);
    });
  }

  it("claude dies before its first message: the chat starts normally", async () => {
    const t = await setup("claude", claude());
    await t.killIdle();
    expect(await t.turn("hi")).toEqual(ok);
    expect(t.procs.map((p) => p.resume)).toEqual([undefined, undefined]);
  });

  it("claude: a mode picked while the process is gone is the new process's mode", async () => {
    const t = await setup("claude", claude());
    expect(await t.turn("hi")).toEqual(ok);
    await t.killIdle();
    await t.client.call("session.set_mode", { session_id: t.sid, mode: "plan" });
    expect(await t.turn("again")).toEqual(ok);
    expect(t.procs.map((p) => p.mode)).toEqual(["default", "plan"]);
  });

  it("claude cannot resume the session: one more error, then a new session that gets the whole chat", async () => {
    const t = await setup("claude", claude({ resumeFails: true }));
    expect(await t.turn("my first words")).toEqual(ok);
    expect(await t.turn("die")).toEqual(crashed);
    expect(await t.turn("again")).toEqual(crashed);
    expect(await t.turn("again")).toEqual(ok);
    expect(t.procs.map((p) => p.resume)).toEqual([undefined, "claude-s0", undefined]);
    expect(t.procs[2]!.got[0]).toContain("my first words");
  });
});

describe("Claude refuses to resume with an answer of its own (T-227.3)", () => {
  it("one error, then a new session that gets the whole chat, and a line that says so", async () => {
    const t = await setup("claude", claude({ resumeFails: "result" }));
    expect(await t.turn("my first words")).toEqual(ok);
    expect(await t.turn("die")).toEqual(crashed);
    await t.turn("again");
    expect(await t.turn("again")).toEqual(ok);
    expect(t.procs.map((p) => p.resume)).toEqual([undefined, "claude-s0", undefined]);
    expect(t.procs[2]!.got[0]).toContain("my first words");
    expect(t.events.some((e) => e.type === "trace" && e.event === "account_resume_failed")).toBe(true);
  });
});

describe("ClaudeBackend: the process is gone (T-268)", () => {
  const start = async (resume?: { backendSessionId: string; fork: boolean; atMessageId?: string }) => {
    const f = claude();
    const seen: string[] = [];
    const h = await f.backend.start({ sessionId: "s", cwd: tmp("dead-ws-"), mode: "agent", ...(resume ? { resume } : {}) }, { decide: async () => ({ action: "allow" }), emit: (e) => void seen.push(e.type) });
    return { h, seen, proc: f.procs[0]! };
  };

  it("a message sent to it ends its turn (a verify or review round never hangs)", async () => {
    const { h, seen, proc } = await start();
    proc.kill();
    await wait(20);
    expect(seen).toEqual([]);
    await h.send({ text: "hi" });
    expect(seen).toEqual(["error", "turn.end"]);
  });

  it("idle since a rewind: the replacement is cut at the same message, not resumed whole", async () => {
    const cut = { backendSessionId: "b", fork: false, atMessageId: "u1" };
    const { h, proc } = await start(cut);
    expect(h.exited?.()).toBeUndefined();
    proc.kill();
    await wait(20);
    expect(h.exited?.()).toEqual({ resume: cut });
  });

  it("closed by the core is not `exited`", async () => {
    const { h, proc } = await start();
    await h.close();
    proc.kill();
    await wait(20);
    expect(h.exited?.()).toBeUndefined();
  });
});
