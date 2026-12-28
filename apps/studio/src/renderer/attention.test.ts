import { describe, expect, it } from "vitest";
import { chatAttention, chatDots, sinceLast, type AttentionInput } from "./attention";
import type { ChatLine, ChatThread } from "./models";
import { startRun } from "./runStatus";
import type { PrInfo } from "./types";

const WS = "D:/w";
function thread(id: string, over: Partial<ChatThread> = {}): ChatThread {
  return { id, sessionId: `s-${id}`, workspace: WS, title: id, preview: "", updatedAt: 0, lines: [], ...over };
}
function input(threads: ChatThread[], over: Partial<AttentionInput> = {}): AttentionInput {
  return { threads, workspace: WS, activeId: "", runs: {}, perms: {}, questions: {}, plans: {}, now: 1000, ...over };
}
const perm = (sid: string, expiresAt?: number) => ({ session_id: sid, request_id: "r", name: "shell", input: {}, reason: "", expiresAt });
const question = (sid: string, text: string) => ({ session_id: sid, request_id: "q", questions: [{ question: text, header: "H", options: [], multiSelect: false }] });

describe("chatAttention", () => {
  it("a permission card makes a running chat wait, without text", () => {
    const s = chatAttention(input([thread("a")], { runs: { "s-a": startRun(0) }, perms: { "s-a": perm("s-a") } }));
    expect(s.byId.a).toEqual({ state: "waiting", kind: "perm" });
    expect(s.counts).toEqual({ waiting: 1, running: 0, new: 0 });
  });

  it("a question waits with its first question as the reason", () => {
    const s = chatAttention(input([thread("a")], { runs: { "s-a": startRun(0) }, questions: { "s-a": question("s-a", "Postgres or SQLite?") as never } }));
    expect(s.byId.a).toEqual({ state: "waiting", kind: "question", reason: "Postgres or SQLite?" });
  });

  it("a stopping turn does not wait on its cards", () => {
    const run = { ...startRun(0), stopping: true };
    const s = chatAttention(input([thread("a")], { runs: { "s-a": run }, perms: { "s-a": perm("s-a") }, questions: { "s-a": question("s-a", "x") as never } }));
    expect(s.byId.a).toEqual({ state: "running" });
  });

  it("a permission card past its countdown no longer waits", () => {
    const s = chatAttention(input([thread("a")], { now: 2000, runs: { "s-a": startRun(0) }, perms: { "s-a": perm("s-a", 1500) } }));
    expect(s.byId.a?.state).toBe("running");
    const t = chatAttention(input([thread("a")], { now: 1000, runs: { "s-a": startRun(0) }, perms: { "s-a": perm("s-a", 1500) } }));
    expect(t.byId.a?.state).toBe("waiting");
  });

  it("a plan waits only while its chat has no turn running", () => {
    const idle = chatAttention(input([thread("a")], { plans: { "s-a": "# plan" } }));
    expect(idle.byId.a).toEqual({ state: "waiting", kind: "plan" });
    const busy = chatAttention(input([thread("a")], { plans: { "s-a": "# plan" }, runs: { "s-a": startRun(0) } }));
    expect(busy.byId.a).toEqual({ state: "running" });
  });

  it("a chat that was cut off says so while it is new, not once it was opened (T-359)", () => {
    const s = chatAttention(input([thread("a", { unread: true }), thread("b")], { cuts: { "s-a": {}, "s-b": {} } }));
    expect(s.byId).toEqual({ a: { state: "new", cut: true } });
  });

  it("unread is new, except the open chat and archived chats", () => {
    const s = chatAttention(input([thread("a", { unread: true }), thread("b", { unread: true }), thread("c", { unread: true, archived: true })], { activeId: "b" }));
    expect(Object.keys(s.byId)).toEqual(["a"]);
    expect(s.counts.new).toBe(1);
  });

  it("chats of other projects count and are listed too, with the name of their project (T-372.3)", () => {
    const other = { workspace: "D:/other" };
    const s = chatAttention(
      input([thread("a", other), thread("b", { ...other, unread: true }), thread("c")], {
        questions: { "s-a": question("s-a", "x") as never },
        runs: { "s-c": startRun(0) },
      }),
    );
    expect(s.counts).toEqual({ waiting: 1, running: 1, new: 1 });
    expect(s.rows.map((r) => [r.thread.id, r.project])).toEqual([["a", "other"], ["c", undefined], ["b", "other"]]);
  });

  it("rows go waiting → running → new, newest first", () => {
    const ts = [
      thread("new1", { unread: true, updatedAt: 9 }),
      thread("run1", { updatedAt: 1 }),
      thread("run2", { updatedAt: 5 }),
      thread("wait1", { updatedAt: 0 }),
    ];
    const s = chatAttention(input(ts, { runs: { "s-run1": startRun(0), "s-run2": startRun(0), "s-wait1": startRun(0) }, perms: { "s-wait1": perm("s-wait1") } }));
    expect(s.rows.map((r) => r.thread.id)).toEqual(["wait1", "run2", "run1", "new1"]);
    const many = Array.from({ length: 12 }, (_, i) => thread(`n${i}`, { unread: true, updatedAt: i }));
    const m = chatAttention(input(many));
    expect(m.rows).toHaveLength(12);
    expect(m.counts.new).toBe(12);
    expect(m.rows[0]!.thread.id).toBe("n11");
  });
});

