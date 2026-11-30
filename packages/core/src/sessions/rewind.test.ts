// Rewind and fork on core chats (T-032.3): the cut is found in Claude's transcript, the Claude session
// is resumed at the entry before it, files come back through Claude's checkpoint, and what a shell
// command changed is listed (git snapshot), not overwritten.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { TranscriptMessage } from "../metrics/metrics.js";
import { cutPoint } from "./rewind.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const user = (uuid: string, text: string): TranscriptMessage => ({ type: "user", uuid, message: { role: "user", content: [{ type: "text", text }] } });
const reply = (uuid: string, text: string): TranscriptMessage => ({ type: "assistant", uuid, message: { content: [{ type: "text", text }] } });
const toolResult = (uuid: string): TranscriptMessage => ({ type: "user", uuid, message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } });

const TRANSCRIPT: TranscriptMessage[] = [
  user("u1", "one"),
  reply("a1", "first answer"),
  toolResult("r1"),
  reply("a1b", "done with the tool"),
  user("u2", "two\n\n<context from 5ilence>"),
  reply("a2", "second answer"),
  user("u3", "three"),
  reply("a3", "third answer"),
];

describe("cutPoint", () => {
  it("finds the prompt to drop and the entry just before it, skipping tool results", () => {
    expect(cutPoint(TRANSCRIPT, 1, "two")).toEqual({ userUuid: "u2", beforeUuid: "a1b" });
    expect(cutPoint(TRANSCRIPT, 2, "three")).toEqual({ userUuid: "u3", beforeUuid: "a2" });
  });

  it("cut before the first prompt keeps nothing", () => {
    expect(cutPoint(TRANSCRIPT, 0, "one")).toEqual({ userUuid: "u1" });
  });

  it("null when the text does not match or there is no such prompt", () => {
    expect(cutPoint(TRANSCRIPT, 1, "three")).toBeNull();
    expect(cutPoint(TRANSCRIPT, 3)).toBeNull();
    expect(cutPoint(TRANSCRIPT, -1)).toBeNull();
  });
});

function repo(): string {
  const root = tmp("rewind-ws-");
  sh(root, "init", "-q", "-b", "main");
  sh(root, "config", "user.name", "t");
  sh(root, "config", "user.email", "t@t");
  writeFileSync(path.join(root, "edited.txt"), "v1\n");
  writeFileSync(path.join(root, "shell.txt"), "v1\n");
  sh(root, "add", ".");
  sh(root, "commit", "-q", "-m", "init");
  return root;
}

