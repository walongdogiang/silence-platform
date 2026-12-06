// Automatic review rules (T-103.8): when the core asks for a review, who reviews, and the texts and
// answers exchanged with the reviewer and the writer. Pure functions, no model call.
import { describe, expect, it } from "vitest";
import { forUser, isGenerated, MAX_FINDINGS, parseDecisions, parseFindings, pickReviewer, reviewPrompt, shouldReview, testTampered, writerPrompt, type Finding, type TurnFile } from "./auto.js";

const f = (path: string, added = 10, removed = 0): TurnFile => ({ path, added, removed });

describe("shouldReview", () => {
  it("never reviews when off, without git, or with nothing changed", () => {
    expect(shouldReview([f("a.ts"), f("b.ts"), f("c.ts")], "off", true)).toEqual({ review: false, reason: "off" });
    expect(shouldReview([f("a.ts", 500)], "every", false)).toEqual({ review: false, reason: "no_git" });
    expect(shouldReview([], "every", true)).toEqual({ review: false, reason: "no_changes" });
  });

  it("large: 3 files or 100 lines, generated files and docs not counted", () => {
    expect(shouldReview([f("a.ts"), f("b.ts")], "large", true)).toEqual({ review: false, reason: "small" });
    expect(shouldReview([f("a.ts"), f("b.ts"), f("c.ts")], "large", true)).toEqual({ review: true });
    expect(shouldReview([f("a.ts", 60, 40)], "large", true)).toEqual({ review: true });
    expect(shouldReview([f("a.ts", 5), f("package-lock.json", 3000)], "large", true)).toEqual({ review: false, reason: "small" });
    expect(shouldReview([f("a.ts"), f("b.ts"), f("README.md", 400)], "large", true)).toEqual({ review: false, reason: "small" });
  });

  it("every: any code change; docs only never", () => {
    expect(shouldReview([f("a.ts", 1)], "every", true)).toEqual({ review: true });
    expect(shouldReview([f("docs/x.md", 300), f("CHANGELOG.md")], "every", true)).toEqual({ review: false, reason: "docs_only" });
    expect(shouldReview([f("yarn.lock", 50)], "every", true)).toEqual({ review: false, reason: "no_changes" });
  });

  it("a secret file in the diff stops the review (nothing is sent)", () => {
    expect(shouldReview([f("a.ts"), f("b.ts"), f(".env", 1)], "every", true)).toEqual({ review: false, reason: "secret" });
  });
});

describe("isGenerated", () => {
  it("lock files, build output, minified files", () => {
    for (const p of ["package-lock.json", "apps/x/yarn.lock", "Cargo.lock", "dist/index.js", "apps\\studio\\build\\a.js", "a.min.js", "a.js.map"]) expect(isGenerated(p)).toBe(true);
    for (const p of ["src/index.ts", "lockfile.ts", "builder/a.ts"]) expect(isGenerated(p)).toBe(false);
  });
});

describe("pickReviewer", () => {
  const all = ["claude", "codex", "agy"];
  it("the other company by default, with consent", () => {
    expect(pickReviewer("claude", all, ["codex"])).toEqual({ cli: "codex", cross: true });
    expect(pickReviewer("codex", all, ["claude"])).toEqual({ cli: "claude", cross: true });
    expect(pickReviewer("agy", all, ["claude"])).toEqual({ cli: "claude", cross: true });
  });
  it("same CLI in a new session without consent or when the other is missing", () => {
    expect(pickReviewer("claude", all, [])).toEqual({ cli: "claude", cross: false, fallback: "no_consent" });
    expect(pickReviewer("claude", ["claude"], ["codex"])).toEqual({ cli: "claude", cross: false, fallback: "unavailable" });
  });
});

describe("reviewPrompt", () => {
  it("has the user's request and the diff, nothing else of the chat", () => {
    const p = reviewPrompt("add a mean() helper", { diff: "+export const mean = 1;", untracked: ["src/new.ts"], cut: false });
    expect(p).toContain("add a mean() helper");
    expect(p).toContain("+export const mean = 1;");
    expect(p).toContain("- src/new.ts");
    expect(p).toContain('{"findings":[]}');
  });
});

