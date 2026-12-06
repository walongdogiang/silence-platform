import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext, translator } from "../i18n";
import type { ChatLine } from "../models";
import { DEFAULT_PREFS, consentedClis, normalizePrefs } from "../prefs";
import { consentAsk, mergeReview, reviewReason, reviewTitle, type ReviewLine } from "../reviewView";
import { ReviewCard } from "./ReviewCard";

const en = translator("en");
const line = (o: Partial<ReviewLine> = {}): ReviewLine => ({ kind: "review", id: "r1", phase: "done", reviewer: "codex", cross: true, ...o });
const html = (l: ReviewLine, o: { cli?: string; consent?: Record<string, boolean>; onConsent?: (c: string, on: boolean) => void } = {}) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <ReviewCard line={l} sessionId="s1" cli={o.cli ?? "claude"} consent={o.consent ?? {}} onConsent={o.onConsent} />
    </LangContext.Provider>,
  );

const BUG = { n: 1, level: "bug" as const, file: "a.ts", line: 3, scenario: "mean([]) returns NaN", test: { file: "a.test.ts", code: "it('x')", command: "npx vitest run" } };

describe("mergeReview", () => {
  it("one line per review id; later phases keep earlier fields", () => {
    let xs: ChatLine[] = [{ kind: "sys", text: "x" }];
    xs = mergeReview(xs, line({ phase: "running", fallback: "no_consent", reviewer: "claude", cross: false }));
    xs = mergeReview(xs, line({ phase: "done", reviewer: undefined, cross: undefined, findings: [] }));
    expect(xs).toHaveLength(2);
    expect(xs[1]).toMatchObject({ phase: "done", fallback: "no_consent", reviewer: "claude", findings: [] });
    expect(mergeReview(xs, line({ id: "r2", phase: "skipped", reason: "secret" }))).toHaveLength(3);
  });
});

describe("review texts", () => {
  it("titles and reasons", () => {
    expect(reviewTitle(line({ phase: "running" }), en)).toBe("Codex is reviewing this turn's changes…");
    expect(reviewTitle(line({ findings: [BUG] }), en)).toBe("Codex found 1 issue(s)");
    expect(reviewTitle(line({ findings: [] }), en)).toBe("Codex found no issues");
    expect(reviewTitle(line({ raw: "free text" }), en)).toBe("Codex answered without the usual format (not checked)");
    expect(reviewReason("secret", en)).toContain("secret file");
    expect(reviewReason("timeout", en)).toContain("5 minutes");
  });

  it("asks once for the other company, only when the writer's own CLI stood in for lack of consent", () => {
    expect(consentAsk(line({ fallback: "no_consent" }), "claude", {})).toBe("codex");
    expect(consentAsk(line({ fallback: "no_consent" }), "codex", {})).toBe("claude");
    expect(consentAsk(line({ fallback: "no_consent" }), "claude", { codex: false })).toBeNull();
    expect(consentAsk(line({ fallback: "unavailable" }), "claude", {})).toBeNull();
  });
});

describe("ReviewCard", () => {
  it("shows each finding with what the agent did, the test, and Right / Wrong when done", () => {
    const out = html(line({ findings: [{ ...BUG, decision: "accepted", test_result: "red", tampered: true }, { n: 2, level: "risk", file: "b.ts", scenario: "race on save" }] }));
    expect(out).toContain("Codex found 2 issue(s)");
    expect(out).toContain("a.ts:3");
    expect(out).toContain("Fixed · the test failed before the fix");
    expect(out).toContain("The kept test differs from the reviewer&#x27;s");
    expect(out).toContain("Not checked");
    expect(out).toContain('aria-label="Right"');
    expect(out).toContain('aria-label="Wrong"');
  });

  it("no Right / Wrong while the agent is still fixing; the consent question names the company", () => {
    expect(html(line({ phase: "fixing", findings: [BUG] }))).not.toContain('aria-label="Wrong"');
    const ask = html(line({ phase: "done", reviewer: "claude", cross: false, fallback: "no_consent", findings: [] }), { onConsent: () => {} });
    expect(ask).toContain("Let Codex (OpenAI) review your code?");
    expect(ask).toContain("A new Claude session reviewed: other companies");
  });

  it("skipped card says why", () => {
    expect(html(line({ phase: "skipped", reason: "no_git", reviewer: undefined }))).toContain("not a git repo");
  });
});

describe("prefs for automatic review", () => {
  it("defaults to 'large' with no consent; keeps only valid values", () => {
    expect(DEFAULT_PREFS.autoReview).toBe("large");
    expect(normalizePrefs({ autoReview: "sometimes", reviewConsent: { codex: true, gemini: true, claude: "yes" } })).toMatchObject({ autoReview: "large", reviewConsent: { codex: true } });
    expect(consentedClis(normalizePrefs({ reviewConsent: { codex: true, claude: false } }))).toEqual(["codex"]);
  });
});
