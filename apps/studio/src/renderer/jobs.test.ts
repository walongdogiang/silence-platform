import { describe, expect, it } from "vitest";
import { translator } from "./i18n";
import { branchName, checksShown, clockTime, jobHeadline, jobStatus, longTime, readEvents, unseenJobs, waitText } from "./jobs";
import type { JobReason, JobSummary } from "./types";

const t = translator("en");
const REASONS: JobReason[] = ["question", "no_report", "too_many_rounds", "nothing_changed", "not_deliverable", "checks_failed", "time", "disk", "quota", "auth", "network", "overloaded", "ai_failed", "wall", "sandbox", "repository", "user", "core_stopped", "internal"];

describe("what a job says", () => {
  it("has a sentence of its own for every reason and step", () => {
    const said = REASONS.map((reason) => jobHeadline({ state: "needs_you", reason }, t));
    expect(new Set(said).size).toBe(REASONS.length);
    for (const s of said) expect(s).toMatch(/^[A-Z5].+\.$/);
    for (const step of ["preparing", "copying", "working", "waiting", "checking", "collecting", "cleaning"] as const) expect(jobStatus({ state: "running", step }, t)).not.toContain("jobs.");
    for (const state of ["done", "needs_you", "stopped", "failed", "interrupted"] as const) expect(jobStatus({ state, step: "cleaning" }, t)).not.toContain("jobs.");
  });

  it("tells a paused job from one that is over (T-280.4)", () => {
    const said = (["question", "quota", "network", "overloaded", "auth", "core_stopped", "wall"] as const).map((reason) => jobHeadline({ state: "needs_you", reason, paused: true }, t));
    expect(new Set(said).size).toBe(7);
    for (const s of said) expect(s).not.toMatch(/ended|jobs\./);
    expect(jobHeadline({ state: "needs_you", reason: "internal", paused: true }, t)).toBe(jobHeadline({ state: "needs_you", reason: "wall", paused: true }, t));
  });

  it("says until when a job waits (T-280.4)", () => {
    const at = (h: number, m = 0) => new Date(2026, 11, 24, h, m).toISOString();
    const now = Date.parse(at(20));
    expect(clockTime(at(21, 5), now)).toBe("21:05");
    expect(clockTime(at(27, 5), now)).toMatch(/^Fri 25 Dec, 03:05$/);
    const known = waitText({ since: at(20), until: at(23), retry_at: at(23, 1) }, { cli: "claude" }, now, t);
    expect(known).toContain("back at 23:00");
    expect(known).not.toContain("23:01");
    const late = waitText({ since: at(20), until: at(60), retry_at: at(21) }, { cli: "claude" }, now, t);
    expect(late).toMatch(/until Sat 26 Dec, 12:00.*tries again at 21:00/);
    expect(late, "it will not").not.toContain("goes on by itself");
    expect(waitText({ since: at(20), retry_at: at(21) }, { cli: "claude" }, now, t)).toMatch(/did not say.*tries again at 21:00/);
  });

  it("says what a job waits for when it is not the limit (T-280.11)", () => {
    const at = (h: number, m = 0) => new Date(2026, 11, 24, h, m).toISOString();
    const texts = (["network", "overloaded"] as const).map((why) => {
      const wait = { why, since: at(20), retry_at: at(20, 15) };
      return [jobStatus({ state: "running", step: "waiting", wait }, t), waitText(wait, {}, Date.parse(at(20)), t)];
    });
    for (const [status, text] of texts) {
      expect(`${status} ${text}`).not.toMatch(/limit|jobs\./);
      expect(text).toContain("tries again at 20:15");
    }
    expect(texts[0]).not.toEqual(texts[1]);
    expect(jobStatus({ state: "running", step: "waiting", wait: { since: at(20), retry_at: at(21) } }, t)).toBe("Usage limit reached");
    expect(t("jobs.step.waiting"), "in the list of what happened, where the reason is not known").not.toMatch(/limit/);
  });

  it("names the AI of the job, Claude when an old job does not say (T-280.5)", () => {
    const wait = { since: "2026-12-24T20:00:00.000Z", retry_at: "2026-12-24T21:00:00.000Z" };
    const said = (j: { cli?: "claude" | "codex" | "agy" }) => [
      waitText(wait, j, 0, t),
      waitText({ ...wait, why: "network" as const }, j, 0, t),
      jobStatus({ ...j, state: "running", step: "waiting", wait: { ...wait, why: "overloaded" } }, t),
      ...(["quota", "auth", "network", "overloaded"] as const).flatMap((reason) => [jobHeadline({ ...j, state: "needs_you", reason }, t), jobHeadline({ ...j, state: "needs_you", reason, paused: true }, t)]),
      jobHeadline({ ...j, state: "failed", reason: "ai_failed" }, t),
    ];
    for (const s of said({ cli: "codex" })) expect(s).toMatch(/^(?!.*Claude).*Codex/);
    for (const s of said({ cli: "agy" })) expect(s).toMatch(/^(?!.*Claude).*Antigravity/);
    expect(said({})).toEqual(said({ cli: "claude" }));
    for (const s of said({})) expect(s).toMatch(/Claude/);
  });

  it("never calls an unchecked result checked", () => {
    const c = { results: [], changed: [] };
    expect(jobHeadline({ state: "done", checks: { ...c, state: "passed" } }, t)).toContain("passed");
    expect(jobHeadline({ state: "done", checks: { ...c, state: "unchecked" } }, t)).not.toContain("passed");
    expect(jobHeadline({ state: "done" }, t)).not.toContain("passed");
    expect(checksShown(undefined)).toBe("unchecked");
    expect(checksShown({ ...c, state: "passed", stale: true })).toBe("stale");
    expect(checksShown({ ...c, state: "failed" })).toBe("failed");
  });

  it("names a branch git takes", () => {
    expect(branchName({ id: "1", title: "Đổi màu nút: Đăng nhập!" })).toBe("job/doi-mau-nut-dang-nhap");
    expect(branchName({ id: "20261223-0900-ab12", title: "修正" })).toBe("job/20261223-0900-ab12");
    expect(branchName({ id: "1", title: `${"a".repeat(49)} b` })).toBe(`job/${"a".repeat(49)}`);
  });

  it("times and events", () => {
    expect([5_000, 125_000, 3_900_000].map(longTime)).toEqual(["5s", "2m", "1h 05m"]);
    const ev = (kind: "problem" | "tool", text: string) => ({ ts: "", kind, text });
    expect(readEvents([ev("problem", "network: a.com:443: refused"), ev("tool", "network: x"), ev("problem", "network: a.com:443: refused")])).toEqual({ list: [ev("tool", "network: x")], hosts: ["a.com:443"] });
  });

  it("new ends only", () => {
    const j = (id: string, state: JobSummary["state"]) => ({ id, state }) as JobSummary;
    expect(unseenJobs([j("a", "running"), j("b", "done"), j("c", "failed")], ["b"]).map((x) => x.id)).toEqual(["c"]);
  });
});
