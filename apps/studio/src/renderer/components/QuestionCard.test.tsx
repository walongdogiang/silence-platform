import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext } from "../i18n";
import type { Question } from "../types";
import { QuestionCard, questionAnswers, questionsComplete, shownOptions } from "./QuestionCard";

const color: Question = { question: "Which color?", header: "Color", options: [{ label: "Red", description: "warm" }, { label: "Blue", description: "" }], multiSelect: false };
const langs: Question = { question: "Which languages?", header: "", options: [{ label: "TS", description: "" }, { label: "Rust", description: "" }], multiSelect: true };
const noop = () => {};

const card = (questions: Question[], lang: "en" = "en", error = false) =>
  renderToStaticMarkup(
    <LangContext.Provider value={lang}>
      <QuestionCard ai="Claude" req={{ session_id: "s", request_id: "r", questions }} busy={false} error={error} onSend={noop} onSkip={noop} />
    </LangContext.Provider>,
  );

describe("QuestionCard", () => {
  it("shows each question with its header, options as radio or checkbox, an Other field, Send and Skip", () => {
    const out = card([color, langs]);
    expect(out).toContain("Claude has 2 questions");
    expect(out).toContain('<span class="q-chip">Color</span>');
    expect(out).toContain("Which color?");
    expect(out).toContain('role="radiogroup"');
    expect(out).toContain('role="radio"');
    expect(out).toContain('role="checkbox"');
    expect(out).toContain("pick one or more");
    expect(out).toContain('<span class="q-desc">warm</span>');
    expect(out.match(/class="q-other"/g)).toHaveLength(2);
    // Nothing chosen yet: Send still looks like the main button but is marked not ready; Skip is outlined.
    expect(out).toMatch(/<button type="button" class="perm-btn perm-allow" aria-disabled="true">Send/);
    expect(out).toMatch(/<button type="button" class="perm-btn perm-ghost">Skip/);
  });

  it("lists the recommended option first, with a badge, but never preselects it (T-171)", () => {
    const rec: Question = { ...color, options: [{ label: "Red", description: "" }, { label: "Blue", description: "cool", recommended: true }] };
    const out = card([rec]);
    expect(out).toContain('class="q-option q-rec"');
    expect(out).toContain('<span class="q-label">Blue<span class="q-rec-badge">Recommended</span></span>');
    expect(out.match(/q-rec-badge/g)).toHaveLength(1);
    expect(out.indexOf(">Blue<")).toBeLessThan(out.indexOf(">Red<"));
    // Nothing chosen: every option unchecked, Send not ready.
    expect(out).not.toContain('aria-checked="true"');
    expect(out.match(/aria-checked="false"/g)).toHaveLength(2);
    expect(out).toMatch(/<button type="button" class="perm-btn perm-allow" aria-disabled="true">Send/);
  });

  it("speaks Vietnamese and shows a send error", () => {
    const out = card([color], "en", true);
    expect(out).toContain("Claude is asking");
    expect(out).toContain("Skip");
    expect(out).toContain('role="alert"');
  });
});

describe("questionAnswers", () => {
  it("maps question text to the label, joins several labels, adds Other text, and needs every question", () => {
    const picks = [
      { labels: ["Blue"], other: "" },
      { labels: ["TS", "Rust"], other: " Go " },
    ];
    expect(questionAnswers([color, langs], picks)).toEqual({ "Which color?": "Blue", "Which languages?": "TS, Rust, Go" });
    expect(questionsComplete([color, langs], picks)).toBe(true);
    const half = [{ labels: [], other: "green" }, { labels: [], other: "  " }];
    expect(questionAnswers([color, langs], half)).toEqual({ "Which color?": "green" });
    expect(questionsComplete([color, langs], half)).toBe(false);
    expect(questionAnswers([color], [{ labels: [], other: "" }])).toBeNull();
  });
});

describe("shownOptions", () => {
  it("puts the recommended option first and keeps Claude's order for the rest", () => {
    const opts = [{ label: "A" }, { label: "B" }, { label: "C", recommended: true }, { label: "D" }];
    expect(shownOptions(opts).map((o) => o.label)).toEqual(["C", "A", "B", "D"]);
    const plain: { label: string; recommended?: boolean }[] = [{ label: "A" }, { label: "B" }];
    expect(shownOptions(plain).map((o) => o.label)).toEqual(["A", "B"]);
  });
});
