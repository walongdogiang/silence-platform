import { describe, expect, it } from "vitest";
import { applyEvent, chatName, EMPTY_VIEW, fromHistory, nextLabel, runLine, toolSummary, updatedAgo, type ChatItem, type ChatView, sameMessage } from "./chatState";

const Q = [{ question: "Which?", header: "", options: [{ label: "A", description: "" }], multiSelect: false }];

describe("phone chat view (T-015.2)", () => {
  it("draws the history: user, AI and tool lines, the running flag and waiting questions", () => {
    const v = fromHistory({
      records: [
        { type: "user", text: "hi" },
        { type: "assistant", text: "**hello**" },
        { type: "tool", name: "Bash", summary: "ls", ok: false },
        { type: "turn_end" },
      ],
      running: true,
      questions: [{ request_id: "r1", questions: Q }],
    });
    expect(v.lines).toEqual([
      { kind: "user", text: "hi" },
      { kind: "assistant", text: "**hello**" },
      { kind: "tool", name: "Bash", summary: "ls", ok: false },
    ]);
    expect(v.running).toBe(true);
    expect(v.questions).toHaveLength(1);
  });

  it("names each tool of the history once, like the running turn does (T-308)", () => {
    const line = (name: string, summary?: string) => {
      const l = fromHistory({ records: [{ type: "tool", name, ...(summary === undefined ? {} : { summary }) }], running: false, questions: [] }).lines[0]!;
      return l.kind === "tool" ? `${l.name}|${l.summary}` : "";
    };
    // The core's `toolSummary` puts the name first, or writes only the name.
    expect(line("shell", "shell echo slow")).toBe("shell|echo slow");
    expect(line("todo", "todo")).toBe("todo|");
    expect(line("shell", "shell shell.exe -c ls")).toBe("shell|shell.exe -c ls");
    // Not the name: a longer word that starts like it, another text, none.
    expect(line("read", "readme.md")).toBe("read|readme.md");
    expect(line("shell", "echo slow")).toBe("shell|echo slow");
    expect(line("shell")).toBe("shell|");
  });

  it("streams the running turn and settles it on done", () => {
    let v: ChatView = fromHistory({ records: [], running: false, questions: [] });
    v = applyEvent(v, { type: "user_prompt", text: "from the phone" });
    expect(v.running).toBe(true);
    v = applyEvent(v, { type: "token", text: "Hel" });
    v = applyEvent(v, { type: "token", text: "lo" });
    v = applyEvent(v, { type: "tool_start", call_id: "c1", name: "Read", input: { file_path: "src/a.ts" } });
    v = applyEvent(v, { type: "tool_end", call_id: "c1", name: "Read", ok: true, output: "" });
    expect(v.lines).toEqual([
      { kind: "user", text: "from the phone" },
      { kind: "assistant", text: "Hello", streaming: true },
      { kind: "tool", id: "c1", name: "Read", summary: "src/a.ts", ok: true },
    ]);
    v = applyEvent(v, { type: "done", stop: "completed" });
    expect(v.running).toBe(false);
    expect(v.lines[1]).toEqual({ kind: "assistant", text: "Hello" });
  });

  it("opens and closes question cards, and a resolved one never comes back twice", () => {
    let v = applyEvent(EMPTY_VIEW, { type: "question", request_id: "r1", questions: Q });
    v = applyEvent(v, { type: "question", request_id: "r1", questions: Q });
    expect(v.questions).toHaveLength(1);
    v = applyEvent(v, { type: "question_resolved", request_id: "r1" });
    expect(v.questions).toEqual([]);
    // With a secret hidden in it, it is answered on the computer.
    expect(applyEvent(v, { type: "question", request_id: "r2", questions: Q, locked: true }).questions[0]!.locked).toBe(true);
  });

  it("a permission card the core ended on its own is closed", () => {
    let v = applyEvent({ ...EMPTY_VIEW, running: true }, { type: "permission", request_id: "p", name: "Bash", input: {}, reason: "" });
    v = applyEvent(v, { type: "permission_expired", request_id: "p" });
    expect(v.permissions).toEqual([]);
  });

  it("shows a permission wait until that card closes, whatever else runs beside it, and the queue state", () => {
    let v = applyEvent({ ...EMPTY_VIEW, running: true }, { type: "permission", request_id: "p", name: "Bash", input: {}, reason: "" });
    v = applyEvent(v, { type: "tool_end", call_id: "x", name: "Read", ok: true, output: "" });
    v = applyEvent(v, { type: "permission_expired", request_id: "other" });
    expect(v.permissions).toEqual([{ request_id: "p", name: "Bash" }]);
    // Opened late: the card comes with the history.
    expect(fromHistory({ records: [], running: true, questions: [], permissions: [{ request_id: "p", name: "Bash" }] }).permissions).toEqual(v.permissions);
    v = applyEvent(v, { type: "permission_expired", request_id: "p" });
    expect(v.permissions).toEqual([]);
    v = applyEvent(v, { type: "trace", event: "queued", detail: {} });
    expect(v.queued).toBe(true);
    // A history fetched while the turn still runs keeps what only live events know.
    expect(fromHistory({ records: [], running: true, questions: [] }, v).queued).toBe(true);
    expect(fromHistory({ records: [], running: false, questions: [] }, v).queued).toBe(false);
  });

  it("summarizes a tool call by its command or path, short", () => {
    expect(toolSummary({ command: "npm   test\n --watch" })).toBe("npm test --watch");
    expect(toolSummary({ path: "a".repeat(300) })).toHaveLength(120);
    expect(toolSummary(null)).toBe("");
  });
});

