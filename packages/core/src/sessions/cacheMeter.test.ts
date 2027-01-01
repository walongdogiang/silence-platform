import { describe, expect, it } from "vitest";
import type { ChatRecord } from "../store/chatLog.js";
import { AccountTimes, chosenOf, latestCache, measureCache, shownCache } from "./cacheMeter.js";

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
    const on = new AccountTimes();
    const kept = { cache: { at: 200, read: 1, total: 2, model: "opus" } };
    on.changed("codex", "a", "b");
    on.changed("claude", "a", "a"); // signed in again
    expect(shownCache(m, on)).toEqual(kept);
    on.changed("claude", "a", "b");
    expect(shownCache(m, on).cache).toMatchObject({ lost: "account" });
    on.changed("claude", "b", "a");
    expect(shownCache(m, on)).toEqual(kept);
    on.changed("claude", "a", undefined);
    on.changed("claude", undefined, undefined);
    expect(shownCache(m, on).cache).toMatchObject({ lost: "account" });
    // The chat's own choice (T-418.2): lost from there on, until the next answer.
    const moved = rec({ type: "account", cli: "claude", id: "x", moved: true });
    expect(shownCache(latestCache([call(1), moved], "claude")).cache).toMatchObject({ lost: "account" });
    expect(shownCache(latestCache([call(1), moved, call(2)], "claude")).cache).not.toHaveProperty("lost");
    expect(shownCache(latestCache([call(1), rec({ type: "account", cli: "claude", id: "x" })], "claude")).cache).not.toHaveProperty("lost");
    expect(shownCache(undefined)).toEqual({});
    expect(shownCache({ cli: "claude" })).toEqual({});
  });
});

it("a chat that chose the terminal loses its cache when somebody else signs in there, one on another account does not (T-418.3)", () => {
  const m = { turn: 1, cli: "claude", at: 10, read: 1, total: 2, model: "m" };
  const times = new AccountTimes();
  times.changed("claude", "a", "b", 20);
  expect(shownCache(m, times, "shared").cache, "a switch in Settings is not about it").not.toHaveProperty("lost");
  times.changed("claude:shared", undefined, "bob", 15);
  expect(shownCache(m, times, "shared").cache).toMatchObject({ lost: "account" });
  expect(shownCache(m, times, "x").cache).not.toHaveProperty("lost");
  expect(chosenOf([{ type: "account", cli: "claude", id: "x" }, { type: "account", cli: "claude", id: "shared" }, { type: "account", cli: "codex", id: "y" }] as ChatRecord[], "claude")).toBe("shared");
});