describe("chatDots (T-372.2)", () => {
  const pr = (over: Partial<PrInfo> = {}): PrInfo => ({ url: "u", repo: "a/b", number: 1, title: "", state: "open", draft: false, conflict: false, checks: "pass", additions: 0, deletions: 0, sessions: [], linked_at: 0, checked_at: 1, ...over }) as PrInfo;
  const red = [pr({ checks: "fail" })];
  const states = (inp: AttentionInput, prs: Record<string, PrInfo[]> = {}) => Object.fromEntries(Object.entries(chatDots(inp, prs)).map(([id, d]) => [id, d.state]));
  const user = { kind: "user", text: "go" } as const;
  const error = { kind: "error", message: "x" } as const;
  const verify = (ok: boolean): ChatLine => ({ kind: "verify", ok, round: 1, final: true, source: "user", changed: 1, checks: [] });

  it("the first of waiting, failed, running, done counts", () => {
    const run = { "s-a": startRun(0) };
    const perms = { "s-a": perm("s-a") };
    const t = [thread("a", { unread: true })];
    expect(states(input(t, { runs: run, perms }), { a: red })).toEqual({ a: "waiting" });
    expect(states(input(t, { runs: run }), { a: red })).toEqual({ a: "failed" });
    expect(states(input(t, { runs: run }))).toEqual({ a: "running" });
    expect(states(input(t))).toEqual({ a: "done" });
    expect(states(input([thread("a")]))).toEqual({});
  });

  it("an error, failed checks and a cut-off turn are red until the chat is opened", () => {
    const t = [
      thread("err", { unread: true, lines: [user, error] }),
      thread("checks", { unread: true, lines: [user, verify(false)] }),
      thread("cut", { unread: true }),
      thread("fixed", { unread: true, lines: [user, verify(false), verify(true)] }),
      thread("later", { unread: true, lines: [user, verify(false), user] }),
    ];
    const cuts = { "s-cut": {} };
    expect(states(input(t, { cuts }))).toEqual({ err: "failed", checks: "failed", cut: "failed", fixed: "done", later: "done" });
    expect(states(input(t.map((x) => ({ ...x, unread: false })), { cuts }))).toEqual({});
  });

  it("a chat marked as unread shows it, also the open one and an archived one; the chip does not count those", () => {
    const inp = input([thread("open", { unread: true, lines: [user, error] }), thread("old", { unread: true, archived: true })], { activeId: "open" });
    const unread = { state: "done", label: "history.unread" };
    expect(chatDots(inp, {})).toEqual({ open: unread, old: unread });
    expect(chatAttention(inp).counts.new).toBe(0);
  });

  it("a PR in trouble stays red after the chat was opened, but not in an archived chat", () => {
    const inp = input([thread("a"), thread("b", { archived: true })], { activeId: "a" });
    expect(states(inp, { a: [pr({ conflict: true })], b: red })).toEqual({ a: "failed" });
  });

  it("a red PR does not change what the chip counts", () => {
    const inp = input([thread("a"), thread("b")], { runs: { "s-a": startRun(0) } });
    expect(states(inp, { a: red, b: red })).toEqual({ a: "failed", b: "failed" });
    expect(chatAttention(inp).counts).toEqual({ waiting: 0, running: 1, new: 0 });
  });

  it("chats of every project have their dot (T-372.3)", () => {
    expect(states(input([thread("a", { unread: true, workspace: "D:/other" })]))).toEqual({ a: "done" });
  });
});

describe("sinceLast (T-372.15)", () => {
  it("what waits, failed or is done and was not opened, of every project; most urgent first, then newest; five at most", () => {
    const t = [
      thread("seen", { updatedAt: 99 }),
      thread("runs", { updatedAt: 98 }),
      thread("done", { unread: true, updatedAt: 5 }),
      thread("newer", { unread: true, updatedAt: 6, workspace: "D:/site" }),
      thread("bad", { unread: true, updatedAt: 1, lines: [{ kind: "error", message: "x" }] as ChatLine[] }),
      thread("asks", { updatedAt: 2 }),
      thread("away", { unread: true, archived: true, updatedAt: 97 }),
    ];
    const dots = chatDots(input(t, { runs: { "s-runs": startRun(0), "s-asks": startRun(0) }, questions: { "s-asks": question("s-asks", "Which?") as never } }), {});
    expect(sinceLast(t, dots).map((r) => [r.thread.id, r.dot.state, r.project])).toEqual([
      ["asks", "waiting", "w"],
      ["bad", "failed", "w"],
      ["newer", "done", "site"],
      ["done", "done", "w"],
    ]);
    const many = Array.from({ length: 9 }, (_, i) => thread(`t${i}`, { unread: true, updatedAt: i }));
    expect(sinceLast(many, chatDots(input(many), {})).map((r) => r.thread.id)).toEqual(["t8", "t7", "t6", "t5", "t4"]);
    expect(sinceLast([], {})).toEqual([]);
  });
});
