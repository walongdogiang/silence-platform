// The steps the AI works through (T-348), while its turn runs: `3/5 · the step` in one line, which opens to the whole list (T-327.7).
import { Check, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { StepMark } from "../renderer/components/StepMark";
import { stepTime, workMs } from "../renderer/steps";
import { type StepList, stepText } from "./chatState";
import { t } from "./i18n";
import { Dot } from "./marks";

const SAID = { done: "plan.done", now: "plan.now", next: "plan.next" } as const;

/** `now`: what it does at this moment, for the open list. */
export function Steps({ list, now }: { list: StepList; now: string }) {
  const [at, setAt] = useState(Date.now);
  useEffect(() => {
    setAt(Date.now());
    const i = setInterval(() => setAt(Date.now()), 1000);
    return () => clearInterval(i);
  }, [list]);
  return (
    <details className="steps plan">
      <summary>
        <Dot kind="run" />
        <span role="status">{stepText({ current: list.current, total: list.steps.length, text: list.steps[list.current] ?? now })}</span>
        <ChevronRight size={16} aria-hidden />
      </summary>
      {list.intro && <p className="intro">{list.intro}</p>}
      <ol>
        {list.steps.map((step, i) => {
          const is = i < list.current ? "done" : i === list.current ? "now" : "next";
          return (
            <li key={i} className={is} aria-current={is === "now" ? "step" : undefined}>
              <span className="mark" role="img" aria-label={t(SAID[is])}>
                {is === "done" ? <Check size={16} strokeWidth={3} aria-hidden /> : is === "now" ? <span className="ring" /> : <StepMark kind="next" size={16} />}
              </span>
              <span className="name">{step}</span>
              {workMs(list.work?.[i], at) >= 1000 && <span className="time">{stepTime(workMs(list.work?.[i], at))}</span>}
              {is === "now" && <span className="tool">{now}</span>}
            </li>
          );
        })}
      </ol>
    </details>
  );
}
