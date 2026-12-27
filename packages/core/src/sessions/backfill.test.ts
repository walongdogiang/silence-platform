// Backfill after the core died mid-turn (T-103.12): what is copied from the CLI's history, what is
// skipped as already written, how the turn and dead hand-offs are closed, and the turn's files.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { toHistory } from "../backends/claude/history.js";
import type { Backend, HistoryItem } from "../backends/types.js";
import { takeSnapshot } from "../git/snapshot.js";
import type { TranscriptMessage } from "../metrics/metrics.js";
import { ChatLog, toolSummary, type ChatBody, type ChatRecord } from "../store/chatLog.js";
import { redactValue } from "../store/redact.js";
import { writerPrompt } from "../review/auto.js";
import { type CheckResult, fixPrompt } from "../verify/verify.js";
import { backfill, LOST_DISPATCH, planBackfill } from "./backfill.js";
import { splitContinueText } from "./split.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

let seq = 0;
const rec = (b: ChatBody): ChatRecord => ({ v: 1, seq: ++seq, ts: "t", ...b }) as ChatRecord;
const u = (text: string, ref?: string): HistoryItem => ({ kind: "user", text, ...(ref ? { ref } : {}) });
const a = (ref: string, text: string, stop?: string): HistoryItem => ({ kind: "assistant", ref, text, ...(stop ? { stop } : {}) });
const t = (ref: string, name: string, p: string, ok = true): HistoryItem => ({ kind: "tool", ref, name, args: { path: p }, ok });

/** Turn 1 done; turn 2 started, one answer and one tool call written before the core died. */
const RECORDS = (): ChatRecord[] => [
  rec({ type: "chat.start", cwd: "/w", backend: "claude", mode: "agent" }),
  rec({ type: "user", turn: 1, text: "one" }),
  rec({ type: "assistant", turn: 1, cli: "claude", text: "first", ref: "m1" }),
  rec({ type: "turn_end", turn: 1, stop: "end_turn" }),
  rec({ type: "user", turn: 2, text: "two" }),
  rec({ type: "assistant", turn: 2, cli: "claude", text: "working", ref: "m2" }),
  rec({ type: "tool", turn: 2, cli: "claude", name: "edit", summary: "edit a.txt", ok: true }),
];

const HISTORY: HistoryItem[] = [
  u("one"),
  a("m1", "first", "end_turn"),
  u("two\n\n<context>"),
  a("m2", "working"),
  t("m2", "edit", "a.txt"),
  t("m3", "write", "b.txt"),
  a("m4", "all done", "end_turn"),
  u("typed later in a terminal"),
  a("m5", "not ours", "end_turn"),
];

