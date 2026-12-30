// The reviewers of a chat (T-133): stored list cleaned, add / change / remove rows.
import { describe, expect, it } from "vitest";
import { addReviewer, isStaleModel, markPartial, MAX_REVIEWERS, normalizeReviewers, removeReviewer, setReviewer, threadReviewers } from "./reviewers";

describe("isStaleModel (T-187)", () => {
  it("flags a saved model the loaded list no longer has; says nothing while loading or empty", () => {
    const offered = [{ id: "gpt-6.1" }, { id: "gpt-6.2" }];
    expect(isStaleModel(offered, "gpt-5.5")).toBe(true);
    expect(isStaleModel(offered, "gpt-6.1")).toBe(false);
    expect(isStaleModel(undefined, "gpt-5.5")).toBe(false);
    expect(isStaleModel([], "gpt-5.5")).toBe(false);
    expect(isStaleModel(markPartial([{ id: "claude-opus@cli" }]), "sonnet[1m]")).toBe(false);
  });
});

const CODEX = { cli: "codex" as const, model: "gpt-5.5" };
const AGY = { cli: "agy" as const, model: "gemini-3" };
const CLAUDE = { cli: "claude" as const, model: "claude-opus@cli" };

describe("reviewers of a chat", () => {
  it("a stored list keeps AIs, also ones Studio does not know, with a concrete model, once, at most 3", () => {
    expect(
      normalizeReviewers([
        { ...CODEX, effort: "high" },
        { cli: "../gemini", model: "x" },
        { cli: "agy", model: "auto" },
        { cli: "agy", model: "" },
        { ...CODEX },
        { ...AGY, effort: "turbo" },
        CLAUDE,
        { cli: "claude", model: "sonnet" },
      ]),
    ).toEqual([{ ...CODEX, effort: "high" }, AGY, CLAUDE]);
    expect(normalizeReviewers([{ cli: "acp-nova", model: "n1" }])).toEqual([{ cli: "acp-nova", model: "n1" }]);
    expect(normalizeReviewers("x")).toEqual([]);
  });

  it("a chat saved before T-133 has no reviewers", () => {
    expect(threadReviewers({})).toEqual([]);
    expect(threadReviewers(undefined)).toEqual([]);
    expect(threadReviewers({ reviewers: [CODEX] })).toEqual([CODEX]);
  });

  it("add, change and remove rows; a full list or a duplicate is not added", () => {
    let l = addReviewer([], CODEX);
    l = addReviewer(l, AGY);
    expect(addReviewer(l, CODEX)).toEqual([CODEX, AGY]);
    l = addReviewer(l, CLAUDE);
    expect(l).toHaveLength(MAX_REVIEWERS);
    expect(addReviewer(l, { cli: "claude", model: "sonnet" })).toHaveLength(MAX_REVIEWERS);
    expect(setReviewer(l, 1, { ...AGY, model: "gemini-flash", effort: "low" })[1]).toEqual({ ...AGY, model: "gemini-flash", effort: "low" });
    expect(removeReviewer(l, 0)).toEqual([AGY, CLAUDE]);
  });
});
