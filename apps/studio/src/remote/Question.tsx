// A question of the AI (`AskUserQuestion`) on the phone: the whole form in the chat, one tap on the home screen when that is enough.
import { useState } from "react";
import { questionAnswers, shownOptions } from "../renderer/components/QuestionCard";
import type { Question } from "../renderer/types";
import type { QuestionReq } from "./chatState";
import { errorText } from "./jobErrors";
import { AskIcon } from "./marks";

type Answers = Record<string, string>;
const LOCKED = "Something that looks like a secret is hidden here. Answer this one on the computer.";

/** One tap answers it: a single question with a few choices, nothing hidden in it. */
export const quick = (req: QuestionReq): Question | null => {
  const q = req.questions[0];
  return req.questions.length === 1 && q && !q.multiSelect && !req.locked && q.options.length <= 4 ? q : null;
};

export function QuestionForm({ req, off, onAnswer }: { req: QuestionReq; /** Only to read: messages from the phone are off. */ off: boolean; onAnswer: (answers: Answers | null) => Promise<unknown> }) {
  const [picks, setPicks] = useState(() => req.questions.map(() => ({ labels: [] as string[], other: "" })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const no = off || req.locked === true;
  const toggle = (qi: number, q: Question, label: string) =>
    setPicks((ps) =>
      ps.map((p, i) => (i !== qi ? p : { ...p, labels: q.multiSelect ? (p.labels.includes(label) ? p.labels.filter((x) => x !== label) : [...p.labels, label]) : [label] })),
    );
  const submit = async (answers: Answers | null) => {
    setBusy(true);
    setError("");
    await onAnswer(answers).catch((e: unknown) => setError(errorText(e)));
    setBusy(false);
  };
  const answers = questionAnswers(req.questions, picks);
  return (
    <section className="card ask">
      <AskIcon />
      <div>
        {req.questions.map((q, qi) => (
          <div key={qi} className="q">
            <h3>{q.question}</h3>
            <div className="actions">
              {shownOptions(q.options).map((o) => (
                <button key={o.label} disabled={no} aria-pressed={picks[qi]!.labels.includes(o.label)} onClick={() => toggle(qi, q, o.label)} title={o.description}>
                  {o.label}
                </button>
              ))}
            </div>
            <input disabled={no} value={picks[qi]!.other} onChange={(e) => setPicks((ps) => ps.map((p, i) => (i === qi ? { ...p, other: e.target.value } : p)))} placeholder="Other" />
          </div>
        ))}
        {req.locked && <p className="muted">{LOCKED}</p>}
        {error && (
          <p className="err" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button className="primary" disabled={no || busy || !answers} onClick={() => void submit(answers)}>
            Send answer
          </button>
          <button disabled={no || busy} onClick={() => void submit(null)}>
            Skip
          </button>
        </div>
      </div>
    </section>
  );
}
