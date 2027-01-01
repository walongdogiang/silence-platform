import { describe, expect, it } from "vitest";
import { blocks, type ChatItem, EMPTY_VIEW, permissionText, toolNow } from "./chatState";
import { homeNeeds, homeRows, loadSeen, markSeen, type States, statesMark } from "./homeState";
import type { PhoneJobSummary } from "./jobTypes";

const NOW = Date.parse("2026-12-25T10:00:00Z");
const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
const chat = (id: string, over: Partial<ChatItem> = {}): ChatItem => ({ session_id: id, title: id, workspace: "shop", live: true, archived: false, updated_at: at(100), ...over });
const job = (id: string, over: Partial<PhoneJobSummary> = {}) => ({ id, project: "shop", title: id, cli: "claude", state: "done", step: "work", created_at: at(90), ended_at: at(50), ...over }) as PhoneJobSummary;
const memory = () => {
  const kept: Record<string, string> = {};
  return { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => void (kept[k] = v) };
};
const states = (over: Partial<States> = {}): States => ({ chats: [], cards: [], ...over });

describe("home list (T-327.2)", () => {
  const seen = { since: NOW - 60 * 60_000, at: {} };

  it("what waits or runs first, then the latest; the dot says how it stands", () => {
    const rows = homeRows(
      [chat("old"), chat("failed", { ended: { at: at(9), outcome: "failed" } }), chat("done", { ended: { at: at(2), outcome: "done" } }), chat("runs"), chat("asks"), chat("closed", { live: false })],
      [job("job-done"), job("job-paused", { state: "needs_you", paused: true } as never)],
      states({ chats: [{ session_id: "runs", state: "running" }, { session_id: "asks", state: "needs_you" }] }),
      seen,
      NOW,
    );
    expect(rows.map((r) => [r.id, r.dot])).toEqual([["job-paused", "wait"], ["asks", "wait"], ["runs", "run"], ["done", "new"], ["failed", "failed"], ["job-done", "new"], ["old", "none"]]);
    expect(homeRows([chat("runs")], [], states({ chats: [{ session_id: "runs", state: "running", steps: { current: 2, total: 5, text: "Write tests" } }] }), seen, NOW)[0]!.line).toBe("Working · 3/5 · Write tests");
    expect(rows.map((r) => r.line).slice(1, 5)).toEqual(["Waiting for you", "Working", "Done · 2 minutes ago", "Failed · 9 minutes ago"]);
  });

  it("what is over is new until it was looked at here; what was over before the first visit is not", () => {
    const store = memory();
    let s = loadSeen(store, NOW - 30 * 60_000);
    const dot = () => homeRows([chat("a", { ended: { at: at(5), outcome: "done" } }), chat("b", { ended: { at: at(40), outcome: "failed" } })], [], null, s, NOW).map((r) => r.dot);
    expect(dot()).toEqual(["new", "none"]);
    s = markSeen(store, s, "chat:a", NOW);
    expect(dot()).toEqual(["none", "none"]);
    expect(loadSeen(store, NOW + 1)).toEqual(s);
    // A live answer is newer than the list.
    // Interrupted (T-359): in the list though it is not open, and it says so also once it was looked at, until it goes on.
    const cut = chat("c", { live: false, ended: { at: at(5), outcome: "stopped", cut: true } });
    const row = (s2: typeof s, now: States | null = null) => homeRows([cut], [], now, s2, NOW).map((r) => [r.dot, r.line.split(" · ")[0]]);
    expect(row({ since: 0, at: {} })).toEqual([["stopped", "Interrupted"]]);
    expect(row({ since: NOW, at: {} })).toEqual([["stopped", "Interrupted"]]);
    expect(row(s, states({ chats: [{ session_id: "c", state: "running" }] }))[0]![0]).toBe("run");
    // Stopped at a usage limit (T-415.1), also when it is not open on the computer.
    const limited = (w: ChatItem["limit_wait"]) => homeRows([chat("l", { live: false, limit_wait: w })], [], null, s, NOW).map((r) => r.line);
    expect(limited({ cli: "claude", at: NOW + 60_000 })[0]).toMatch(/^Usage limit reached · continues at \d/);
    expect(limited({ cli: "claude", off: "bypass" })[0]).toMatch(/^Usage limit reached · /);
    expect(homeRows([chat("a")], [], states({ chats: [{ session_id: "a", state: "idle", ended: { at: new Date(NOW + 1000).toISOString(), outcome: "stopped" } }] }), s, NOW)[0]!.dot).toBe("stopped");
  });

  it("each card that waits is one thing to do, also a plan and a paused job; one just answered is gone at once", () => {
    const s = states({
      chats: ["a", "b"].map((session_id) => ({ session_id, state: "needs_you" as const })),
      cards: [
        { session_id: "a", event: { type: "question", request_id: "q", questions: [] } },
        { session_id: "a", event: { type: "permission", request_id: "p", name: "Bash" } },
        { session_id: "elsewhere", event: { type: "question", request_id: "x", questions: [] } },
      ],
    });
    const rows = homeRows([chat("a"), chat("b")], [job("j", { paused: true } as never)], s, seen, NOW);
    expect(homeNeeds(rows, s, new Set()).map((n) => [n.kind, n.key])).toEqual([["question", "q"], ["permission", "p"], ["job", "job:j"], ["plan", "chat:b"]]);
    expect(homeNeeds(rows, s, new Set(["q"])).map((n) => n.key)).not.toContain("q");
  });

  it("a paused job asks only when its AI asked something (T-355)", () => {
    const paused = (reason?: PhoneJobSummary["reason"]) => job(reason ?? "none", { state: "needs_you", paused: true, reason });
    const rows = homeRows([], [paused("question"), paused("auth"), paused("quota"), paused("core_stopped"), paused()], null, seen, NOW);
    expect(homeNeeds(rows, null, new Set()).map((n) => [n.row.id, n.row.asks ?? false])).toEqual([["question", true], ["auth", false], ["quota", false], ["core_stopped", false], ["none", false]]);
  });

  it("a job that is over and needs the user waits, like the ! of Studio, until it was looked at here (T-357)", () => {
    const store = memory();
    const jobs = [job("over", { state: "needs_you", reason: "time" }), job("asked", { state: "needs_you", reason: "question", ended_at: at(45) }), job("failed", { state: "failed", ended_at: at(3) }), job("paused", { state: "needs_you", paused: true })];
    const look = (s: typeof seen) => {
      const rows = homeRows([], jobs, null, s, NOW);
      return { rows: rows.map((r) => [r.id, r.dot, r.line.split(" · ")[1]]), needs: homeNeeds(rows, null, new Set()).map((n) => [n.row.id, n.row.asks ?? false]) };
    };
    // The question of a job that is over cannot be answered any more: no `?`.
    expect(look(seen)).toEqual({
      rows: [["asked", "wait", "Needs you"], ["over", "wait", "Needs you"], ["paused", "wait", "Needs you"], ["failed", "failed", "Failed"]],
      needs: [["asked", false], ["over", false], ["paused", false]],
    });
    let s = markSeen(store, seen, "job:over", NOW);
    for (const id of ["asked", "paused"]) s = markSeen(store, s, `job:${id}`, NOW);
    expect(look(s)).toEqual({ rows: [["paused", "wait", "Needs you"], ["failed", "failed", "Failed"], ["asked", "none", "Needs you"], ["over", "none", "Needs you"]], needs: [["paused", false]] });
  });

  it("a message that did not go out waits for the user, also in a chat that is not open any more (T-327.6)", () => {
    const s = states({ chats: [{ session_id: "a", state: "idle", unsent: 2 }] });
    const rows = homeRows([chat("a"), chat("closed", { live: false, unsent: 1 }), chat("old", { live: false })], [], s, seen, NOW);
    expect(rows.map((r) => [r.id, r.dot, r.line])).toEqual([["a", "wait", "2 messages were not sent"], ["closed", "wait", "1 message was not sent"]]);
    expect(homeNeeds(rows, s, new Set()).map((n) => n.kind)).toEqual(["unsent", "unsent"]);
    // Sent from another place since the list was read: the live answer counts.
    expect(homeRows([chat("a", { unsent: 1 })], [], states({ chats: [{ session_id: "a", state: "idle" }] }), seen, NOW)[0]!.dot).toBe("none");
  });

  it("the mark changes with the states, not with their order", () => {
    const a = { session_id: "a", state: "idle" as const };
    const b = { session_id: "b", state: "idle" as const };
    expect(statesMark(states({ chats: [a, b] }))).toBe(statesMark(states({ chats: [b, a] })));
    expect(statesMark(states({ chats: [a] }))).not.toBe(statesMark(states({ chats: [{ ...a, state: "running" }] })));
  });
});