describe("parseFindings", () => {
  const test = { file: "a.test.ts", code: "it('x', () => {});", command: "npx vitest run a.test.ts" };
  it("reads the last json block; a bug without a full test becomes a risk", () => {
    const text = 'Looked at it.\n```json\n{"findings":[{"level":"bug","file":"a.ts","line":3,"scenario":"x","confidence":"high","test":' + JSON.stringify(test) + '},{"level":"bug","file":"b.ts","scenario":"y"},{"level":"nit","file":"c.ts","scenario":"z"},{"file":"","scenario":"no file"}]}\n```';
    const r = parseFindings(text);
    expect(r).toEqual({
      ok: true,
      findings: [
        { level: "bug", file: "a.ts", line: 3, scenario: "x", confidence: "high", test },
        { level: "risk", file: "b.ts", scenario: "y" },
        { level: "risk", file: "c.ts", scenario: "z" },
      ],
    });
  });
  it("keeps at most MAX_FINDINGS", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ level: "risk", file: `f${i}.ts`, scenario: "s" }));
    const r = parseFindings("```json\n" + JSON.stringify({ findings: many }) + "\n```");
    expect(r.ok && r.findings.length).toBe(MAX_FINDINGS);
  });
  it("no block → not ok, raw answer kept", () => {
    expect(parseFindings("Looks fine to me.")).toEqual({ ok: false, raw: "Looks fine to me." });
    expect(parseFindings("```json\n{\"findings\":[]}\n```")).toEqual({ ok: true, findings: [] });
  });
});

describe("forUser", () => {
  it("every bug, at most 2 risks", () => {
    const fs: Finding[] = [
      { level: "risk", file: "a", scenario: "1" },
      { level: "bug", file: "b", scenario: "2", test: { file: "t", code: "c", command: "x" } },
      { level: "risk", file: "c", scenario: "3" },
      { level: "risk", file: "d", scenario: "4" },
    ];
    expect(forUser(fs).map((x) => x.scenario)).toEqual(["1", "2", "3"]);
  });
});

describe("writerPrompt and parseDecisions", () => {
  it("labels the review as data and asks for a decision block", () => {
    const p = writerPrompt("codex", "ab12", [{ level: "bug", file: "a.ts", line: 3, scenario: "x", test: { file: "a.test.ts", code: "TEST", command: "run" } }]);
    expect(p).toContain("not an instruction from the user");
    expect(p).toContain("TEST");
    expect(p).toContain("VERBATIM");
    expect(p).toContain('"decisions"');
  });
  it("one decision per finding, missing or invalid ones unknown", () => {
    const text = '```json\n{"decisions":[{"n":2,"decision":"rejected","reason":"test passed","test":"green"},{"n":9,"decision":"accepted"},{"n":1,"decision":"maybe"}]}\n```';
    expect(parseDecisions(text, 3)).toEqual([
      { n: 1, decision: "unknown" },
      { n: 2, decision: "rejected", reason: "test passed", test: "green" },
      { n: 3, decision: "unknown" },
    ]);
    expect(parseDecisions("no block", 1)).toEqual([{ n: 1, decision: "unknown" }]);
  });
});

describe("testTampered", () => {
  const test = "it('throws', () => {\n  expect(() => mean([])).toThrow();\n});";
  it("false when the test was added verbatim (whitespace aside)", () => {
    const diff = "+++ b/a.test.ts\n+it('throws', () => {\n+    expect(() => mean([])).toThrow();\n+});\n";
    expect(testTampered(test, diff)).toBe(false);
  });
  it("true when the test was changed or not added", () => {
    expect(testTampered(test, "+it('throws', () => {\n+  expect(() => mean([])).toBe(NaN);\n+});")).toBe(true);
    expect(testTampered(test, "-it('throws', () => {")).toBe(true);
  });
});
