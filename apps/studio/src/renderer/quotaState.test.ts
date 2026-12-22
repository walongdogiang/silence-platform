import { describe, expect, it } from "vitest";
import { applyQuota, clearCli, clearOnTurn, nextReset, outNow, resetLabel, type QuotaMap } from "./quotaState";

const H = 3600_000;

describe("quota state per AI (T-103.7)", () => {
  it("exhausted marks the AI out for every chat; ok or warning clears it", () => {
    let m: QuotaMap = {};
    m = applyQuota(m, { cli: "claude", status: "exhausted", resets_at: 5 * H }, 1000);
    expect(m).toEqual({ claude: { at: 1000, resetsAt: 5 * H } });
    m = applyQuota(m, { cli: "codex", status: "warning" }, 2000);
    expect(Object.keys(m)).toEqual(["claude"]);
    m = applyQuota(m, { cli: "claude", status: "ok" }, 3000);
    expect(m).toEqual({});
  });

  it("past its reset time the AI is not out any more", () => {
    const m: QuotaMap = { claude: { at: 0, resetsAt: 10 }, agy: { at: 0 } };
    expect(outNow(m, "claude", 9)).toBeDefined();
    expect(outNow(m, "claude", 10)).toBeUndefined();
    // agy gives no reset time: out until a report or a turn says otherwise.
    expect(outNow(m, "agy", 10 ** 12)).toBeDefined();
    expect(outNow(m, "codex", 0)).toBeUndefined();
  });

  it("a completed turn clears an older report, not one that came during the turn", () => {
    const m: QuotaMap = { agy: { at: 100 } };
    expect(clearOnTurn(m, "agy", "completed", 200)).toEqual({});
    expect(clearOnTurn(m, "agy", "completed", 50)).toBe(m);
    expect(clearOnTurn(m, "agy", "quota", 200)).toBe(m);
    expect(clearOnTurn(m, "agy", "completed", 0)).toEqual({});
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

  it("an account switch clears that AI only (T-227.2)", () => {
    const m: QuotaMap = { codex: { at: 1 }, claude: { at: 2 } };
    expect(clearCli(m, "codex")).toEqual({ claude: { at: 2 } });
    expect(clearCli(m, "agy")).toBe(m);
  });
});
