import { describe, expect, it } from "vitest";
import { applyEvent, EMPTY_VIEW, fromHistory, toolSummary, type ChatView } from "./chatState";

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
  });

  it("a permission card the core ended on its own is closed", () => {
    let v = applyEvent({ ...EMPTY_VIEW, running: true }, { type: "permission", request_id: "p", name: "Bash", input: {}, reason: "" });
    v = applyEvent(v, { type: "permission_expired", request_id: "p" });
    expect(v.permission).toBeNull();
  });

  it("shows a permission wait until the AI moves on, and the queue state", () => {
    let v = applyEvent({ ...EMPTY_VIEW, running: true }, { type: "permission", request_id: "p", name: "Bash", input: {}, reason: "" });
    expect(v.permission).toBe("Bash");
    v = applyEvent(v, { type: "tool_end", call_id: "x", name: "Bash", ok: true, output: "" });
    expect(v.permission).toBeNull();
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