describe("planBackfill", () => {
  it("copies what follows the written records, up to the next typed prompt, and ends the turn", () => {
    const p = planBackfill(RECORDS(), HISTORY, "claude");
    expect(p.turn).toBe(2);
    expect(p.records).toEqual([
      { type: "tool", turn: 2, cli: "claude", name: "write", summary: "write b.txt", ok: true, backfilled: true },
      { type: "assistant", turn: 2, cli: "claude", text: "all done", ref: "m4", backfilled: true },
    ]);
    expect(p.stop).toBe("end_turn");
    expect(p.edited).toEqual(["a.txt", "b.txt"]);
  });

  it("finds the written records though they are masked (T-293)", () => {
    const pw = "hunter2".repeat(2); // fake
    const recs = [
      ...RECORDS().slice(0, 4),
      ...([
        { type: "user", turn: 2, text: `is "password": "${pw}" right` },
        { type: "assistant", turn: 2, cli: "agy", text: `it is DB_PASS=${pw}` },
        { type: "tool", turn: 2, cli: "agy", name: "edit", summary: `edit postgres://app:${pw}@db/x`, ok: true },
      ] as ChatBody[]).map((b) => rec(redactValue(b))),
    ];
    expect(JSON.stringify(recs)).not.toContain(pw);
    const hist = [u("one"), a("x1", "first"), u(`is "password": "${pw}" right\n\n<context>`), a("x2", `it is DB_PASS=${pw}`), t("x2", "edit", `postgres://app:${pw}@db/x`), a("x3", "done", "end_turn")];
    expect(planBackfill(recs, hist, "agy").records).toEqual([{ type: "assistant", turn: 2, cli: "agy", text: "done", ref: "x3", backfilled: true }]);
  });

  it("finds the records written before T-314, when any word behind bearer was masked", () => {
    const old = { user: "use [REDACTED]", say: "[REDACTED] it is" };
    const recs = [
      ...RECORDS().slice(0, 4),
      rec({ type: "user", turn: 2, text: old.user }),
      rec({ type: "assistant", turn: 2, cli: "agy", text: old.say }),
      rec({ type: "tool", turn: 2, cli: "agy", name: "edit", summary: "edit docs/[REDACTED]", ok: true }),
    ];
    const hist = [u("one"), a("x1", "first"), u("use bearer authentication\n\n<context>"), a("x2", "Bearer authentication it is"), t("x2", "edit", "docs/bearer notes"), a("x3", "done", "end_turn")];
    expect(planBackfill(recs, hist, "agy").records).toEqual([{ type: "assistant", turn: 2, cli: "agy", text: "done", ref: "x3", backfilled: true }]);
  });

  it("finds the records written before T-323, when `Authorization: Basic` was not masked", () => {
    const typed = "send Authorization: Basic abc or Authorization: Bearer abc";
    const old = "send Authorization: Basic abc or Authorization: [REDACTED]";
    const recs = [
      ...RECORDS().slice(0, 4),
      rec({ type: "user", turn: 2, text: old }),
      rec({ type: "assistant", turn: 2, cli: "agy", text: `${old} now` }),
    ];
    const hist = [u("one"), a("x1", "first"), u(`${typed}\n\n<context>`), a("x2", `${typed} now`), a("x3", "done", "end_turn")];
    expect(planBackfill(recs, hist, "agy").records).toEqual([{ type: "assistant", turn: 2, cli: "agy", text: "done", ref: "x3", backfilled: true }]);
  });

  it("goes on past what the core itself sent in the turn: a fix round cut off is lost, a finished one is not (T-359)", () => {
    const failed = [{ command: "npm test", ok: false, ms: 1, output: "two failed" }] as unknown as CheckResult[];
    for (const own of [fixPrompt(failed, 1), writerPrompt("r1", [], String), splitContinueText({ from: "/a", to: "/b", dirty: [] })]) {
      const before = [...HISTORY.slice(0, 7), u(own)];
      expect(planBackfill(RECORDS(), before, "claude").stop, "nothing done yet").toBe("lost");
      expect(planBackfill(RECORDS(), [...before, a("m6", "fixing"), t("m6", "edit", "c.txt")], "claude")).toMatchObject({ stop: "lost", edited: ["a.txt", "b.txt", "c.txt"] });
      const whole = planBackfill(RECORDS(), [...before, a("m6", "fixed", "end_turn"), u("typed later"), a("m7", "not ours")], "claude");
      expect(whole.stop).toBe("end_turn");
      expect(whole.records.at(-1)).toMatchObject({ text: "fixed" });
    }
  });

  it("a Claude turn cut off right after the move to a worktree is lost, as its transcript has it (T-359)", () => {
    const said = (id: string, text: string) => ({ type: "assistant", message: { id, stop_reason: "end_turn", content: [{ type: "text", text }] } });
    const go = splitContinueText({ from: "/a", to: "/b", dirty: [] });
    for (const content of [go, [{ type: "text", text: go }]]) {
      const cut = [{ type: "user", message: { content: "two" } }, said("m2", "working"), { type: "user", message: { content } }] as unknown as TranscriptMessage[];
      expect(planBackfill(RECORDS(), toHistory(cut, "/w"), "claude").stop).toBe("lost");
      expect(planBackfill(RECORDS(), toHistory([...cut, said("m3", "changed it")] as unknown as TranscriptMessage[], "/w"), "claude")).toMatchObject({ stop: "end_turn", records: [{ text: "changed it" }] });
    }
  });

  it("a turn held back for the move to a worktree is lost until the CLI was told to go on (T-359)", () => {
    const held = [...RECORDS(), rec({ type: "turn_moves", turn: 2 })];
    expect(planBackfill(held, HISTORY, "claude").stop).toBe("lost");
    const go = u(splitContinueText({ from: "/a", to: "/b", dirty: [] }));
    expect(planBackfill(held, [...HISTORY.slice(0, 7), go, a("m6", "changed", "end_turn")], "claude").stop).toBe("end_turn");
  });

  it("history cut mid-turn: stop is lost", () => {
    const p = planBackfill(RECORDS(), HISTORY.slice(0, 6), "claude");
    expect(p.records.map((r) => r.type)).toEqual(["tool"]);
    expect(p.stop).toBe("lost");
  });

  it("tool calls of one message finishing in another order are not written twice", () => {
    const recs = [...RECORDS().slice(0, 6), rec({ type: "tool", turn: 2, cli: "claude", name: "edit", summary: "edit c.txt", ok: true })];
    const hist = [u("two"), a("m2", "working"), t("m2", "edit", "a.txt"), t("m2", "edit", "c.txt")];
    expect(planBackfill(recs, hist, "claude").records).toEqual([{ type: "tool", turn: 2, cli: "claude", name: "edit", summary: "edit a.txt", ok: true, backfilled: true }]);
  });

  it("no answer written yet: finds the turn by its prompt text", () => {
    const recs = RECORDS().slice(0, 5);
    const p = planBackfill(recs, [u("one"), a("m1", "first"), u("two"), a("m2", "hello", "end_turn")], "claude");
    expect(p.records).toEqual([{ type: "assistant", turn: 2, cli: "claude", text: "hello", ref: "m2", backfilled: true }]);
    expect(p.stop).toBe("end_turn");
  });

  it("a web search the core did not live to see taints the chat, once, also when only its taint was lost (T-334)", () => {
    const found: HistoryItem = { kind: "tool", ref: "w", name: "web_search", args: { query: "node lts" }, ok: true, untrusted: true };
    const history = [u("one"), a("m1", "first"), u("two"), a("m2", "working"), t("e1", "edit", "a.txt"), found, { ...found, ref: "w2" }];
    const taints = (r: ChatRecord[]) => planBackfill(r, history, "codex").records.filter((x) => x.type === "taint");
    expect(taints(RECORDS())).toEqual([{ type: "taint", turn: 2, source: "web_search" }]);
    const written = (n: number) => Array.from({ length: n }, () => rec({ type: "tool", turn: 2, cli: "codex", name: "web_search", summary: "web_search node lts", ok: true }));
    expect(taints([...RECORDS(), ...written(2)])).toHaveLength(1);
    expect(taints([...RECORDS(), rec({ type: "taint", turn: 1, source: "fetch" })])).toEqual([]);
  });

  it("prompt not in the history, or no history: nothing copied, the turn is lost", () => {
    const recs = RECORDS().slice(0, 5);
    expect(planBackfill(recs, [u("one"), a("m1", "first")], "claude")).toMatchObject({ turn: 2, records: [], stop: "lost" });
    expect(planBackfill(RECORDS(), null, "codex")).toMatchObject({ turn: 2, records: [], stop: "lost", edited: ["a.txt"] });
  });

  it("closes hand-offs with no dispatch_end, and nothing else when every turn ended", () => {
    const recs = [
      ...RECORDS().slice(0, 4),
      rec({ type: "dispatch", id: "d1", cli: "codex", permission: "read", goal: "g" }),
      rec({ type: "dispatch", id: "d2", cli: "codex", permission: "read", goal: "g" }),
      rec({ type: "dispatch_end", id: "d2", ok: true, ms: 5 }),
    ];
    const p = planBackfill(recs, null, "claude");
    expect(p.turn).toBeUndefined();
    expect(p.records).toEqual([{ type: "dispatch_end", id: "d1", ok: false, ms: 0, summary: LOST_DISPATCH, backfilled: true }]);
  });

  it("history ids differ from the live ones (agy): the written answer is matched by its text (T-123)", () => {
    const recs = [...RECORDS().slice(0, 5), rec({ type: "assistant", turn: 2, cli: "agy", text: "working\n", ref: "s:1" })];
    const hist = [u("one"), a("history:1", "first"), u("two"), a("history:2", "working"), t("history:2", "write", "b.txt"), a("history:3", "all done")];
    const p = planBackfill(recs, hist, "agy");
    expect(p.records).toEqual([
      { type: "tool", turn: 2, cli: "agy", name: "write", summary: "write b.txt", ok: true, backfilled: true },
      { type: "assistant", turn: 2, cli: "agy", text: "all done", ref: "history:3", backfilled: true },
    ]);
    expect(p.stop).toBe("lost");
  });

  it("the prompt in the history carries text before the typed one (agy's first prompt) (T-123)", () => {
    const recs = RECORDS().slice(0, 5);
    const p = planBackfill(recs, [u("rules\n\n---\n\none"), a("h1", "first"), u("rules\n\n---\n\ntwo"), a("h2", "hello")], "agy");
    expect(p.records).toEqual([{ type: "assistant", turn: 2, cli: "agy", text: "hello", ref: "h2", backfilled: true }]);
  });

  it("a file change with several paths (Codex) counts every path as edited (T-123)", () => {
    const recs = RECORDS().slice(0, 5);
    const hist: HistoryItem[] = [u("two"), { kind: "tool", ref: "i1", name: "edit", args: { paths: ["x.ts", "y.ts"] }, ok: true }];
    expect(planBackfill(recs, hist, "codex").edited).toEqual(["x.ts", "y.ts"]);
    // Written before the core died, with and without a history to read (T-353).
    const long = [1, 2, 3].map((n) => `D:/work/${"a-long-folder-name/".repeat(6)}file${n}.ts`);
    const call = { kind: "tool" as const, ref: "i1", name: "edit", args: { paths: long }, ok: true };
    const wrote = [...recs, rec({ type: "tool", turn: 2, cli: "codex", name: "edit", summary: toolSummary("edit", call.args), ok: true, paths: long })];
    expect(planBackfill(wrote, [u("two"), call], "codex")).toMatchObject({ records: [], edited: long });
    expect(planBackfill(wrote, null, "codex").edited).toEqual(long);
  });

  it("a Codex patch written before T-353, without a file in its summary, is not written again, nor what came after it", () => {
    const recs = [...RECORDS().slice(0, 5), rec({ type: "tool", turn: 2, cli: "codex", name: "edit", summary: "edit", ok: true }), rec({ type: "assistant", turn: 2, cli: "codex", text: "done A", ref: "m9" })];
    const hist: HistoryItem[] = [u("two"), { kind: "tool", ref: "i1", name: "edit", args: { paths: ["x.ts", "y.ts"] }, ok: true }, a("m9", "done A")];
    expect(planBackfill(recs, hist, "codex")).toMatchObject({ records: [], edited: expect.arrayContaining(["x.ts", "y.ts"]) });
  });
});

