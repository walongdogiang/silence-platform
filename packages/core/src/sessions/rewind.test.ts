// Rewind and fork on core chats (T-032.3, T-103.11): the conversation is cut in `chat.jsonl` and in
// the CLI (Claude: resumed at the entry before the cut; Codex: `thread/revert`; others: a new
// session); files come back from the core's per-turn git snapshots, whatever CLI or command changed them.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { itemStart } from "../backends/codex/toolMap.js";
import type { Backend, BackendHooks, SessionHandle, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { takeSnapshot } from "../git/snapshot.js";
import type { TranscriptMessage } from "../metrics/metrics.js";
import { ChatLog, type ChatRecord } from "../store/chatLog.js";
import { redact, redactBefore314, redactBefore323, redactBefore340, redactBroad } from "../store/redact.js";
import { cliCut, cutPoint, startsAlike } from "./rewind.js";
import { turnFiles } from "./turnFiles.js";
import { fakeInfo } from "../testing/fakeInfo.js";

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

  it("matches a message with a key, whether its record was masked, half masked (older patterns) or not", () => {
    const dashed = `sk-ant-api03-${"a1B2-c3D4_".repeat(6)}`; // fake
    const plain = `sk-${"a1B2".repeat(6)}`; // fake
    const typed = `use ${dashed} and ${plain}`;
    const copies = [typed, `use ${dashed} and [REDACTED]`, "use [REDACTED] and [REDACTED]"];
    for (const copy of copies) {
      expect(cutPoint([user("u1", typed)], 0, copy)).toEqual({ userUuid: "u1" });
      const record: ChatRecord = { v: 1, seq: 1, ts: "", type: "user", turn: 1, text: copy, undelivered: true };
      expect(cliCut([record], 1, 0, typed)).toBeNull();
      expect(cliCut([record], 1, 0, "something else")).toBe("mismatch");
    }
  });
});

describe("startsAlike: a message and its masked copy (T-293)", () => {
  const PW = "hunter2" + "hunter2"; // fake
  /** What the user typed, and what a chat written before T-293 has for it. */
  const OLD: Array<[string, string]> = [
    [`why does password: getPassword() fail with password: ${PW}?`, "why does [REDACTED] fail with [REDACTED]"],
    ["const token = randomBytes(32).toString('hex'); is it ok", "const [REDACTED] is it ok"],
    [`{"password": "${PW}"} and api_key=${PW}`, `{"password": "${PW}"} and [REDACTED]`],
    [`run with DB_PASS=${PW} on postgres://app:${PW}@db/shop`, `run with DB_PASS=${PW} on postgres://app:${PW}@db/shop`],
  ];
  const OTHER = `why is password: ${PW} wrong`;

  it.each(OLD)("%s", (typed, old) => {
    expect(redactBroad(typed)).toBe(old);
    // Written before, today, before and then copied by a fork, never masked.
    for (const copy of [old, redact(typed), redact(old), typed]) {
      expect(cutPoint([user("u1", `${typed}\n\n<context from 5ilence>`)], 0, copy), copy).toEqual({ userUuid: "u1" });
      const record: ChatRecord = { v: 1, seq: 1, ts: "", type: "user", turn: 1, text: copy, undelivered: true };
      expect(cliCut([record], 1, 0, typed), copy).toBeNull();
      expect(cutPoint([user("u1", OTHER)], 0, copy)).toBeNull();
      expect(cliCut([record], 1, 0, OTHER)).toBe("mismatch");
    }
  });
});

describe("startsAlike: a message and its copy from before T-314", () => {
  const typed = "Use Bearer authentication, not password: getPassword()";

  it.each([
    ["before T-293", redactBroad(typed), "Use [REDACTED], not [REDACTED]"],
    ["before T-314", redactBefore314(typed), "Use [REDACTED], not password: getPassword()"],
    ["before T-293, then copied by a fork before T-314", redactBefore314(redactBroad(typed)), "Use [REDACTED], not [REDACTED]"],
    ["today", redact(typed), typed],
  ])("%s", (_when, copy, expected) => {
    expect(copy).toBe(expected);
    expect(cutPoint([user("u1", `${typed}\n\n<context from 5ilence>`)], 0, copy)).toEqual({ userUuid: "u1" });
    const record: ChatRecord = { v: 1, seq: 1, ts: "", type: "user", turn: 1, text: copy, undelivered: true };
    expect(cliCut([record], 1, 0, typed)).toBeNull();
    expect(cutPoint([user("u1", "Use Bearer tokens instead")], 0, copy)).toBeNull();
  });
});

