// The steps the AI works through (T-348), while its turn runs: `3/5 · the step` in one line, which opens to the whole list (T-327.7).
import { Check, ChevronRight, CircleDashed } from "lucide-react";
import { type StepList, stepText } from "./chatState";
import { t } from "./i18n";
import { Dot } from "./marks";

const SAID = { done: "plan.done", now: "plan.now", next: "plan.next" } as const;

/** `now`: what it does at this moment, for the open list. */
export function Steps({ list, now }: { list: StepList; now: string }) {
  return (
    <details className="steps plan">
      <summary>
        <Dot kind="run" />
        <span role="status">{stepText({ current: list.current, total: list.steps.length, text: list.steps[list.current] ?? now })}</span>
        <ChevronRight size={16} aria-hidden />
      </summary>
      <ol>
        {list.steps.map((step, i) => {
          const is = i < list.current ? "done" : i === list.current ? "now" : "next";
          return (
            <li key={i} className={is} aria-current={is === "now" ? "step" : undefined}>
              <span className="mark" role="img" aria-label={t(SAID[is])}>
                {is === "done" ? <Check size={16} aria-hidden /> : is === "now" ? <span className="dot-run" /> : <CircleDashed size={16} aria-hidden />}
              </span>
              <span>{step}</span>
            </li>
          );
        })}
      </ol>
      {list.current < list.steps.length && <p className="tool">{now}</p>}
    </details>
  );
}
