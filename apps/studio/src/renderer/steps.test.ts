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

  it("the last times of a turn that failed do not go below its error, so the chat still counts as failed (T-396)", () => {
    const error: ChatLine = { kind: "error", message: "limit" };
    const lines = putSteps([user, { kind: "steps", ...list(1) }, error], { ...list(1), work: [{ ms: 5 }, null] });
    expect(lines).toEqual([user, { kind: "steps", ...list(1), work: [{ ms: 5 }, null] }, error]);
    const chat = { id: "a", sessionId: "s", workspace: "w", title: "", preview: "", updatedAt: 0, unread: true, lines };
    const dots = chatDots({ threads: [chat], workspace: "w", activeId: "", runs: {}, perms: {}, questions: {}, plans: {}, now: 0 }, {});
    expect(dots.a?.state).toBe("failed");
  });

  it("a new list after an error the AI got over goes last (T-396)", () => {
    const error: ChatLine = { kind: "error", message: "lost" };
    expect(putSteps([user, { kind: "steps", ...list(0) }, error], list(1))).toEqual([user, error, { kind: "steps", ...list(1) }]);
  });
});
