import { describe, expect, it } from "vitest";
import type { ChatRecord } from "../store/chatLog.js";
import { latestCache, measureCache, shownCache } from "./cacheMeter.js";

const rec = (body: object) => body as ChatRecord;
const call = (turn: number, more: object = {}) => rec({ type: "cache", turn, cli: "claude", at: turn * 100, read: 1, total: 2, model: "opus", ...more });

describe("the cache of an AI's session (T-387)", () => {
  it("is the last call of that AI; an unknown lifetime stays as it was", () => {
    const m = latestCache([call(1, { ttl_ms: 5 }), call(2), call(3, { cli: "codex" })], "claude");
    expect(m).toMatchObject({ turn: 2, at: 200, ttl_ms: 5 });
    expect(measureCache({ type: "cache", read: 1, total: 9 }, { turn: 3, cli: "claude" }, m)).toMatchObject({ ttl_ms: 5, total: 9, model: "" });
    expect(measureCache({ type: "cache", read: 1, total: 9 }, { turn: 3, cli: "codex" }, m)).not.toHaveProperty("ttl_ms");
  });

  it("ends with the session: a new one, or compacted", () => {
    expect(latestCache([call(1), rec({ type: "link", cli: "claude", session: "" })], "claude")).toBeUndefined();
    expect(latestCache([call(1), rec({ type: "compact", turn: 1, cli: "claude" })], "claude")).toBeUndefined();
    expect(latestCache([call(1), rec({ type: "link", cli: "codex", session: "x" })], "claude")).toBeDefined();
  });

  it("is lost when the account changed after it", () => {
    const m = latestCache([call(2)], "claude");
    expect(shownCache(m, 100)).toEqual({ cache: { at: 200, read: 1, total: 2, model: "opus" } });
    expect(shownCache(m, 300).cache).toMatchObject({ lost: "account" });
    expect(shownCache(undefined)).toEqual({});
    expect(shownCache({ cli: "claude" })).toEqual({});
  });
});
