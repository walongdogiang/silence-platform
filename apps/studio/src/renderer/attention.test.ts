import { describe, expect, it } from "vitest";
import { chatAttention, MAX_ROWS, type AttentionInput } from "./attention";
import type { ChatThread } from "./models";
import { startRun } from "./runStatus";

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

  it("chats in other folders only count their waiting ones, outside the list", () => {
    const other = { workspace: "D:/other" };
    const s = chatAttention(
      input([thread("a", other), thread("b", { ...other, unread: true }), thread("c")], {
        questions: { "s-a": question("s-a", "x") as never },
        runs: { "s-c": startRun(0) },
      }),
    );
    expect(s.waitingElsewhere).toBe(1);
    expect(s.byId.a).toBeUndefined();
    expect(s.rows.map((r) => r.thread.id)).toEqual(["c"]);
  });

  it("rows go waiting → running → new, newest first, capped", () => {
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
    expect(m.rows).toHaveLength(MAX_ROWS);
    expect(m.counts.new).toBe(12);
    expect(m.rows[0]!.thread.id).toBe("n11");
  });
});
