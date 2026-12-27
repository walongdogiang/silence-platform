import { describe, expect, it } from "vitest";
import { setAis } from "./ais";
import { DEFAULT_CHAT_PICK, forkPick, needsModelList, normalizePick, promptPick, threadPick, usualPick, withCli, type ChatPick } from "./chatPick";

const def = DEFAULT_CHAT_PICK;

describe("chat pick (T-132)", () => {
  it("the first default is Claude · Opus · Medium", () => {
    expect(def).toEqual({ cli: "claude", model: "claude-opus@cli", effort: "medium" });
  });

  it("each chat keeps its own pick; no chat open → the Settings default", () => {
    const a = threadPick({ cli: "codex", model: "gpt-a", effort: "high" }, def);
    const b = threadPick({ cli: "claude", model: "claude-sonnet@cli", effort: "low" }, def);
    expect(a).toEqual({ cli: "codex", model: "gpt-a", effort: "high" });
    expect(b).toEqual({ cli: "claude", model: "claude-sonnet@cli", effort: "low" });
    expect(threadPick(undefined, def)).toEqual(def);
  });

  it("a chat saved before T-132: Claude chats take the default, others their AI's own default", () => {
    expect(threadPick({}, def)).toEqual(def);
    expect(threadPick({ cli: "agy" }, def)).toEqual({ cli: "agy", model: "auto", effort: "auto" });
    const codexDefault: ChatPick = { cli: "codex", model: "gpt-a", effort: "low" };
    expect(threadPick({ cli: "codex" }, codexDefault)).toEqual(codexDefault);
  });

  it("switching the AI starts it on its default; the same AI keeps the pick", () => {
    const pick: ChatPick = { cli: "claude", model: "claude-haiku@cli", effort: "high" };
    expect(withCli(pick, "claude", def)).toBe(pick);
    expect(withCli(pick, "codex", def)).toEqual({ cli: "codex", model: "auto", effort: "auto" });
    // Back to Claude: the Settings default, not the pick it had before (user choice 1, 2026-12-06).
    expect(withCli({ cli: "codex", model: "gpt-a", effort: "low" }, "claude", def)).toEqual(def);
  });

  it("prompt fields: auto model is empty (the CLI's default)", () => {
    expect(promptPick({ cli: "codex", model: "auto", effort: "auto" })).toEqual({ model: "", effort: "auto" });
    expect(promptPick({ cli: "codex", model: "gpt-a", effort: "low" })).toEqual({ model: "gpt-a", effort: "low" });
  });

  it("bad stored values fall back", () => {
    expect(normalizePick(null)).toEqual(def);
    expect(normalizePick({ cli: "../x", model: 3, effort: "huge" })).toEqual({ cli: "claude", model: "auto", effort: "auto" });
    expect(normalizePick({ cli: "agy", model: "gemini-4-hydrogen", effort: "xhigh" })).toEqual({ cli: "agy", model: "gemini-4-hydrogen", effort: "xhigh" });
  });
});

describe("usualPick (T-367.3)", () => {
  it("the pick of Settings while its AI is there or nobody knows yet; else the AI the core offers, on its own model", () => {
    const nova: ChatPick = { cli: "acp-nova", model: "n1", effort: "high" };
    const ai = (id: string) => ({ id, name: id, installed: true, features: {} });
    expect(normalizePick(nova)).toEqual(nova);
    expect(usualPick(nova)).toBe(nova);
    setAis({ ais: [ai("codex"), ai("acp-nova")], default: "codex" });
    expect(usualPick(nova)).toBe(nova);
    expect(usualPick(def)).toEqual({ cli: "codex", model: "auto", effort: "auto" });
    // A chat keeps the AI it is with, also one that is gone: the user picks the next one.
    expect(threadPick({ cli: "claude", model: "opus" }, usualPick(def)).cli).toBe("claude");
  });
});

describe("needsModelList (T-140)", () => {
  it("asks when never asked or the last answer was empty, not while an ask is in flight", () => {
    expect(needsModelList(undefined, undefined)).toBe(true);
    expect(needsModelList([], false)).toBe(true);
    expect(needsModelList([], true)).toBe(false);
    expect(needsModelList(undefined, true)).toBe(false);
    expect(needsModelList([{ id: "gpt" }], false)).toBe(false);
  });
});

describe("forkPick (T-137)", () => {
  const def: ChatPick = { cli: "claude", model: "claude-opus@cli", effort: "medium" };

  it("a fork starts on the parent's AI, model and effort, not the Settings default", () => {
    expect(forkPick({ cli: "codex", model: "gpt-a", effort: "high" }, def)).toEqual({ cli: "codex", model: "gpt-a", effort: "high" });
    expect(forkPick({ cli: "agy", model: "auto", effort: "auto" }, def)).toEqual({ cli: "agy", model: "auto", effort: "auto" });
  });

  it("a parent saved before T-132 forks onto what its AI starts on", () => {
    expect(forkPick({ cli: "codex" }, def)).toEqual({ cli: "codex", model: "auto", effort: "auto" });
    expect(forkPick({}, def)).toEqual(def);
  });

  it("no parent found: the Settings default", () => {
    expect(forkPick(undefined, def)).toEqual(def);
  });
});