describe("chat lines (T-327.2)", () => {
  it("folds tools that ran one after another, and names the one that runs", () => {
    const tool = (id: string, ok?: boolean) => ({ kind: "tool" as const, id, name: "shell", summary: id, ...(ok === undefined ? {} : { ok }) });
    const lines = [{ kind: "user" as const, text: "u" }, tool("a", true), tool("b", false), { kind: "assistant" as const, text: "t" }, tool("c")];
    expect(blocks(lines).map((b) => (b.kind === "steps" ? b.tools.length : b.kind))).toEqual(["user", 2, "assistant", 1]);
    expect(toolNow({ ...EMPTY_VIEW, running: true, lines })).toBe("shell c");
    expect(toolNow({ ...EMPTY_VIEW, running: true, lines: lines.slice(0, 2) })).toBeNull();
    expect(toolNow({ ...EMPTY_VIEW, lines })).toBeNull();
  });

  it("a permission card says the command, or the file", () => {
    expect(permissionText({ request_id: "p", name: "Bash", input: { command: "npm test" } })).toBe("npm test");
    expect(permissionText({ request_id: "p", name: "Edit", input: { file_path: "C:/x/a.ts" }, edit_path: "a.ts" })).toBe("a.ts");
    expect(permissionText({ request_id: "p", name: "Grep", input: { pattern: "x", path: "../b", glob: "*.md" } }), "nothing left out").toBe("x\n../b\n*.md");
  });
});
