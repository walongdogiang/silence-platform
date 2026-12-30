import { describe, expect, it } from "vitest";
import { cacheLeft, cacheNotice, nextNow, plainModel } from "./cacheNotice";
import type { CacheState } from "./types";

const HOUR = 3_600_000;
const c = (more: Partial<CacheState> = {}): CacheState => ({ at: 1000, ttl_ms: HOUR, read: 1, total: 200_000, model: "opus", ran: "claude-opus-5-6", ...more });

describe("cacheNotice (T-387)", () => {
  it("says nothing while the next message reads from the cache", () => {
    expect(cacheNotice(undefined, "opus", 2000)).toBeNull();
    expect(cacheNotice(c(), "claude-opus@cli", 2000)).toBeNull();
  });

  it("another model, from 50K tokens on; gone when the old one is picked again", () => {
    expect(cacheNotice(c({ total: 50_000 }), "claude-sonnet@cli", 2000)).toEqual({ why: "model", tokens: 50_000 });
    expect(cacheNotice(c({ total: 49_999 }), "claude-sonnet@cli", 2000)).toBeNull();
    expect(cacheNotice(c(), "opus", 2000)).toBeNull();
  });

  it("the default model and its own name are the same one, when that is known", () => {
    expect(cacheNotice(c({ model: "" }), "claude-opus@cli", 2000)).toBeNull();
    expect(cacheNotice(c({ model: "" }), "claude-sonnet@cli", 2000)?.why).toBe("model");
    expect(cacheNotice(c(), "auto", 2000, "claude-opus@cli")).toBeNull();
    expect(cacheNotice(c(), "auto", 2000, "claude-sonnet@cli")?.why).toBe("model");
    expect(cacheNotice(c(), "auto", 2000)?.why).toBe("model");
  });

  it("another account, whatever the model", () => {
    expect(cacheNotice(c({ lost: "account" }), "opus", 2000)?.why).toBe("account");
    expect(cacheNotice(c({ lost: "account" }), "sonnet", 2000)?.why).toBe("account");
  });

  it("run out: only from 150K tokens on, and then a change costs nothing more", () => {
    expect(cacheNotice(c(), "sonnet", 1000 + HOUR)?.why).toBe("expired");
    expect(cacheNotice(c({ total: 149_999, lost: "account" }), "sonnet", 1000 + HOUR)).toBeNull();
    expect(cacheNotice(c(), "opus", 999 + HOUR)).toBeNull();
  });

  it("an AI that does not say how long it keeps the chat: nothing to say, no time left to show", () => {
    expect(cacheNotice(c({ ttl_ms: undefined }), "sonnet", 9 * HOUR)).toBeNull();
    expect(cacheLeft(c({ ttl_ms: undefined }), 2000)).toBeUndefined();
    expect(cacheLeft(c(), 1000 + HOUR / 2)).toBe(HOUR / 2);
    expect(cacheLeft(c({ lost: "account" }), 2000)).toBe(0);
  });

  it("the clock stands still once the cache ran out, or when there is none", () => {
    expect(nextNow(100, 200, 250)).toBe(250);
    expect(nextNow(250, 200, 260)).toBe(250);
    expect(nextNow(100, 0, 105)).toBe(100);
  });

  it("knows a model of the picker by the core's name", () => {
    expect(["auto", "default", "", "claude-haiku@api", "sonnet[1m]"].map(plainModel)).toEqual(["", "", "", "haiku", "sonnet[1m]"]);
  });
});
