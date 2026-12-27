import { useEffect, useRef, useState } from "react";
import { MessageCircleQuestion } from "lucide-react";
import { focusWhenFree } from "../cardFocus";
import { useT } from "../i18n";
import type { Question } from "../types";

/** A question the agent is waiting on (TS core `question` event, protocol 0.1.22). */
export type QuestionReq = { session_id: string; request_id: string; questions: Question[] };

/** Per question: chosen option labels and the "Other" text. */
type Pick = { labels: string[]; other: string };

/**
 * Answers sent with `session.answer`: question text → label, labels joined with ", " when several,
 * or the typed "Other" text. A question without any answer is left out (null when none has one).
 */
export function questionAnswers(questions: Question[], picks: Pick[]): Record<string, string> | null {
  const out: Record<string, string> = {};
  questions.forEach((q, i) => {
    const p = picks[i];
    if (!p) return;
    const parts = [...p.labels];
    if (p.other.trim()) parts.push(p.other.trim());
    if (parts.length) out[q.question] = parts.join(", ");
  });
  return Object.keys(out).length ? out : null;
}

/** Options as shown: the recommended one first, the rest in the AI's order. */
export function shownOptions<T extends { recommended?: boolean }>(options: T[]): T[] {
  return [...options.filter((o) => o.recommended), ...options.filter((o) => !o.recommended)];
}

/** Every question has an answer: Send goes through. */
export function questionsComplete(questions: Question[], picks: Pick[]): boolean {
  return questions.every((_, i) => Boolean(picks[i] && (picks[i]!.labels.length || picks[i]!.other.trim())));
}

/**
 * Question card docked above the composer, where the permission card sits (docs/frontend/chat.md
 * "Thẻ câu hỏi"). Claude's `AskUserQuestion`: one group per question, option buttons (one choice, or
 * several when `multiSelect`), an "Other" field, Send and Skip. The recommended option (protocol
 * 0.1.24) is listed first with a badge but is never preselected: the user always picks. Send always
 * looks like the main button; pressed before every question has an answer it says so and moves focus
 * to the first unanswered question instead of sending.
 */
export function QuestionCard(props: { req: QuestionReq; /** Name of the AI that asks. */ ai: string; busy: boolean; error: boolean; onSend: (answers: Record<string, string>) => void; onSkip: () => void }) {
  const t = useT();
  const { questions } = props.req;
  const [picks, setPicks] = useState<Pick[]>(() => questions.map(() => ({ labels: [], other: "" })));
  const [nudge, setNudge] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setPicks(questions.map(() => ({ labels: [], other: "" })));
    setNudge(false);
    return focusWhenFree(() => box.current?.focus());
  }, [props.req.request_id]);

  const choose = (qi: number, label: string) =>
    setPicks((all) =>
      all.map((p, i) => {
        if (i !== qi) return p;
        if (questions[qi]!.multiSelect) return { ...p, labels: p.labels.includes(label) ? p.labels.filter((l) => l !== label) : [...p.labels, label] };
        return { labels: p.labels[0] === label ? [] : [label], other: "" };
      }),
    );
  const setOther = (qi: number, other: string) =>
    setPicks((all) => all.map((p, i) => (i !== qi ? p : { labels: questions[qi]!.multiSelect ? p.labels : [], other })));

  const complete = questionsComplete(questions, picks);
  const send = () => {
    if (props.busy) return;
    const a = questionAnswers(questions, picks);
    if (a && complete) return props.onSend(a);
    setNudge(true);
    const first = questions.findIndex((_, i) => !questionsComplete([questions[i]!], [picks[i]!]));
    box.current?.querySelectorAll<HTMLElement>(".q-group")[first]?.querySelector<HTMLElement>(".q-option")?.focus();
  };

  return (
    <div
      ref={box}
      tabIndex={-1}
      className="perm-card q-card"
      role="dialog"
      aria-label={t("question.cardLabel", { ai: props.ai })}
      onKeyDown={(e) => {
        if (e.repeat && (e.key === "Escape" || e.key === "Enter")) return; // held down since it closed a dialog
        if (e.key === "Escape") {
          e.preventDefault();
          if (!props.busy) props.onSkip();
        } else if (e.key === "Enter" && !e.shiftKey && (e.target as HTMLElement).tagName !== "BUTTON") {
          e.preventDefault();
          send();
        }
      }}
    >
      <header className="perm-head">
        <MessageCircleQuestion size={15} className="perm-icon" aria-hidden />
        <h4>{questions.length > 1 ? t("question.titleMany", { ai: props.ai, n: questions.length }) : t("question.title", { ai: props.ai })}</h4>
      </header>
      <div className="perm-main q-main">
        {questions.map((q, qi) => {
          const p = picks[qi] ?? { labels: [], other: "" };
          return (
            <fieldset key={`${qi}-${q.question}`} className="q-group">
              <legend>
                {q.header ? <span className="q-chip">{q.header}</span> : null}
                <span className="q-text">{q.question}</span>
                {q.multiSelect ? <span className="q-hint">{t("question.many")}</span> : null}
              </legend>
              <div className="q-options" role={q.multiSelect ? "group" : "radiogroup"}>
                {shownOptions(q.options).map((o) => {
                  const on = p.labels.includes(o.label);
                  return (
                    <button
                      key={o.label}
                      type="button"
                      role={q.multiSelect ? "checkbox" : "radio"}
                      aria-checked={on}
                      className={`q-option${o.recommended ? " q-rec" : ""}${on ? " q-on" : ""}`}
                      disabled={props.busy}
                      onClick={() => choose(qi, o.label)}
                    >
                      <span className={q.multiSelect ? "q-box" : "q-dot"} aria-hidden />
                      <span className="q-label">
                        {o.label}
                        {o.recommended ? <span className="q-rec-badge">{t("question.recommended")}</span> : null}
                      </span>
                      {o.description ? <span className="q-desc">{o.description}</span> : null}
                    </button>
                  );
                })}
              </div>
              <input
                className="q-other"
                type="text"
                value={p.other}
                disabled={props.busy}
                placeholder={t("question.other")}
                aria-label={t("question.other")}
                onChange={(e) => setOther(qi, e.target.value)}
              />
            </fieldset>
          );
        })}
        {props.error ? (
          <p className="perm-error" role="alert">
            {t("question.error")}
          </p>
        ) : null}
      </div>
      <footer className="perm-foot">
        <button type="button" className="perm-btn perm-allow" disabled={props.busy} aria-disabled={!complete || undefined} onClick={send}>
          {t("question.send")}
          <kbd>Enter</kbd>
        </button>
        <button type="button" className="perm-btn perm-ghost" disabled={props.busy} onClick={props.onSkip}>
          {t("question.skip")}
          <kbd>Esc</kbd>
        </button>
        {nudge && !complete ? (
          <span className="q-nudge" role="status">
            {t("question.pickFirst")}
          </span>
        ) : null}
      </footer>
    </div>
  );
}