describe("startsAlike: a message and its copy from before T-323", () => {
  const typed = "Send Authorization: Basic abc, or Authorization: Bearer abc";

  it.each([
    ["before T-323", redactBefore323(typed), "Send Authorization: Basic abc, or Authorization: [REDACTED]"],
    ["before T-323, then copied by a fork today", redact(redactBefore323(typed)), "Send Authorization: Basic [REDACTED], or Authorization: [REDACTED]"],
    ["today", redact(typed), "Send Authorization: Basic [REDACTED], or Authorization: [REDACTED]"],
  ])("%s", (_when, copy, expected) => {
    expect(copy).toBe(expected);
    expect(cutPoint([user("u1", `${typed}\n\n<context from 5ilence>`)], 0, copy)).toEqual({ userUuid: "u1" });
    expect(cutPoint([user("u1", "Send Authorization: Digest abc")], 0, copy)).toBeNull();
  });
});

describe("startsAlike: a message and its copy from before T-340", () => {
  const login = Buffer.from("bob:" + "opensesame").toString("base64");
  const typed = `Why does proxy_set_header Authorization "Basic ${login}"; fail`;

  it.each([
    ["before T-340", redactBefore340(typed), typed],
    ["today", redact(typed), 'Why does proxy_set_header Authorization "Basic [REDACTED]"; fail'],
  ])("%s", (_when, copy, expected) => {
    expect(copy).toBe(expected);
    expect(cutPoint([user("u1", `${typed}\n\n<context from 5ilence>`)], 0, copy)).toEqual({ userUuid: "u1" });
    expect(cutPoint([user("u1", "Why does auth_basic fail")], 0, copy)).toBeNull();
  });
});