describe("toHistory (Claude transcript)", () => {
  it("keeps typed prompts, answer text and tool calls; drops subagents, tool results and injected text", () => {
    const msgs: TranscriptMessage[] = [
      { type: "user", uuid: "u1", message: { content: "fix it" } },
      { type: "assistant", uuid: "e1", message: { id: "msg1", content: [{ type: "text", text: "on it" }] } },
      { type: "assistant", uuid: "e2", message: { id: "msg1", content: [{ type: "tool_use", id: "tu1", name: "Edit", input: { file_path: "C:/w/a.ts", old_string: "x", new_string: "y" } }] } },
      { type: "assistant", uuid: "e3", parent_tool_use_id: "tu0", message: { id: "sub", content: [{ type: "text", text: "subagent" }] } },
      { type: "user", uuid: "r1", message: { content: [{ type: "tool_result", tool_use_id: "tu1", is_error: true, content: "no" }] } },
      { type: "user", uuid: "i1", message: { content: "<system-reminder>x</system-reminder>" } },
      { type: "assistant", uuid: "e4", message: { id: "msg2", stop_reason: "end_turn", content: [{ type: "text", text: "done" }] } },
      { type: "assistant", uuid: "e5", message: { id: "msg3", content: [{ type: "tool_use", id: "tu2", name: "Bash", input: { command: "npm test" } }] } },
    ];
    expect(toHistory(msgs, "C:/w")).toEqual([
      { kind: "user", text: "fix it", ref: "u1" },
      { kind: "assistant", text: "on it", ref: "msg1" },
      { kind: "tool", name: "edit", args: { path: "C:/w/a.ts", old: "x", new: "y" }, ok: false, ref: "msg1" },
      { kind: "assistant", text: "done", ref: "msg2", stop: "end_turn" },
      { kind: "tool", name: "shell", args: { command: "npm test" }, ok: false, ref: "msg3" },
    ]);
  });
});

