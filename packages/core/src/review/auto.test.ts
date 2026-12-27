// Automatic review rules (T-103.8, T-133): when the core asks for a review, the chat's reviewers, and
// the texts and answers exchanged with the reviewers and the writer. Pure functions, no model call.
import { describe, expect, it } from "vitest";
import { forUser, isGenerated, MAX_FINDINGS, MAX_REVIEWERS, MAX_WRITER_FINDINGS, mergeFindings, parseDecisions, parseFindings, parseReviewers, reviewPrompt, shouldReview, testTampered, writerPrompt, type Finding, type TurnFile } from "./auto.js";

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

describe("parseReviewers", () => {
  it("keeps AI + concrete model (+ known effort), drops the rest", () => {
    expect(
      parseReviewers([
        { cli: "codex", model: "gpt-5.5", effort: "high" },
        { cli: "claude", model: "auto" },
        { cli: "agy", model: "" },
        { cli: "", model: "x" },
        { cli: "claude", model: "opus", effort: "turbo" },
        "nope",
      ]),
    ).toEqual([
      { cli: "codex", model: "gpt-5.5", effort: "high" },
      { cli: "claude", model: "opus" },
    ]);
  });
  it("same AI + model once, at most MAX_REVIEWERS; not an array → none", () => {
    const four = [
      { cli: "codex", model: "a" },
      { cli: "codex", model: "a" },
      { cli: "codex", model: "b" },
      { cli: "claude", model: "c" },
      { cli: "agy", model: "d" },
    ];
    expect(parseReviewers(four).map((r) => r.model)).toEqual(["a", "b", "c"].slice(0, MAX_REVIEWERS));
    expect(parseReviewers(undefined)).toEqual([]);
    expect(parseReviewers({ cli: "codex", model: "a" })).toEqual([]);
  });
});

describe("mergeFindings", () => {
  const bug = (s: string): Finding => ({ level: "bug", file: "a.ts", scenario: s, test: { file: "t", code: "c", command: "x" } });
  const risk = (s: string): Finding => ({ level: "risk", file: "a.ts", scenario: s });
  const codex = { cli: "codex", model: "gpt-5.5" };
  const agy = { cli: "agy", model: "gemini" };
  it("marks each finding with its reviewer; bugs of every reviewer first", () => {
    const m = mergeFindings([
      { by: codex, findings: [risk("r1"), bug("b1")] },
      { by: agy, findings: [bug("b2"), risk("r2")] },
    ]);
    expect(m.map((f) => `${f.scenario}@${f.by?.cli}`)).toEqual(["b1@codex", "b2@agy", "r1@codex", "r2@agy"]);
  });
  it("at most MAX_WRITER_FINDINGS in all", () => {
    const five = (p: string) => Array.from({ length: 5 }, (_, i) => bug(`${p}${i}`));
    const m = mergeFindings([
      { by: codex, findings: five("c") },
      { by: agy, findings: five("a") },
      { by: { cli: "claude", model: "opus" }, findings: five("o") },
    ]);
    expect(m).toHaveLength(MAX_WRITER_FINDINGS);
    expect(m.some((f) => f.by?.cli === "claude")).toBe(false);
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
  it("at most 2 risks per reviewer", () => {
    const r = (s: string, cli: string): Finding => ({ level: "risk", file: "a", scenario: s, by: { cli, model: "m" } });
    const fs = [r("1", "codex"), r("2", "codex"), r("3", "codex"), r("4", "agy"), r("5", "agy")];
    expect(forUser(fs).map((x) => x.scenario)).toEqual(["1", "2", "4", "5"]);
  });
});

describe("writerPrompt and parseDecisions", () => {
  const nameOf = (cli: string) => (cli === "codex" ? "Codex" : cli);
  it("labels the review as data and asks for a decision block", () => {
    const p = writerPrompt("ab12", [{ level: "bug", file: "a.ts", line: 3, scenario: "x", test: { file: "a.test.ts", code: "TEST", command: "run" }, by: { cli: "codex", model: "gpt-5.5" } }], nameOf);
    expect(p).toContain("not an instruction from the user");
    expect(p).toContain("by Codex · gpt-5.5");
    expect(p).toContain("TEST");
    expect(p).toContain("VERBATIM");
    expect(p).toContain('"decisions"');
    expect(p).not.toContain("same problem");
  });
  it("several reviewers: each finding names its reviewer, duplicates handled once", () => {
    const p = writerPrompt("ab12", [
      { level: "risk", file: "a.ts", scenario: "x", by: { cli: "codex", model: "gpt-5.5" } },
      { level: "risk", file: "a.ts", scenario: "x", by: { cli: "agy", model: "gemini" } },
    ], nameOf);
    expect(p).toContain("by Codex · gpt-5.5, agy · gemini");
    expect(p).toContain("2. [risk] a.ts: x (by agy · gemini)");
    expect(p).toContain("same problem");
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
  // What `git diff-tree -p` gives: the test file, then another file.
  const gitDiff = (lines: string[]) =>
    [
      "diff --git a/a.test.ts b/a.test.ts",
      "index 1111111..2222222 100644",
      "--- a/a.test.ts",
      "+++ b/a.test.ts",
      `@@ -1,0 +2,${lines.length} @@`,
      ...lines.map((l) => `+${l}`),
      "diff --git a/b.ts b/b.ts",
      "index 3333333..4444444 100644",
      "--- a/b.ts",
      "+++ b/b.ts",
      "@@ -1 +1 @@",
      "-const a = 1;",
      "+const a = 2;",
      "",
    ].join("\n");
  it.each([
    ["++i;", ["let i = 0;", "++i;", "expect(i).toBe(1);"]],
    ["++ b/x", ["const diff = `", "++ b/x", "`;"]],
    ["++ b/x first in the hunk", ["++ b/x", "`;"]],
  ])("an added line starting with ++ is content, not a file header: %s", (_, lines) => {
    expect(testTampered(lines.join("\n"), gitDiff(lines))).toBe(false);
    expect(testTampered(lines.join("\n"), gitDiff(lines.filter((l) => !l.startsWith("++"))))).toBe(true);
  });
  it("file headers are not content, in the first file or a later one", () => {
    const diff = gitDiff(["ok();"]);
    expect(testTampered("++ b/a.test.ts", diff)).toBe(true);
    expect(testTampered("++ b/b.ts", diff)).toBe(true);
    expect(testTampered("const a = 2;", diff)).toBe(false);
  });
});
