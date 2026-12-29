import { describe, expect, it } from "vitest";
import { chatDots } from "./attention";
import type { ChatLine } from "./models";
import { putSteps } from "./steps";

const list = (current: number) => ({ steps: ["Read", "Write"], current });
const user: ChatLine = { kind: "user", text: "go" };

describe("putSteps (T-348)", () => {
  it("keeps one list per turn, after what was said before it", () => {
    let lines = putSteps([user, { kind: "token", text: "Cart read." }], list(0));
    lines = putSteps([...lines, { kind: "token", text: "Now the tests." }], list(1));
    expect(lines).toEqual([user, { kind: "token", text: "Cart read." }, { kind: "token", text: "Now the tests." }, { kind: "steps", ...list(1) }]);
  });

  it("leaves the list of an earlier turn alone", () => {
    const before: ChatLine[] = [user, { kind: "steps", ...list(1) }, { kind: "worked", ms: 1, at: 1 }, user];
    expect(putSteps(before, list(0))).toEqual([...before, { kind: "steps", ...list(0) }]);
  });

  it("ends the thinking or planning that led to it, and no real step", () => {
    const read: ChatLine = { kind: "narrate", verb: "Reading", detail: "a.ts" };
    expect(putSteps([user, read, { kind: "narrate", verb: "Thinking" }], list(0))).toEqual([user, read, { kind: "steps", ...list(0) }]);
    expect(putSteps([user, read], list(0))).toEqual([user, read, { kind: "steps", ...list(0) }]);
  });

  it("new times only (`clock`) stay where the list is: no cut in the text, and a turn that failed still counts as failed (T-396)", () => {
    const timed = { ...list(1), work: [{ ms: 5 }, null] };
    const word: ChatLine = { kind: "token", text: "half a wo" };
    expect(putSteps([user, { kind: "steps", ...list(1) }, word], { ...timed, clock: true })).toEqual([user, { kind: "steps", ...timed }, word]);
    // A Studio that has not seen the list yet.
    expect(putSteps([user, word], { ...timed, clock: true })).toEqual([user, { kind: "steps", ...timed }, word]);

    const lines = putSteps([user, { kind: "steps", ...list(1) }, { kind: "error", message: "limit" }], { ...timed, clock: true });
    const chat = { id: "a", sessionId: "s", workspace: "w", title: "", preview: "", updatedAt: 0, unread: true, lines };
    const dots = chatDots({ threads: [chat], workspace: "w", activeId: "", runs: {}, perms: {}, questions: {}, plans: {}, now: 0 }, {});
    expect(dots.a?.state).toBe("failed");
  });
});