function repo(): string {
  const root = tmp("backfill-ws-");
  sh(root, "init", "-q", "-b", "main");
  sh(root, "config", "user.name", "t");
  sh(root, "config", "user.email", "t@t");
  writeFileSync(path.join(root, "a.txt"), "v1\n");
  writeFileSync(path.join(root, "shell.txt"), "v1\n");
  sh(root, "add", ".");
  sh(root, "commit", "-q", "-m", "init");
  return root;
}

const fakeBackend = (items: HistoryItem[] | null, calls: string[] = []): Backend => ({
  info: fakeInfo("claude"),
  start: async () => ({}) as never,
  ...(items ? { history: async (sid: string) => (calls.push(sid), items) } : {}),
});

async function setup(root: string, chats: ChatLog, chat: string, snap = true): Promise<void> {
  await chats.append(chat, { type: "chat.start", cwd: root, backend: "claude", mode: "agent" });
  await chats.append(chat, { type: "link", cli: "claude", session: "c-1" });
  await chats.append(chat, { type: "user", turn: 1, text: "go" });
  if (snap) await takeSnapshot(root, chat, 1);
  await chats.append(chat, { type: "assistant", turn: 1, cli: "claude", text: "editing", ref: "m1" });
  // The core dies here; the CLI edits b.txt (write tool) and a shell command changes shell.txt.
  writeFileSync(path.join(root, "b.txt"), "new\n");
  writeFileSync(path.join(root, "shell.txt"), "v2\n");
  // After the crash the user edits a.txt by hand.
  writeFileSync(path.join(root, "a.txt"), "hand\n");
}

