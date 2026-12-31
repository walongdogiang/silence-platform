import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyQuota, clearCli, loadQuota, outNow, saveQuota } from "./quotaState";
import { applyUse, loadUse, nextExpiry, ringOf, saveUse, usedOnTurn } from "./quotaUse";

const NOW = 1_800_000_000_000;
const HOUR = 3600_000;
const report = (utilization?: number, resets_at: number | undefined = NOW + HOUR, status = "ok") => ({ cli: "claude", status, ...(utilization !== undefined ? { utilization } : {}), resets_at });

describe("quota ring (T-372.15)", () => {
  it("shows the last report and when it resets; amber from 80%, red when all is used", () => {
    let map = applyUse({}, report(0.42), NOW);
    expect(ringOf(map, "claude", undefined, NOW)).toEqual({ pct: 42, tone: "ok", resetsAt: NOW + HOUR });
    map = applyUse(map, report(0.8), NOW);
    expect(ringOf(map, "claude", undefined, NOW)).toMatchObject({ pct: 80, tone: "warn" });
    map = applyUse(map, report(0.996), NOW);
    expect(ringOf(map, "claude", undefined, NOW)).toMatchObject({ pct: 99, tone: "high" });
    map = applyUse(map, report(1.02), NOW);
    expect(ringOf(map, "claude", undefined, NOW)).toMatchObject({ pct: 100, tone: "full" });
  });

  it("no number before a report, after a report without one, or past the reset", () => {
    const empty = { tone: "" };
    expect(ringOf({}, "claude", undefined, NOW)).toEqual(empty);
    const map = applyUse({}, report(0.9), NOW);
    expect(ringOf(map, "codex", undefined, NOW)).toEqual(empty);
    expect(ringOf(map, "claude", undefined, NOW + HOUR)).toEqual(empty);
    expect(ringOf(applyUse(map, report(undefined), NOW), "claude", undefined, NOW)).toEqual(empty);
    // Nobody said when it resets: not for ever.
    const open = applyUse({}, { cli: "claude", utilization: 0.5 }, NOW);
    expect(ringOf(open, "claude", undefined, NOW + 4 * HOUR).pct).toBe(50);
    expect(ringOf(open, "claude", undefined, NOW + 5 * HOUR)).toEqual(empty);
    // And the app knows when to draw it again, also without a reset time.
    expect(nextExpiry(open, NOW)).toBe(NOW + 5 * HOUR);
    expect(nextExpiry({ ...open, ...applyUse({}, { ...report(0.5), cli: "codex" }, NOW) }, NOW)).toBe(NOW + HOUR);
    expect(nextExpiry(open, NOW + 5 * HOUR)).toBeUndefined();
  });

  it("an AI that is out without a number: red, and no number made up", () => {
    const old = applyUse({}, report(0.7), NOW);
    expect(ringOf(old, "claude", { at: NOW, resetsAt: NOW + 2 * HOUR }, NOW)).toEqual({ tone: "full", resetsAt: NOW + 2 * HOUR });
  });

  it("a report of what is used never makes the AI count as out", () => {
    const ev = report(0.95, NOW + HOUR, "warning");
    const out = applyQuota({}, ev, NOW);
    expect(outNow(out, "claude", NOW)).toBeUndefined();
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
    saveQuota(out);
    saveUse(applyUse({}, ev, NOW));
    expect(loadQuota()).toEqual({});
    expect(loadUse()).toEqual({ claude: { at: NOW, used: 0.95, resetsAt: NOW + HOUR } });
    kept.set("silence.quotaUse", '{"claude":{"used":"9"},"codex":null}');
    expect(loadUse()).toEqual({});
  });

  it("another account, or a later turn that ended well, takes the old number away", () => {
    const full = applyUse({}, report(1), NOW);
    expect(clearCli(full, "claude")).toEqual({});
    // Codex may report 100% in a turn it still finishes.
    expect(usedOnTurn(full, "claude", "completed", NOW - 1)).toBe(full);
    expect(usedOnTurn(full, "claude", "completed", NOW + 1)).toEqual({});
    const some = applyUse({}, report(0.5), NOW);
    expect(usedOnTurn(some, "claude", "completed", NOW + 1)).toBe(some);
  });
});

beforeEach(() => void vi.unstubAllGlobals());

it("changes colour at 75% and 90%, by the number shown", () => {
  const tone = (used: number) => ringOf({ claude: { at: NOW, used } }, "claude", undefined, NOW).tone;
  expect([0, 0.74, 0.746, 0.89, 0.895, 1].map(tone)).toEqual(["ok", "ok", "warn", "warn", "high", "full"]);
});
