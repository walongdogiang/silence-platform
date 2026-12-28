import { describe, expect, it } from "vitest";
import { syncLines } from "./coreSync";
import type { ChatLine } from "./models";
import { linesOfRecords } from "./openedChat";
import { isReplyOver, offerOf, withoutClick, withoutOffer } from "./replies";

const replies = { id: "a", items: ["Merge", "Not yet"] };
const user = (text = "x"): ChatLine => ({ kind: "user", text });
const worked = (more = {}): ChatLine => ({ kind: "worked", ms: 1, at: 1, ...more });
const answer: ChatLine = { kind: "token", text: "Merge it?" };

describe("replies under the last answer (T-390)", () => {
  it("are those of the last turn, and of no other", () => {
    const turn = [user(), worked({ replies }), answer];
    expect(offerOf(turn)).toBe(replies);
    expect(offerOf([...turn, user()])).toBeUndefined();
    expect(offerOf([...turn, user(), worked(), answer])).toBeUndefined();
    expect(offerOf([...turn, { kind: "error", message: "no" }])).toBeUndefined();
    expect(offerOf([...turn, { kind: "summary", text: "s", turns: 1, at: 1 }])).toBeUndefined();
    expect(offerOf([])).toBeUndefined();
  });

  it("come back with a chat that is read from the core", () => {
    const records = [{ type: "user", text: "x", ts: "2026-12-28T10:00:00Z" }, { type: "assistant", text: "Merge it?" }, { type: "turn_end", stop: "completed", ts: "2026-12-28T10:00:05Z", replies }];
    expect(offerOf(linesOfRecords(records))).toEqual(replies);
    // The page was closed before it saved the end of the turn.
    expect(offerOf(syncLines([{ kind: "user", text: "x", at: Date.parse("2026-12-28T10:00:00Z") }], records, Date.parse("2026-12-28T11:00:00Z")))).toEqual(replies);
  });

  it("go when the AI says more by itself after its turn", () => {
    const turn = [user(), worked({ replies }), answer];
    expect(withoutOffer(turn)).toEqual([user(), worked(), answer]);
    const next = [...turn, user()];
    expect(withoutOffer(next)).toBe(next);
    const records = [{ type: "user", text: "x" }, { type: "assistant", text: "Merge it?" }, { type: "turn_end", stop: "completed", replies }, { type: "assistant", text: "The tests failed." }];
    expect(offerOf(linesOfRecords(records))).toBeUndefined();
  });

  it("a refused click leaves the chat as it was, without the buttons", () => {
    const before = [user(), worked({ replies }), answer];
    const said = user("Merge");
    const phone = user("from the phone");
    const out = withoutClick([...before, said, { kind: "narrate", verb: "Planning", detail: "next moves" }, phone], said, "a");
    expect(out).toEqual([user(), worked(), answer, phone]);
    expect(withoutClick([...before, said], said, "b")).toEqual(before);
  });

  it("the refusal is known by its code, wherever Electron puts it", () => {
    expect(isReplyOver("Error invoking remote method 'silence:rpc': Error: reply_over: a turn is already running")).toBe(true);
    expect(isReplyOver("a turn is already running")).toBe(false);
  });
});