describe("next turn, names and times (T-191)", () => {
  const next = { cli: "claude", model: "opus", effort: "high" };

  it("a turn sent from Studio runs from its first event, whatever that is", () => {
    const idle = fromHistory({ records: [], running: false, questions: [], next });
    for (const ev of [{ type: "token", text: "a" }, { type: "thinking", text: "a" }, { type: "tool_start", name: "Read" }, { type: "permission", name: "Bash" }, { type: "question", request_id: "r", questions: Q }, { type: "trace", event: "queued" }, { type: "trace", event: "dequeued" }])
      expect(applyEvent(idle, ev).running, ev.type).toBe(true);
    for (const ev of [{ type: "trace", event: "compact" }, { type: "tool_end", call_id: "x" }, { type: "next_turn", cli: "codex" }]) expect(applyEvent(idle, ev).running, ev.type).toBe(false);
  });

  it("keeps the choice of Studio: from the history, then from its event", () => {
    let v = fromHistory({ records: [], running: false, questions: [], next });
    expect(v.next).toEqual(next);
    v = applyEvent(v, { type: "next_turn", cli: "codex" });
    expect(v.next).toEqual({ cli: "codex" });
    expect(applyEvent(v, { type: "done", stop: "completed" }).next).toEqual({ cli: "codex" });
  });

  it("names AI, model and effort", () => {
    expect(nextLabel(next)).toBe("Claude · Opus · High");
    expect(nextLabel({ cli: "codex", model: "gpt-5.5", effort: "xhigh" })).toBe("Codex · gpt-5.5 · Extra");
    expect(nextLabel({ cli: "agy" })).toBe("Antigravity · default model");
    expect(nextLabel({ cli: "claude", model: "claude-opus-5-6" })).toBe("Claude · claude-opus-5-6");
  });

  it("a chat goes by its title, else its first message, and says when it was used", () => {
    const c: ChatItem = { session_id: "a", title: "", workspace: "D:/x", live: false, archived: false, updated_at: "2026-12-24T08:00:00.000Z" };
    expect(chatName(c)).toBeNull();
    expect(chatName({ ...c, first_message: "Fix it" })).toBe("Fix it");
    expect(chatName({ ...c, title: "Login", first_message: "Fix it" })).toBe("Login");
    const at = Date.parse(c.updated_at);
    expect(updatedAgo(c, at + 5_000)).toBe("just now");
    expect(updatedAgo(c, at + 3 * 3_600_000)).toBe("3 hours ago");
  });
});

