import { describe, expect, it } from "vitest";
import type { ChatBody, ChatRecord } from "../store/chatLog.js";
import { estTokens, latestContexts, rowsOf } from "./contextMeter.js";

const recs = (...b: ChatBody[]) => b.map((x, i) => ({ v: 1, seq: i + 1, ts: "", ...x }) as ChatRecord);
const ctx = (cli: string, turn: number, used: number, base?: number): ChatBody => ({ type: "context", turn, cli, used, window: 1000, model: "m", ...(base !== undefined ? { base } : {}) });

describe("rowsOf", () => {
  it("splits a total into the CLI's own part and the messages, which add up to it", () => {
    const rows = rowsOf({ turn: 1, used: 700, window: 1000, model: "m", base: 500 });
    expect(rows.map((r) => [r.id, r.kind, r.tokens])).toEqual([["base", "used", 500], ["messages", "used", 200], ["free_space", "free", 300]]);
  });

  it("never goes below zero, and says nothing when the CLI's own part is not known", () => {
    expect(rowsOf({ turn: 1, used: 300, window: 200, model: "m", base: 500 }).map((r) => r.tokens)).toEqual([300, 0, 0]);
    expect(rowsOf({ turn: 1, used: 300, window: 1000, model: "m" })).toEqual([]);
  });
});

describe("latestContexts", () => {
  it("keeps the last number of each AI, with what its first call told", () => {
    const got = latestContexts(recs(ctx("codex", 1, 100, 80), ctx("claude", 2, 300), ctx("codex", 3, 150)));
    expect(got.get("codex")).toMatchObject({ turn: 3, used: 150, base: 80 });
    expect(got.get("claude")).toMatchObject({ turn: 2, used: 300 });
  });

  it("drops a number once that AI is on another session, or on none", () => {
    const got = latestContexts(recs(ctx("codex", 1, 100, 80), ctx("agy", 1, 50), { type: "link", cli: "codex", session: "new" }, ctx("codex", 2, 40), { type: "link", cli: "agy", session: "" }));
    expect(got.has("agy")).toBe(false);
    expect(got.get("codex")).toEqual({ turn: 2, used: 40, window: 1000, model: "m" });
  });
});

it("estTokens counts letters with marks and images for more", () => {
  expect(estTokens("a".repeat(400))).toBe(100);
  expect(estTokens("ế".repeat(400))).toBe(200);
  expect(estTokens("", 2)).toBe(3000);
});
