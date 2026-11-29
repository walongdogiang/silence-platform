import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext } from "../i18n";
import type { Question } from "../types";
import { QuestionCard, questionAnswers, questionsComplete } from "./QuestionCard";

const color: Question = { question: "Which color?", header: "Color", options: [{ label: "Red", description: "warm" }, { label: "Blue", description: "" }], multiSelect: false };
const langs: Question = { question: "Which languages?", header: "", options: [{ label: "TS", description: "" }, { label: "Rust", description: "" }], multiSelect: true };
const noop = () => {};

const card = (questions: Question[], lang: "en" | "vi" = "en", error = false) =>
  renderToStaticMarkup(
    <LangContext.Provider value={lang}>
      <QuestionCard req={{ session_id: "s", request_id: "r", questions }} busy={false} error={error} onSend={noop} onSkip={noop} />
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
    // Nothing chosen yet: Send is disabled, Skip is not.
    expect(out).toMatch(/<button type="button" class="perm-btn perm-allow" disabled="">Send/);
    expect(out).toMatch(/<button type="button" class="perm-btn perm-ghost">Skip/);
  });

  it("speaks Vietnamese and shows a send error", () => {
    const out = card([color], "vi", true);
    expect(out).toContain("Claude hỏi");
    expect(out).toContain("Bỏ qua");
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