describe("the error of the last turn (T-307)", () => {
  const history = (turn: number, count = 1) => ({ records: Array.from({ length: count }, (_, i) => ({ type: "user", text: `m${turn - count + 1 + i}`, turn: turn - count + 1 + i })), running: false, questions: [] });
  const errors = (v: ChatView) => v.lines.flatMap((l) => (l.kind === "error" ? [l.text] : []));
  const fail = (v: ChatView, message: string) => applyEvent(applyEvent(v, { type: "error", message }), { type: "done", stop: "error" });

  it("stays when the phone draws the chat from its history again, until the next turn", () => {
    let v = fail(applyEvent(fromHistory(history(1)), { type: "user_prompt", text: "m2" }), "API Error: 400");
    // The history is cut to its last records: the first message is out of it now.
    for (let i = 0; i < 2; i++) v = fromHistory(history(2), v);
    expect(v.lines).toEqual([{ kind: "user", text: "m2" }, { kind: "error", text: "API Error: 400" }]);
    expect(errors(fromHistory(history(3, 2), v)), "a turn went by unseen").toEqual([]);
    expect(errors(fromHistory(history(2), applyEvent(v, { type: "token", text: "a" }))), "a new turn runs").toEqual([]);
  });

  it("is the one of a turn sent from Studio, which the phone is not told of", () => {
    let v = fromHistory(history(1), fail(fromHistory(history(1)), "first"));
    v = fromHistory(history(2, 2), fail(v, "second"));
    expect(errors(v)).toEqual(["second"]);
  });
});

describe("Claude tries again (T-312)", () => {
  const retrying = (why: string, attempt: number) => ({ type: "retrying", retry: { why, attempt } });
  const running = applyEvent(EMPTY_VIEW, { type: "user_prompt", text: "hi" });
  const down = applyEvent(running, retrying("network", 3));

  it("says why and which attempt, then works again", () => {
    expect(runLine(running)).toBe("Working…");
    expect(runLine(down)).toBe("No connection. Trying again (attempt 3)");
    const busy = applyEvent(down, retrying("overloaded", 4));
    expect(runLine(busy)).toBe("Claude is overloaded. Trying again (attempt 4)");
    expect(runLine(applyEvent(busy, { type: "retrying", retry: null }))).toBe("Working…");
  });

  it("is gone when the turn ends, is stopped or fails, and in the next turn", () => {
    const failed = applyEvent(down, { type: "error", message: "API Error" });
    for (const [v, stop] of [[down, "end_turn"], [down, "abort"], [failed, "error"]] as const) {
      const over = applyEvent(v, { type: "done", stop });
      expect(over.running, stop).toBe(false);
      expect(runLine(applyEvent(over, { type: "user_prompt", text: "again" })), stop).toBe("Working…");
    }
  });

  it("shows a turn from Studio that starts with it; its end starts none", () => {
    const v = applyEvent(EMPTY_VIEW, retrying("network", 1));
    expect(v.running).toBe(true);
    expect(runLine(v)).toBe("No connection. Trying again (attempt 1)");
    expect(applyEvent(EMPTY_VIEW, { type: "retrying", retry: null }).running).toBe(false);
  });

  it("is not kept over a new history: the phone may have missed its end", () => {
    const again = fromHistory({ records: [], running: true, questions: [] }, down);
    expect(runLine(again)).toBe("Working…");
    expect(runLine(applyEvent(again, retrying("network", 4)))).toBe("No connection. Trying again (attempt 4)");
  });

  it("gives way to a wait for a slot or for the user", () => {
    expect(runLine(applyEvent(down, { type: "trace", event: "queued" }))).toBe("Waiting for a free slot…");
    const asked = applyEvent(down, { type: "question", request_id: "r", questions: Q });
    expect(runLine(asked)).toBe("Working…");
    expect(runLine(applyEvent(asked, { type: "question_resolved", request_id: "r" }))).toBe("No connection. Trying again (attempt 3)");
    expect(runLine(applyEvent(down, { type: "permission", name: "Bash" }))).toBe("Working…");
  });
});

describe("sameMessage", () => {
  it("knows a sent message in the history, masked or not (T-280.7)", () => {
    expect(sameMessage("hi", "hi")).toBe(true);
    expect(sameMessage("hi", "hi there")).toBe(false);
    expect(sameMessage("hi", undefined)).toBe(false);
    expect(sameMessage("use password=abc now", "use [REDACTED] now")).toBe(true);
    expect(sameMessage("something else", "use [REDACTED] now")).toBe(false);
  });
});
