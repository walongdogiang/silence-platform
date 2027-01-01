import { describe, expect, it } from "vitest";
import { nextReset, outNow, resetLabel, type QuotaMap } from "./quotaState";

const H = 3600_000;

describe("quota state per AI (T-103.7)", () => {
  it("past its reset time the AI is not out any more", () => {
    const m: QuotaMap = { claude: { at: 0, resetsAt: 10 }, agy: { at: 0 } };
    expect(outNow(m, "claude", 9)).toBeDefined();
    expect(outNow(m, "claude", 10)).toBeUndefined();
    // agy gives no reset time: out until a report or a turn says otherwise.
    expect(outNow(m, "agy", 10 ** 12)).toBeDefined();
    expect(outNow(m, "codex", 0)).toBeUndefined();
  });

  it("next reset ahead, for the timer that hides the bar", () => {
    const m: QuotaMap = { claude: { at: 0, resetsAt: 50 }, codex: { at: 0, resetsAt: 20 }, agy: { at: 0 } };
    expect(nextReset(m, 10)).toBe(20);
    expect(nextReset(m, 30)).toBe(50);
    expect(nextReset(m, 60)).toBeUndefined();
  });

  it("a reset more than a day away names the day", () => {
    const now = new Date(2026, 11, 7, 10, 0).getTime();
    expect(resetLabel(now + 2 * H, now, "en-US")).toBe("12:00 PM");
    expect(resetLabel(now + 49 * H, now, "en-US")).toBe("Wed 11:00 AM");
  });
});