describe("startsAlike", () => {
  it("does not take one message for another that differs only in its secret (T-293)", () => {
    expect(startsAlike(`DB_PASS=${"hunter2".repeat(2)} x`, "DB_PASS=correcthorse9 x")).toBe(false);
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

describe("turnFiles", () => {
  it("counts a tool edit made through a link to the repo as the AI's (T-195)", async () => {
    const root = repo();
    const link = path.join(tmp("rewind-link-"), "via");
    symlinkSync(root, link, "junction");
    expect(await takeSnapshot(link, "c1", 1)).not.toBeNull();
    writeFileSync(path.join(root, "edited.txt"), "v2\n");
    expect(await turnFiles(link, "c1", 1, [path.join(link, "edited.txt")])).toMatchObject({ files: [{ path: "edited.txt", by: "tool" }] });
  });
});

function run(opts: { gitSnapshots?: boolean } = {}) {
  const started: StartOptions[] = [];
  const hooks: BackendHooks[] = [];
  const closed: number[] = [];
  const reverted: string[] = [];
  const fake = (id: string, extra: Partial<SessionHandle> = {}): Backend => ({
    info: fakeInfo(id),
    start: async (o, h) => {
      const i = started.length;
      started.push(o);
      hooks.push(h);
      return { send: async () => {}, interrupt: async () => {}, close: async () => void closed.push(i), ...extra };
    },
  });
  let n = 0;
  const dataDir = tmp("rewind-data-");
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("rewind-home-"),
    sessions: {
      backends: { claude: fake("claude"), codex: fake("codex", { revertTo: async (ref) => void reverted.push(ref) }), agy: fake("agy") },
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
  /** One finished turn on handle `i`; `work` runs inside the turn (edits files, emits tool calls). */
  const turn = async (sid: string, i: number, text: string, work?: (h: BackendHooks) => void, ref?: string) => {
    await client.call("session.prompt", { session_id: sid, text });
    const done = new Promise<void>((resolve) => {
      const off = client.onNotification((_m, p) => {
        if ((p as { event?: { type?: string } }).event?.type === "done") {
          off();
          resolve();
        }
      });
    });
    work?.(hooks[i]!);
    hooks[i]!.emit({ type: "turn.end", stop: "completed", durationMs: 1, ...(ref ? { ref } : {}) });
    await done;
    await settle();
  };
  /** The chat's `chat.jsonl` records once every write landed. */
  const chat = async (sid: string) => {
    await core.sessions.settle();
    return new ChatLog(dataDir).read(sid);
  };
  return { client, started, ready, turn, closed, reverted, chat, core };
}

/** An edit by the AI's tool: a `tool.start` for `write` and the file written. */
const toolWrite = (ws: string, file: string, text: string) => (h: BackendHooks) => {
  h.emit({ type: "tool.start", callId: `w-${file}`, name: "write", args: { path: file } });
  writeFileSync(path.join(ws, file), text);
};
const read = (ws: string, f: string) => readFileSync(path.join(ws, f), "utf8").replace(/\r\n/g, "\n");

describe("session.rewind on a core chat", () => {
  it("resumes the same Claude session at the entry before the dropped message, and cuts chat.jsonl", async () => {
    const t = run();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("rewind-plain-") });
    await t.ready(0, "claude-1");
    await t.turn(session_id, 0, "one");
    await t.turn(session_id, 0, "two");
    const r = await t.client.call("session.rewind", { session_id, keep_user_turns: 1, text: "two" });
    expect(r).toEqual({ ok: true });
    expect(t.closed).toEqual([0]);
    expect(t.started[1]).toMatchObject({ sessionId: session_id, resume: { backendSessionId: "claude-1", fork: false, atMessageId: "a1b" } });
    const recs = await t.chat(session_id);
    expect(recs.filter((x) => x.type === "user").map((x) => (x as { text: string }).text)).toEqual(["one"]);
    expect(recs.at(-1)).toMatchObject({ type: "rewind", to_turn: 2, code: false, conversation: true });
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

  it("Codex: thread/revert before the dropped turn, same session; agy: a new session", async () => {
    const t = run();
    const c = (await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("rewind-plain-"), backend: "codex" })).session_id;
    await t.ready(0, "thread-1");
    await t.turn(c, 0, "one", undefined, "turn-a");
    await t.turn(c, 0, "two", undefined, "turn-b");
    await t.client.call("session.rewind", { session_id: c, keep_user_turns: 1 });
    expect(t.reverted).toEqual(["turn-b"]);
    expect(t.closed).toEqual([]);
    expect((await t.chat(c)).find((x) => x.type === "turn_end")).toMatchObject({ turn: 1, ref: "turn-a" });
    const g = (await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("rewind-plain-"), backend: "agy" })).session_id;
    await t.ready(1, "agy-1");
    await t.turn(g, 1, "one");
    await t.turn(g, 1, "two");
    await t.client.call("session.rewind", { session_id: g, keep_user_turns: 1 });
    expect(t.closed).toEqual([1]);
    expect(t.started[2]!.resume).toBeUndefined();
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
    await u.turn(s2, 0, "two");
    await expect(u.client.call("session.rewind", { session_id: s2, keep_user_turns: 1, text: "something else", code: true })).rejects.toThrow(/not found/);
    expect((await u.chat(s2)).some((x) => x.type === "rewind")).toBe(false); // no file was touched either
    expect(u.started).toHaveLength(1); // nothing was restarted
    expect((await u.chat(s2)).filter((x) => x.type === "user")).toHaveLength(2); // nor cut
  });
});

describe("code rewind from the core's change record (T-103.11)", () => {
  async function twoTurns() {
    const t = run({ gitSnapshots: true });
    const ws = repo();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: ws });
    await t.ready(0, "claude-1");
    await t.turn(session_id, 0, "one", toolWrite(ws, "edited.txt", "v2 by Edit\n"));
    await t.turn(session_id, 0, "two", (h) => {
      toolWrite(ws, "made.txt", "new by Write\n")(h);
      writeFileSync(path.join(ws, "shell.txt"), "v2 by sed\n");
    });
    return { t, ws, session_id };
  }

  it("records which files each turn changed, and by whom", async () => {
    const { t, session_id } = await twoTurns();
    const files = (await t.chat(session_id)).filter((x) => x.type === "turn_files");
    expect(files).toEqual([
      expect.objectContaining({ turn: 1, files: [{ path: "edited.txt", change: "modified", by: "tool", added: 1, removed: 1 }] }),
      expect.objectContaining({
        turn: 2,
        files: expect.arrayContaining([
          { path: "made.txt", change: "added", by: "tool", added: 1, removed: 0 },
          { path: "shell.txt", change: "modified", by: "other", added: 1, removed: 1 },
        ]),
      }),
    ]);
  }, 300_000);

  it("a Codex patch over several files counts every file as the AI's own, also where one is moved to (T-353)", async () => {
    const t = run({ gitSnapshots: true });
    const ws = repo();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: ws, backend: "codex" });
    await t.ready(0, "thread-1");
    const add = (file: string) => ({ path: path.join(ws, file), kind: { type: "add" }, diff: "" });
    await t.turn(session_id, 0, "one", (h) => {
      const changes = [{ path: path.join(ws, "edited.txt"), kind: { type: "update", move_path: path.join(ws, "moved.txt") }, diff: "" }, add("made1.txt"), add("made2.txt")];
      h.emit({ type: "tool.start", ...itemStart({ type: "fileChange", id: "p1", changes })! });
      renameSync(path.join(ws, "edited.txt"), path.join(ws, "moved.txt"));
      for (const f of ["made1.txt", "made2.txt"]) writeFileSync(path.join(ws, f), "new\n");
      writeFileSync(path.join(ws, "shell.txt"), "by a command\n");
    });
    expect(await t.client.call("session.rewind_preview", { session_id, keep_user_turns: 0 })).toEqual({
      restore: ["edited.txt"],
      remove: ["made1.txt", "made2.txt", "moved.txt"],
      conflict: [],
      other: ["shell.txt"],
    });
  }, 300_000);

  it("preview sorts the files; a hand edit after the AI is a conflict and is left alone", async () => {
    const { t, ws, session_id } = await twoTurns();
    expect(await t.client.call("session.rewind_preview", { session_id, keep_user_turns: 0 })).toEqual({ restore: ["edited.txt"], remove: ["made.txt"], conflict: [], other: ["shell.txt"] });
    writeFileSync(path.join(ws, "edited.txt"), "hand edit\n");
    const p = await t.client.call<{ conflict: string[] }>("session.rewind_preview", { session_id, keep_user_turns: 0 });
    expect(p.conflict).toEqual(["edited.txt"]);
    const head = sh(ws, "rev-parse", "HEAD");
    const r = await t.client.call("session.rewind", { session_id, keep_user_turns: 0, code: true, conversation: false });
    expect(r).toEqual({ ok: true, restored: 1, removed: 1, skipped: ["edited.txt"] });
    expect(read(ws, "edited.txt")).toBe("hand edit\n");
    expect(read(ws, "shell.txt")).toBe("v1\n");
    expect(existsSync(path.join(ws, "made.txt"))).toBe(false);
    expect(sh(ws, "rev-parse", "HEAD")).toBe(head);
    expect(sh(ws, "diff", "--cached", "--name-only")).toBe("");
    // Code only: the conversation is kept.
    const recs = await t.chat(session_id);
    expect(recs.filter((x) => x.type === "user")).toHaveLength(2);
    expect(recs.at(-1)).toMatchObject({ type: "rewind", code: true, conversation: false, restored: 1, removed: 1, skipped: 1 });
  }, 300_000);

  it("picked files only, conflicts included when picked; undo puts the files back", async () => {
    const { t, ws, session_id } = await twoTurns();
    writeFileSync(path.join(ws, "edited.txt"), "hand edit\n");
    await t.client.call("session.rewind", { session_id, keep_user_turns: 0, code: true, conversation: false, files: ["edited.txt"] });
    expect(read(ws, "edited.txt")).toBe("v1\n");
    expect(read(ws, "shell.txt")).toBe("v2 by sed\n");
    expect(await t.client.call("session.rewind_undo", { session_id })).toEqual({ ok: true, restored: 1, removed: 0 });
    expect(read(ws, "edited.txt")).toBe("hand edit\n");
    await expect(t.client.call("session.rewind_undo", { session_id })).rejects.toThrow(/no code rewind to undo/);
  }, 300_000);

  it("rewind_state tells Studio a code rewind can be undone, also for a chat not reopened yet (T-121)", async () => {
    const { t, ws, session_id } = await twoTurns();
    expect(await t.client.call("session.rewind_state", { session_id })).toEqual({ undo: null });
    await t.client.call("session.rewind", { session_id, keep_user_turns: 1, code: true, conversation: false });
    expect(await t.client.call("session.rewind_state", { session_id })).toEqual({ undo: { restored: 1, removed: 1 } });
    // The app restarted: the core no longer has the chat live, Studio reopens it only on the next message.
    await t.client.call("session.close", { session_id });
    expect(await t.client.call("session.rewind_state", { session_id })).toEqual({ undo: { restored: 1, removed: 1 } });
    expect(await t.client.call("session.rewind_undo", { session_id })).toEqual({ ok: true, restored: 2, removed: 0 });
    expect(read(ws, "shell.txt")).toBe("v2 by sed\n");
    expect(existsSync(path.join(ws, "made.txt"))).toBe(true);
    expect(await t.client.call("session.rewind_state", { session_id })).toEqual({ undo: null });
    await expect(t.client.call("session.rewind_state", { session_id: "../x" })).rejects.toThrow(/unknown session/);
  }, 300_000);

  it("after a full cut, undo and a reopen, a code rewind uses the snapshot of the message picked (T-147)", async () => {
    const t = run({ gitSnapshots: true });
    const ws = repo();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: ws });
    await t.ready(0, "claude-1");
    await t.turn(session_id, 0, "one", toolWrite(ws, "t.txt", "v1\n"));
    // Cut the whole conversation and the code, then undo the code: the file is back, the chat is empty.
    await t.client.call("session.rewind", { session_id, keep_user_turns: 0, text: "one", code: true });
    expect(existsSync(path.join(ws, "t.txt"))).toBe(false);
    await t.client.call("session.rewind_undo", { session_id });
    expect(read(ws, "t.txt")).toBe("v1\n");
    // The app restarted; Studio reopens the chat on the next message.
    await t.client.call("session.close", { session_id });
    await t.client.call("session.create", { workspace: ws, reopen_session_id: session_id });
    const h = t.started.length - 1;
    await t.ready(h, "claude-2");
    await t.turn(session_id, h, "edit it", toolWrite(ws, "t.txt", "v2\n"));
    // "Restore code to here" on that message (the only one shown): the file goes back to v1, not deleted.
    expect(await t.client.call("session.rewind_preview", { session_id, keep_user_turns: 0 })).toMatchObject({ restore: ["t.txt"], remove: [] });
    const r = await t.client.call("session.rewind", { session_id, keep_user_turns: 0, code: true, conversation: false });
    expect(r).toMatchObject({ ok: true, restored: 1, removed: 0 });
    expect(read(ws, "t.txt")).toBe("v1\n");
    const recs = await t.chat(session_id);
    const msg = recs.find((x) => x.type === "user");
    expect(recs.at(-1)).toMatchObject({ type: "rewind", to_turn: (msg as { turn: number }).turn });
    // A fork that keeps that one message copies it, whatever its turn number.
    const { session_id: fork } = await t.client.call<{ session_id: string }>("session.fork", { session_id, keep_user_turns: 1 });
    expect((await t.chat(fork)).filter((x) => x.type === "user").map((x) => (x as { text: string }).text)).toEqual(["edit it"]);
  }, 300_000);

  it("rewind_state: a new turn ends the undo; a fork carries no undo (T-121)", async () => {
    const { t, session_id } = await twoTurns();
    await t.client.call("session.rewind", { session_id, keep_user_turns: 1, code: true, conversation: false });
    const { session_id: fork } = await t.client.call<{ session_id: string }>("session.fork", { session_id, keep_user_turns: 2 });
    expect(await t.client.call("session.rewind_state", { session_id: fork })).toEqual({ undo: null });
    await t.turn(session_id, 0, "three");
    expect(await t.client.call("session.rewind_state", { session_id })).toEqual({ undo: null });
  }, 300_000);

  it("code + conversation rewinds one turn; the removed restore_files flag is ignored", async () => {
    const { t, ws, session_id } = await twoTurns();
    const r = await t.client.call("session.rewind", { session_id, keep_user_turns: 1, text: "two", code: true });
    expect(r).toMatchObject({ ok: true, skipped: [] });
    expect(read(ws, "edited.txt")).toBe("v2 by Edit\n"); // turn 1 is kept
    expect(read(ws, "shell.txt")).toBe("v1\n");
    expect(existsSync(path.join(ws, "made.txt"))).toBe(false);
    expect((await t.chat(session_id)).filter((x) => x.type === "user")).toHaveLength(1);
  }, 300_000);

  it("not available outside git", async () => {
    const t = run();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("rewind-plain-") });
    await t.ready(0, "claude-1");
    await t.turn(session_id, 0, "one");
    const p = await t.client.call<{ unavailable?: string }>("session.rewind_preview", { session_id, keep_user_turns: 0 });
    expect(p.unavailable).toMatch(/no file record/);
    await expect(t.client.call("session.rewind", { session_id, keep_user_turns: 0, code: true })).rejects.toThrow(/cannot rewind the code/);
  });
});

