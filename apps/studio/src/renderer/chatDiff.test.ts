import { describe, expect, it } from "vitest";
import { diffFor } from "./chatDiff";

// T-142: deleting the open chat showed its diff card at the bottom of the chat that replaced it.
describe("diffFor", () => {
  const d = { path: "c.py", before: "", after: "print(1)\n", applied: true };

  it("shows the diff in the chat that made it", () => {
    expect(diffFor({ sessionId: "a", diff: d }, "a")).toBe(d);
  });

  it("hides the diff of another chat (e.g. a chat just deleted)", () => {
    expect(diffFor({ sessionId: "a", diff: d }, "b")).toBeNull();
  });

  it("no diff yet → nothing", () => {
    expect(diffFor(null, "a")).toBeNull();
  });
});
