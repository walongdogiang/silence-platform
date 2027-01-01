import { describe, expect, it } from "vitest";
import { nextExpiry, ringOf, type UseMap } from "./quotaUse";

const NOW = 1_800_000_000_000;
const HOUR = 3600_000;
const of = (used: number, resetsAt: number | undefined = NOW + HOUR): UseMap => ({ claude: { at: NOW, used, ...(resetsAt ? { resetsAt } : {}) } });

describe("quota ring (T-372.15)", () => {
  it("shows the last report and when it resets; amber from 80%, red when all is used", () => {
    let map = of(0.42);
    expect(ringOf(map, "claude", undefined, NOW)).toEqual({ pct: 42, tone: "ok", resetsAt: NOW + HOUR });
    map = of(0.8);
    expect(ringOf(map, "claude", undefined, NOW)).toMatchObject({ pct: 80, tone: "warn" });
    map = of(0.996);
    expect(ringOf(map, "claude", undefined, NOW)).toMatchObject({ pct: 99, tone: "high" });
    map = of(1);
    expect(ringOf(map, "claude", undefined, NOW)).toMatchObject({ pct: 100, tone: "full" });
  });

  it("no number before a report, or past the reset", () => {
    const empty = { tone: "" };
    expect(ringOf({}, "claude", undefined, NOW)).toEqual(empty);
    const map = of(0.9);
    expect(ringOf(map, "codex", undefined, NOW)).toEqual(empty);
    expect(ringOf(map, "claude", undefined, NOW + HOUR)).toEqual(empty);
    // Nobody said when it resets: not for ever.
    const open = of(0.5, 0);
    expect(ringOf(open, "claude", undefined, NOW + 4 * HOUR).pct).toBe(50);
    expect(ringOf(open, "claude", undefined, NOW + 5 * HOUR)).toEqual(empty);
    // And the app knows when to draw it again, also without a reset time.
    expect(nextExpiry(open, NOW)).toBe(NOW + 5 * HOUR);
    expect(nextExpiry({ ...open, codex: of(0.5).claude! }, NOW)).toBe(NOW + HOUR);
    expect(nextExpiry(open, NOW + 5 * HOUR)).toBeUndefined();
  });

  it("an AI that is out without a number: red, and no number made up", () => {
    const old = of(0.7);
    expect(ringOf(old, "claude", { at: NOW, resetsAt: NOW + 2 * HOUR }, NOW)).toEqual({ tone: "full", resetsAt: NOW + 2 * HOUR });
  });
});

it("changes colour at 75% and 90%, by the number shown", () => {
  const tone = (used: number) => ringOf({ claude: { at: NOW, used } }, "claude", undefined, NOW).tone;
  expect([0, 0.74, 0.746, 0.89, 0.895, 1].map(tone)).toEqual(["ok", "ok", "warn", "warn", "high", "full"]);
});
