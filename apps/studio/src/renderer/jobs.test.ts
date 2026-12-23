import { describe, expect, it } from "vitest";
import { translator } from "./i18n";
import { branchName, checksShown, jobHeadline, jobStatus, longTime, readEvents, unseenJobs } from "./jobs";
import type { JobReason, JobSummary } from "./types";

const t = translator("en");
const REASONS: JobReason[] = ["question", "no_report", "too_many_rounds", "nothing_changed", "not_deliverable", "checks_failed", "time", "quota", "auth", "ai_failed", "wall", "sandbox", "repository", "user", "core_stopped", "internal"];

describe("what a job says", () => {
  it("has a sentence of its own for every reason and step", () => {
    const said = REASONS.map((reason) => jobHeadline({ state: "needs_you", reason }, t));
    expect(new Set(said).size).toBe(REASONS.length);
    for (const s of said) expect(s).toMatch(/^[A-Z5].+\.$/);
    for (const step of ["preparing", "copying", "working", "checking", "collecting", "cleaning"] as const) expect(jobStatus({ state: "running", step }, t)).not.toContain("jobs.");
    for (const state of ["done", "needs_you", "stopped", "failed", "interrupted"] as const) expect(jobStatus({ state, step: "cleaning" }, t)).not.toContain("jobs.");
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
