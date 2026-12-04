import { describe, expect, it, vi } from "vitest";
import { addSpend, EMPTY_SPEND, fmtUsd, loadSpend, saveSpend } from "./autoConfig";

describe("chat spend", () => {
  it("splits spend by slot and keeps the baseline", () => {
    let s = addSpend(EMPTY_SPEND, { usd: 0.1, slot: "strong", baseline_usd: 0.3 });
    s = addSpend(s, { usd: 0.01, slot: "small", baseline_usd: 0.05 });
    s = addSpend(s, { usd: 0.2 });
    expect(s.bySlot.strong).toBeCloseTo(0.1);
    expect(s.bySlot.small).toBeCloseTo(0.01);
    expect(s.usd).toBeCloseTo(0.31);
    expect(s.baseline).toBeCloseTo(0.55);
    expect([fmtUsd(0), fmtUsd(0.001), fmtUsd(1.234)]).toEqual(["$0", "$0.0010", "$1.23"]);
  });

  it("keeps spend per thread, newest threads only", () => {
    const mem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
    });
    const a = addSpend(EMPTY_SPEND, { usd: 0.4, slot: "strong" });
    saveSpend({ t1: a, t2: a, junk: { usd: "x" } as unknown as typeof a }, ["t1"]);
    expect(loadSpend()).toEqual({ t1: a });
    vi.unstubAllGlobals();
  });
});