const HIST: HistoryItem[] = [u("go"), a("m1", "editing"), t("m1", "write", "b.txt"), t("m2", "shell", "x"), a("m3", "done", "end_turn")];

// Real git on Windows is slow under load: more than the default 5 s.
describe("backfill", { timeout: 30_000 }, () => {
  it("appends the missing records, the turn's files from its start snapshot, then turn_end; twice = no-op", async () => {
    const root = repo();
    const chats = new ChatLog(tmp("backfill-data-"));
    await setup(root, chats, "c1");
    const calls: string[] = [];
    const n = await backfill({ chats, chat: "c1", cwd: root, cli: "claude", backend: fakeBackend(HIST, calls), session: "c-1" });
    expect(calls).toEqual(["c-1"]);
    const recs = await chats.read("c1");
    const tail = recs.slice(-n).map(({ v: _v, seq: _s, ts: _t, ...b }) => b);
    expect(tail.map((r) => r.type)).toEqual(["tool", "tool", "assistant", "turn_files", "turn_end"]);
    expect(tail.every((r) => (r as { backfilled?: boolean }).backfilled)).toBe(true);
    const files = tail.find((r) => r.type === "turn_files") as { files: Array<{ path: string; change: string; by: string }> };
    expect(files.files.sort((x, y) => x.path.localeCompare(y.path))).toEqual([
      { path: "a.txt", change: "modified", by: "other", added: 1, removed: 1 },
      { path: "b.txt", change: "added", by: "tool", added: 1, removed: 0 },
      { path: "shell.txt", change: "modified", by: "other", added: 1, removed: 1 },
    ]);
    expect(tail.at(-1)).toEqual({ type: "turn_end", turn: 1, stop: "end_turn", backfilled: true });

    expect(await backfill({ chats, chat: "c1", cwd: root, cli: "claude", backend: fakeBackend(HIST, calls), session: "c-1" })).toBe(0);
    expect(calls).toEqual(["c-1"]); // the history is not read when no turn is open
  });

  it("no start snapshot: no turn_files; CLI without history: turn lost", async () => {
    const root = repo();
    const chats = new ChatLog(tmp("backfill-data-"));
    await setup(root, chats, "c2", false);
    await backfill({ chats, chat: "c2", cwd: root, cli: "codex", backend: fakeBackend(null), session: "c-1" });
    const types = (await chats.read("c2")).map((r) => r.type);
    expect(types.slice(-1)).toEqual(["turn_end"]);
    expect(types).not.toContain("turn_files");
    expect((await chats.read("c2")).at(-1)).toMatchObject({ stop: "lost", backfilled: true });
  });

  it("reading the history fails: the turn is still closed as lost (T-123)", async () => {
    const root = repo();
    const chats = new ChatLog(tmp("backfill-data-"));
    await setup(root, chats, "c3", false);
    const failing: Backend = { ...fakeBackend(null), history: async () => { throw new Error("app-server gone"); } };
    await backfill({ chats, chat: "c3", cwd: root, cli: "codex", backend: failing, session: "c-1" });
    expect((await chats.read("c3")).at(-1)).toMatchObject({ type: "turn_end", stop: "lost", backfilled: true });
  });
});
