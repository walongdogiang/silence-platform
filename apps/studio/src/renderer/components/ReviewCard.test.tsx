import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext, translator } from "../i18n";
import type { ChatLine } from "../models";
import { DEFAULT_PREFS, normalizePrefs } from "../prefs";
import { mergeReview, reviewerLines, reviewReason, reviewTitle, type ReviewLine } from "../reviewView";
import { ReviewCard } from "./ReviewCard";

const en = translator("en");
const line = (o: Partial<ReviewLine> = {}): ReviewLine => ({ kind: "review", id: "r1", phase: "done", reviewer: "codex", cross: true, ...o });
const html = (l: ReviewLine) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <ReviewCard line={l} sessionId="s1" />
    </LangContext.Provider>,
  );
const CODEX = { cli: "codex", model: "gpt-5.5" };
const AGY = { cli: "agy", model: "gemini-3" };
/** A card of the T-133 core: `reviewers`, no single `reviewer`. */
const multi = (o: Partial<ReviewLine> = {}): ReviewLine => ({ kind: "review", id: "r1", phase: "done", ...o });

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

describe("what the reviewers were not allowed to read (T-416)", () => {
  it("is said on the card, also once the fixes are in or when the review failed, and not when there was nothing", () => {
    const clean = html(multi({ reviewers: [{ ...CODEX, phase: "done", findings: 0 }], findings: [], refused: true }));
    expect(clean).toContain("found no issues");
    expect(clean).toContain("Some things could not be checked");
    const [card] = mergeReview(mergeReview([], multi({ phase: "fixing", refused: true })), multi({ findings: [BUG], refused: undefined }));
    expect(html(card as ReviewLine)).toContain("Some things could not be checked");
    expect(html(multi({ phase: "failed", reason: "timeout", refused: true }))).toContain("Some things could not be checked");
    expect(html(multi({ findings: [] }))).not.toContain("could not be checked");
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
    // T-173: why a side AI could not run.
    expect(reviewReason("not_installed", en)).toBe("this AI is not installed");
    expect(reviewReason("login", en)).toBe("this AI is not logged in");
  });

  it("one reviewer is named with its model; several are counted, each with its own line", () => {
    expect(reviewTitle(multi({ phase: "running", reviewers: [{ ...CODEX, phase: "running" }] }), en)).toBe("Codex · gpt-5.5 is reviewing this turn's changes…");
    expect(reviewerLines(multi({ reviewers: [{ ...CODEX, phase: "done", findings: 1 }] }), en)).toEqual([]);
    const two = multi({
      findings: [BUG],
      reviewers: [
        { ...CODEX, phase: "done", findings: 1 },
        { ...AGY, phase: "failed", reason: "quota" },
      ],
    });
    expect(reviewTitle(two, en)).toBe("2 AIs found 1 issue(s)");
    expect(reviewerLines(two, en).map((r) => `${r.name}: ${r.text}`)).toEqual(["Codex · gpt-5.5: 1 issue(s)", "Antigravity · gemini-3: failed: it is out of quota"]);
    // A skipped reviewer does not count as one that reviewed.
    const skipped = multi({ reviewers: [{ ...CODEX, phase: "done", findings: 0 }, { ...AGY, phase: "skipped", reason: "daily_limit" }] });
    expect(reviewTitle(skipped, en)).toBe("Codex · gpt-5.5 found no issues");
    expect(reviewerLines(skipped, en)[1]!.text).toBe("skipped: today's limit of automatic reviews is reached");
    expect(reviewTitle(multi({ phase: "failed", reviewers: [{ ...CODEX, phase: "failed", reason: "x" }, { ...AGY, phase: "failed", reason: "y" }] }), en)).toBe("No reviewer could finish the review");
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
    expect(out).toContain("</svg> Right</button>");
    expect(out).toContain("</svg> Wrong</button>");
  });

  it("no Right / Wrong while the agent is still fixing; an old card still says why the same AI reviewed", () => {
    expect(html(line({ phase: "fixing", findings: [BUG] }))).not.toContain("Wrong</button>");
    const old = html(line({ phase: "done", reviewer: "claude", cross: false, fallback: "no_consent", findings: [] }));
    expect(old).toContain("A new Claude session reviewed: other companies");
    expect(old).not.toContain("review-consent");
  });

  it("several reviewers: a line each, and each finding says who found it", () => {
    const out = html(
      multi({
        findings: [{ ...BUG, by: CODEX }, { n: 2, level: "risk", file: "b.ts", scenario: "race", by: AGY }],
        reviewers: [
          { ...CODEX, phase: "done", findings: 1 },
          { ...AGY, phase: "done", findings: 1, raw: "free text" },
        ],
      }),
    );
    expect(out).toContain("2 AIs found 2 issue(s)");
    expect(out).toContain("by Codex · gpt-5.5");
    expect(out).toContain("by Antigravity · gemini-3");
    expect(out).toContain("Reviewer&#x27;s answer · Antigravity · gemini-3");
  });

  it("skipped card says why", () => {
    expect(html(line({ phase: "skipped", reason: "no_git", reviewer: undefined }))).toContain("not a git repo");
  });
});

describe("prefs for automatic review", () => {
  it("defaults to 'large' and no reviewers for new chats; an old 'off' reads as 'large'; the old consent is dropped", () => {
    expect(DEFAULT_PREFS.autoReview).toBe("large");
    expect(DEFAULT_PREFS.newChatReviewers).toEqual([]);
    const p = normalizePrefs({ autoReview: "off", reviewConsent: { codex: true }, newChatReviewers: [{ cli: "codex", model: "gpt-5.5" }, { cli: "codex", model: "auto" }] });
    expect(p).toMatchObject({ autoReview: "large", newChatReviewers: [{ cli: "codex", model: "gpt-5.5" }] });
    expect(p).not.toHaveProperty("reviewConsent");
    expect(normalizePrefs({ autoReview: "every" }).autoReview).toBe("every");
  });
});