function run(opts: { gitSnapshots?: boolean } = {}) {
  const started: StartOptions[] = [];
  const hooks: BackendHooks[] = [];
  const rewound: string[] = [];
  const closed: number[] = [];
  let onRewind: (uuid: string) => void = () => {};
  const fake: Backend = {
    info: { id: "fake", version: "0", capabilities: {} as never },
    start: async (o, h) => {
      const i = started.length;
      started.push(o);
      hooks.push(h);
      return {
        send: async () => {},
        interrupt: async () => {},
        rewindFiles: async (uuid) => {
          rewound.push(uuid);
          onRewind(uuid);
        },
        close: async () => void closed.push(i),
      };
    },
  };
  let n = 0;
  const core = createCoreWithSessions({
    host: "test",
    dataDir: tmp("rewind-data-"),
    home: tmp("rewind-home-"),
    sessions: {
      backends: { claude: fake },
      listExternal: async () => [],
      externalMessages: async () => TRANSCRIPT,
      ...(opts.gitSnapshots ? {} : { snapshot: async () => null }),
      worktreeBase: tmp("rewind-wt-"),
      newId: () => `c-${++n}`,
    },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const ready = async (i: number, backendSessionId: string) => {
    hooks[i]!.emit({ type: "ready", backendSessionId, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
    await settle();
  };
  /** One finished turn on handle `i`. */
  const turn = async (sid: string, i: number, text: string) => {
    await client.call("session.prompt", { session_id: sid, text });
    const done = new Promise<void>((resolve) => {
      const off = client.onNotification((_m, p) => {
        if ((p as { event?: { type?: string } }).event?.type === "done") {
          off();
          resolve();
        }
      });
    });
    hooks[i]!.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await done;
    await settle();
  };
  return { client, started, ready, turn, rewound, closed, setOnRewind: (f: (uuid: string) => void) => (onRewind = f), core };
}

describe("session.rewind on a core chat", () => {
  it("resumes the same Claude session at the entry before the dropped message", async () => {
    const t = run();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("rewind-plain-") });
    await t.ready(0, "claude-1");
    await t.turn(session_id, 0, "one");
    await t.turn(session_id, 0, "two");
    const r = await t.client.call("session.rewind", { session_id, keep_user_turns: 1, text: "two" });
    expect(r).toEqual({ ok: true });
    expect(t.closed).toEqual([0]);
    expect(t.started[1]).toMatchObject({ sessionId: session_id, resume: { backendSessionId: "claude-1", fork: false, atMessageId: "a1b" } });
    expect(t.rewound).toEqual([]); // Rewind / Retry leave files alone
    // The chat goes on with the same id.
    await expect(t.client.call("session.prompt", { session_id, text: "two again" })).resolves.toMatchObject({ ok: true, turn: 2 });
  });

  it("cut before the first message starts a new Claude session", async () => {
    const t = run();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("rewind-plain-") });
    await t.ready(0, "claude-1");
    await t.turn(session_id, 0, "one");
    await t.client.call("session.rewind", { session_id, keep_user_turns: 0, text: "one" });
    expect(t.started[1]!.resume).toBeUndefined();
  });

  it("refuses while a turn runs, or when the message is not in Claude's session", async () => {
    const t = run();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("rewind-plain-") });
    await t.ready(0, "claude-1");
    await t.client.call("session.prompt", { session_id, text: "one" });
    await expect(t.client.call("session.rewind", { session_id, keep_user_turns: 0, text: "one" })).rejects.toThrow(/turn is running/);
    const u = run();
    const s2 = (await u.client.call<{ session_id: string }>("session.create", { workspace: tmp("rewind-plain-") })).session_id;
    await u.ready(0, "claude-2");
    await u.turn(s2, 0, "one");
    await expect(u.client.call("session.rewind", { session_id: s2, keep_user_turns: 1, text: "something else" })).rejects.toThrow(/not found/);
    expect(u.started).toHaveLength(1); // nothing was restarted
  });

  it("restore_files: Claude's checkpoint puts edits back; a file changed by a shell command is listed, not overwritten", async () => {
    const t = run({ gitSnapshots: true });
    const ws = repo();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: ws });
    await t.ready(0, "claude-1");
    await t.turn(session_id, 0, "one");
    await t.turn(session_id, 0, "two"); // snapshot of turn 2 is taken before this turn runs
    writeFileSync(path.join(ws, "edited.txt"), "v2 by Edit\n");
    writeFileSync(path.join(ws, "shell.txt"), "v2 by sed\n");
    t.setOnRewind(() => writeFileSync(path.join(ws, "edited.txt"), "v1\n")); // what Claude's checkpoint does
    const r = await t.client.call("session.rewind", { session_id, keep_user_turns: 1, text: "two", restore_files: true });
    expect(t.rewound).toEqual(["u2"]);
    expect(r).toEqual({ ok: true, files_restored: true, not_restored: ["shell.txt"] });
    expect(readFileSync(path.join(ws, "shell.txt"), "utf8")).toBe("v2 by sed\n");
  }, 20_000); // real git snapshots: slow on Windows
});

describe("session.fork on a core chat", () => {
  it("a new chat in the same folder forks the Claude session at the cut; the source is untouched", async () => {
    const t = run();
    const ws = tmp("fork-ws-");
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: ws, model: "opus", permission: "manual" });
    await t.ready(0, "claude-1");
    await t.turn(session_id, 0, "one");
    const r = await t.client.call<{ session_id: string }>("session.fork", { session_id, keep_user_turns: 2, text: "three" });
    expect(r.session_id).toBe("c-2");
    expect(t.started[1]).toMatchObject({ sessionId: "c-2", cwd: path.resolve(ws), model: "opus", resume: { backendSessionId: "claude-1", fork: true, atMessageId: "a2" } });
    expect(t.closed).toEqual([]);
    await expect(t.client.call("session.prompt", { session_id, text: "source still works" })).resolves.toMatchObject({ ok: true });
  });

  it("whole chat: fork without a cut; cut before the first message: an empty chat", async () => {
    const t = run();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("fork-ws-") });
    await t.ready(0, "claude-1");
    await t.turn(session_id, 0, "one");
    await t.client.call("session.fork", { session_id });
    expect(t.started[1]!.resume).toEqual({ backendSessionId: "claude-1", fork: true });
    await t.client.call("session.fork", { session_id, keep_user_turns: 0, text: "one" });
    expect(t.started[2]!.resume).toBeUndefined();
  });
});
