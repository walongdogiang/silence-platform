import { describe, expect, it } from "vitest";
import { applyEvent, chatName, EMPTY_VIEW, fromHistory, nextLabel, runLine, stepText, toolNow, toolSummary, updatedAgo, verifyAgain, withoutSent, type ChatItem, type ChatView, type History } from "./chatState";
import { wholePatch } from "./Changes";
import { stopAllText } from "./Computer";
import { waitingLine } from "./WaitingList";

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

  it("the replies of the last answer go with the next message, whoever sent it (T-390)", () => {
    const replies = { id: "a", items: ["Merge"] };
    const records = [{ type: "user", text: "hi" }, { type: "assistant", text: "Merge it?" }, { type: "turn_end", replies }];
    const v = fromHistory({ records, running: false, questions: [] });
    expect(v.offer).toBe(replies);
    expect(applyEvent(v, { type: "user_prompt", text: "Merge" }).offer).toBeUndefined();
    expect(applyEvent(v, { type: "token", text: "a turn of Studio" }).offer).toBeUndefined();
    expect(applyEvent(v, { type: "waiting", messages: [] }).offer).toBe(replies);
    expect(fromHistory({ records, running: true, questions: [] }).offer).toBeUndefined();
    expect(fromHistory({ records: [...records, { type: "assistant", text: "The tests failed." }], running: false, questions: [] }).offer).toBeUndefined();
    expect(fromHistory({ records: [...records, { type: "user", text: "no" }], running: false, questions: [] }).offer).toBeUndefined();
    expect(fromHistory({ records: [...records, { type: "user", text: "no" }, { type: "turn_end" }], running: false, questions: [] }).offer).toBeUndefined();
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
    expect(v.permissions).toMatchObject([{ request_id: "p", name: "Bash" }]);
    // Opened late: the card comes with the history.
    expect(fromHistory({ records: [], running: true, questions: [], permissions: [{ request_id: "p", name: "Bash" }] }).permissions).toHaveLength(1);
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
    // Interrupted (T-359): until something runs in it.
    const cut = fromHistory({ records: [], running: false, questions: [], cut: true });
    expect([cut.cut, applyEvent(cut, { type: "user_prompt", text: "go on" }).cut, applyEvent(cut, { type: "token", text: "x" }).cut]).toEqual([true, undefined, undefined]);
    // At the usage limit (T-415.1): the same, and the core may take it back.
    const limit = fromHistory({ records: [], running: false, questions: [], limit_wait: { cli: "claude", at: 5 } });
    expect(limit.limit).toEqual({ cli: "claude", at: 5 });
    expect([applyEvent(limit, { type: "limit_wait", wait: null }).limit, applyEvent(limit, { type: "token", text: "x" }).limit]).toEqual([undefined, undefined]);
    const auto = applyEvent(limit, { type: "user_prompt", text: "go on", auto: true });
    expect([auto.limit, auto.lines.at(-1)]).toEqual([undefined, { kind: "user", text: "go on", auto: true }]);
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
    expect(runLine(busy)).toBe("The AI is overloaded. Trying again (attempt 4)");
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

describe("messages sent while a turn runs (T-327.6)", () => {
  const h = (records: Array<Record<string, unknown>>, more = {}) => ({ records, running: true, questions: [], ...more }) as never;

  it("stand in the view as the core says, live and from the history", () => {
    const two = [{ id: "a", text: "two" }, { id: "b", text: "", images: 2, held: { why: "stopped" as const } }];
    const v = applyEvent(EMPTY_VIEW, { type: "waiting", messages: two });
    expect(v.waiting).toEqual(two);
    expect(v.running).toBe(false);
    expect(fromHistory(h([], { waiting: [two[0]] }), v).waiting).toEqual([two[0]]);
    expect(fromHistory(h([]), v).waiting).toEqual([]);
  });

  const one = { type: "user", text: "one", turn: 1, request: "r1" };
  const two = { type: "user", text: "two", turn: 2, images: 1, request: "r2" };
  const over = { type: "turn_end", turn: 1 };
  const went = applyEvent(EMPTY_VIEW, { type: "user_prompt", text: "two", images: 1, request: "r2" });
  const texts = (v: ChatView) => v.lines.map((l) => (l.kind === "tool" ? l.summary : l.kind === "edits" ? "" : l.text));

  it("the bubble of one that just went out stays when the history does not have it yet, and is not there twice when it does", () => {
    const before = fromHistory(h([one, over]), went);
    expect(before.lines).toEqual([{ kind: "user", text: "one" }, { kind: "user", text: "two", images: 1 }]);
    expect(fromHistory(h([one, over, two]), before).lines).toEqual(before.lines);
    // Its turn is over and it is not there: it did not run.
    expect(fromHistory(h([], { running: false }), went).lines).toEqual([]);
  });

  it("a history that comes late takes nothing away from the turn that runs", () => {
    const works = applyEvent(applyEvent(went, { type: "token", text: "Let me see" }), { type: "tool_start", call_id: "c", name: "shell", input: { command: "npm test" } });
    const said = { type: "assistant", text: "Let me see", turn: 2 };
    for (const records of [[one, over], [one, over, two], [one, over, two, said]]) {
      const v = fromHistory(h(records), works);
      expect(texts(v)).toEqual(["one", "two", "Let me see", "npm test"]);
      expect(toolNow(v)).toBe("shell npm test");
    }
    // A long turn: its message is older than the part of the history that came.
    expect(texts(fromHistory(h([{ type: "tool", name: "read", summary: "a", turn: 2 }]), works))).toEqual(["two", "Let me see", "npm test"]);
    expect(texts(fromHistory(h([one, over, two, said], { running: false }), works))).toEqual(["one", "two", "Let me see"]);
  });

  it("after a lost connection the history knows more", () => {
    const cut: ChatView = { ...went, asked: { ...went.asked!, gap: true } };
    const tool = { type: "tool", name: "read", summary: "a", turn: 2 };
    expect(texts(fromHistory(h([one, over, two, tool]), cut))).toEqual(["one", "two", "a"]);
    expect(texts(fromHistory(h([one, over]), cut))).toEqual(["one", "two"]);
    expect(texts(fromHistory(h([tool]), cut))).toEqual(["a"]);
  });

  it("each says what it waits for, or why it does not go out", () => {
    expect(waitingLine({ id: "a", text: "x" }, true)).toBe("Goes out when this turn is over");
    expect(waitingLine({ id: "a", text: "x" }, false)).toBe("Goes out when a slot is free");
    expect(waitingLine({ id: "a", text: "x", held: { why: "stopped" } }, true)).toBe("Not sent: you pressed Stop");
    expect(waitingLine({ id: "a", text: "x", held: { why: "failed", code: "no_images" } }, false)).toMatch(/^Not sent\. The AI of this chat takes no pictures/);
  });

  it("stop everything names what still runs and what was kept", () => {
    const name = (id: string) => `«${id}»`;
    expect(stopAllText({ chats: { stopped: 2, failed: [] }, job: "stopped", held: 1 }, name)).toBe("Everything is stopped. 1 message was kept in its chat.");
    expect(stopAllText({ chats: { stopped: 0, failed: [] }, job: "none", held: 0 }, name)).toBe("Nothing was running.");
    expect(stopAllText({ chats: { stopped: 1, failed: ["a"] }, job: "failed", held: 2 }, name)).toBe("Not stopped yet: «a», the background job. Look at the computer, or try again. 2 messages were kept in their chats.");
  });
});

describe("what a turn changed and the steps of one (T-327.7)", () => {
  const h = { running: false, questions: [] };
  const files = [{ path: "a.ts", change: "modified" as const, added: 1, removed: 2, why: "tests" as const }];

  it("stands after the answer of its turn; a turn without any has no line", () => {
    const v = fromHistory({ ...h, records: [{ type: "user", turn: 1, text: "go" }, { type: "assistant", turn: 1, text: "done" }, { type: "turn_files", turn: 1, total: 1, added: 1, removed: 2, look: { tests: 1 }, files }, { type: "turn_end", turn: 1 }, { type: "turn_files", turn: 2, total: 0, files: [] }] });
    expect(v.lines.slice(2)).toEqual([{ kind: "edits", turn: 1, total: 1, added: 1, removed: 2, look: { tests: 1 }, files }]);
  });

  it("the steps come with the history or live, each list in place of the last, and go with the turn", () => {
    const steps = { steps: ["a", "b", "c"], current: 1 };
    expect(fromHistory({ ...h, records: [], running: true, steps }).steps).toEqual(steps);
    expect(fromHistory({ ...h, records: [], steps }, { ...EMPTY_VIEW, steps }).steps).toBeUndefined();
    let v = applyEvent(EMPTY_VIEW, { type: "steps", ...steps });
    expect([v.running, v.steps]).toEqual([true, steps]);
    v = applyEvent(v, { type: "steps", steps: ["x"], current: 1 });
    expect(v.steps).toEqual({ steps: ["x"], current: 1 });
    expect(applyEvent(v, { type: "done" }).steps).toBeUndefined();
    expect(applyEvent(v, { type: "user_prompt", text: "next" }).steps).toBeUndefined();
    expect([stepText({ current: 1, total: 3, text: "b" }), stepText({ current: 3, total: 3, text: "" })]).toEqual(["2/3 · b", "3/3"]);
  });
});

describe("a change is shown whole or not at all (T-327.7)", () => {
  const patch = "diff --git a/file b/file\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n";
  it("when its lines are those the core counted", () => {
    expect(wholePatch(patch, { added: 1, removed: 1 })?.hunks[0]!.rows).toHaveLength(3);
    expect(wholePatch(patch, {}), "a turn of before has no counts").not.toBeNull();
    for (const [text, added] of [[patch, 2], [patch.replace("+c\n", ""), 1], ["+c\n", 1]] as const) expect(wholePatch(text, { added, removed: 1 })).toBeNull();
  });
});

describe("the cache of the chat (T-387)", () => {
  const cache = { at: 1, ttl_ms: 5, read: 1, total: 2, model: "opus" };
  it("comes with the history and is about the AI of the next turn", () => {
    const v = fromHistory({ records: [], running: false, questions: [], next: { cli: "claude", model: "opus" }, cache });
    expect(v.cache).toEqual(cache);
    expect(applyEvent(v, { type: "next_turn", cli: "claude", model: "sonnet" }).cache).toEqual(cache);
    expect(applyEvent(v, { type: "next_turn", cli: "codex" }).cache).toBeUndefined();
  });
});

describe("verifyAgain (T-417)", () => {
  const error = { type: "error", message: "x", error: { code: "verify_required", retryable: false, detail: "" } };
  const failed = (prompt: object, before: ChatView = EMPTY_VIEW) => applyEvent(applyEvent(before, { type: "user_prompt", request: "r", ...prompt }), error);
  it("gives back the message this phone sent, not one it does not have whole", () => {
    expect(verifyAgain(failed({ text: "hi" }))).toBe("hi");
    expect(verifyAgain(failed({ text: "hi", images: 1 }))).toBeUndefined();
    expect(verifyAgain(failed({ text: "key [REDACTED]" }))).toBeUndefined();
    expect(verifyAgain({ ...failed({ text: "hi" }), lines: [...failed({ text: "hi" }).lines, { kind: "assistant", text: "done" }] })).toBeUndefined();
    expect(verifyAgain(applyEvent(failed({ text: "hi" }), { ...error, error: { ...error.error, code: "overloaded" } }))).toBeUndefined();
    expect(verifyAgain(EMPTY_VIEW)).toBeUndefined();
  });
  it("one that waits in the list with a Send of its own is not offered twice", () => {
    const held = { id: "r", text: "hi", held: { why: "failed" as const, code: "verify_required" } };
    expect(verifyAgain({ ...failed({ text: "hi" }), waiting: [held] })).toBeUndefined();
    expect(verifyAgain({ ...failed({ text: "hi" }), waiting: [{ ...held, text: "other" }] })).toBe("hi");
  });
  it("one refused before its turn began is not in the history: never the older one that was answered", () => {
    const records = [{ type: "user", turn: 1, text: "delete the old files" }, { type: "assistant", turn: 1, text: "Done." }, { type: "turn_end", turn: 1 }];
    const h = { records, running: false, questions: [], next: null } as unknown as History;
    const before = fromHistory(h);
    const mine = fromHistory(h, applyEvent(failed({ text: "run the tests" }, before), { type: "done" }));
    expect(mine.lines.at(-1)).toMatchObject({ kind: "error" });
    expect(verifyAgain(mine)).toBe("run the tests");
    // Sent from Studio while the phone watched: it does not know the message.
    expect(verifyAgain(fromHistory(h, applyEvent(applyEvent(before, error), { type: "done" })))).toBeUndefined();
  });
  it("sent again it leaves the box, a draft stays", () => {
    expect(withoutSent("hi", "hi")).toBe("");
    expect(withoutSent("hi\nmy draft", "hi")).toBe("my draft");
    expect(withoutSent("high", "hi")).toBe("high");
  });
});