/** A web read in the turn: outside content that taints the chat (T-162). */
const webRead = (h: BackendHooks) => {
  h.emit({ type: "tool.start", callId: "web-1", name: "web_fetch", args: { url: "https://example.com" } });
  h.emit({ type: "tool.end", callId: "web-1", ok: true, output: "page", untrusted: true });
};
/** Whether the live chat `id` is tainted (the Risk Engine's input). */
const tainted = (core: { sessions: unknown }, id: string) => (core.sessions as { sessions: Map<string, { tainted: boolean }> }).sessions.get(id)!.tainted;

describe("taint follows the conversation (T-162)", () => {
  it("stays over later turns; a rewind before the tainted turn clears it, a fork carries it only when the copy keeps that turn", async () => {
    const t = run();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("taint-ws-") });
    await t.ready(0, "claude-1");
    await t.turn(session_id, 0, "one");
    expect(tainted(t.core, session_id)).toBe(false);
    await t.turn(session_id, 0, "two", webRead);
    expect(tainted(t.core, session_id)).toBe(true);
    await t.turn(session_id, 0, "three");
    expect(tainted(t.core, session_id)).toBe(true);
    expect((await t.chat(session_id)).filter((r) => r.type === "taint")).toMatchObject([{ turn: 2, source: "web_fetch" }]);

    const whole = await t.client.call<{ session_id: string }>("session.fork", { session_id });
    expect(tainted(t.core, whole.session_id)).toBe(true);
    const before = await t.client.call<{ session_id: string }>("session.fork", { session_id, keep_user_turns: 1, text: "two" });
    expect(tainted(t.core, before.session_id)).toBe(false);

    await t.client.call("session.rewind", { session_id, keep_user_turns: 2, text: "three" });
    expect(tainted(t.core, session_id)).toBe(true);
    await t.client.call("session.rewind", { session_id, keep_user_turns: 1, text: "two" });
    expect(tainted(t.core, session_id)).toBe(false);
    // Tainted again later: a new record, so a reopen sees it.
    await t.turn(session_id, t.started.length - 1, "two again", webRead);
    expect((await t.chat(session_id)).filter((r) => r.type === "taint")).toMatchObject([{ turn: 2 }]);
  });
});

