import { describe, expect, it } from "vitest";
import { replyAiNames } from "./aiLabel";

describe("replyAiNames", () => {
  it("shows no name while the chat used one AI", () => {
    expect(replyAiNames([undefined, "claude", undefined])).toEqual([null, null, null]);
    expect(replyAiNames(["codex", "codex"])).toEqual([null, null]);
    expect(replyAiNames([])).toEqual([]);
  });
  it("names every recorded reply once two AIs took turns", () => {
    expect(replyAiNames(["claude", "codex", "agy"])).toEqual(["Claude", "Codex", "Antigravity"]);
  });
  it("leaves a turn with no recorded AI unnamed but counts it as Claude", () => {
    expect(replyAiNames([undefined, "codex"])).toEqual([null, "Codex"]);
  });
});
