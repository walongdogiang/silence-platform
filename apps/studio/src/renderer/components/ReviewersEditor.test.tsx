// Reviewers editor (T-133): each row an AI with one of its models (no "Default"), add up to 3.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext } from "../i18n";
import type { ReviewerPick } from "../types";
import { ReviewersEditor } from "./ReviewersEditor";

const html = (value: ReviewerPick[]) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <ReviewersEditor value={value} onChange={() => {}} writer="claude" />
    </LangContext.Provider>,
  );

describe("ReviewersEditor", () => {
  it("empty: says turns are not reviewed and offers to add one", () => {
    const out = html([]);
    expect(out).toContain("No reviewers: turns are not reviewed.");
    expect(out).toContain("Add reviewer");
  });

  it("a row per reviewer with its model (no Default row); full at 3", () => {
    const out = html([
      { cli: "codex", model: "gpt-5.5" },
      { cli: "agy", model: "gemini-3" },
      { cli: "claude", model: "opus", effort: "high" },
    ]);
    expect(out).toContain('aria-label="Codex model"');
    expect(out).toContain('<option value="gpt-5.5" selected="">gpt-5.5</option>');
    expect(out).toContain('aria-label="Remove agy"');
    expect(out).not.toContain(">Default<");
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*title="At most 3 reviewers"/);
  });
});