describe("session.fork on a core chat", () => {
  it("a new chat in the same folder forks the Claude session at the cut and copies chat.jsonl; the source is untouched", async () => {
    const t = run();
    const ws = tmp("fork-ws-");
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: ws, model: "opus", permission: "manual" });
    await t.ready(0, "claude-1");
    await t.turn(session_id, 0, "one");
    await t.turn(session_id, 0, "two");
    const before = await t.chat(session_id);
    const r = await t.client.call<{ session_id: string }>("session.fork", { session_id, keep_user_turns: 1, text: "two" });
    expect(r.session_id).toBe("c-2");
    expect(t.started[1]).toMatchObject({ sessionId: "c-2", cwd: path.resolve(ws), model: "opus", resume: { backendSessionId: "claude-1", fork: true, atMessageId: "a1b" } });
    expect(t.closed).toEqual([]);
    const copy = await t.chat("c-2");
    expect(copy.filter((x) => x.type === "user").map((x) => (x as { text: string }).text)).toEqual(["one"]);
    expect(await t.chat(session_id)).toEqual(before);
    await expect(t.client.call("session.prompt", { session_id: "c-2", text: "next" })).resolves.toMatchObject({ ok: true, turn: 2 });
    await expect(t.client.call("session.prompt", { session_id, text: "source still works" })).resolves.toMatchObject({ ok: true });
  });

  it("whole chat: fork without a cut; cut before the first message: an empty chat", async () => {
    const t = run();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("fork-ws-") });
    await t.ready(0, "claude-1");
    await t.turn(session_id, 0, "one");
    await t.client.call("session.fork", { session_id });
    expect(t.started[1]!.resume).toEqual({ backendSessionId: "claude-1", fork: true });
    expect((await t.chat("c-2")).filter((x) => x.type === "user")).toHaveLength(1);
    await t.client.call("session.fork", { session_id, keep_user_turns: 0, text: "one" });
    expect(t.started[2]!.resume).toBeUndefined();
    expect((await t.chat("c-3")).filter((x) => x.type === "user")).toHaveLength(0);
  });
});
