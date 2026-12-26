import { Check, ChevronDown, Circle, CircleDashed } from "lucide-react";
import { useT } from "../i18n";
import type { RunPhase } from "../runStatus";
import type { StepsLine } from "../steps";
import { RunIndicator } from "./RunIndicator";

/** Icon of the step the AI is on; `phase` null = its turn is over. */
function CurrentIcon({ phase }: { phase: RunPhase | null }) {
  if (phase === "working") return <span className="steps-ring" aria-hidden="true" />;
  if (phase === "awaiting_permission" || phase === "awaiting_answer") return <RunIndicator phase={phase} />;
  return <Circle size={14} aria-hidden="true" />;
}

/**
 * The steps the AI works through (T-348, docs/frontend/status.md → Danh sách bước), at the end of its turn. What is done is what the
 * AI said, so a list that was not finished stays as it was last told. A finished one folds into a line once the turn is over.
 */
export function StepsCard({ line, phase }: { line: StepsLine; phase: RunPhase | null }) {
  const t = useT();
  const total = line.steps.length;
  const state = (i: number) => (i < line.current ? "done" : i === line.current ? "now" : "next");
  const said = { done: t("steps.done"), now: t(phase === "awaiting_permission" ? "run.waiting" : phase === "awaiting_answer" ? "history.waitingQuestion" : phase ? "steps.now" : "steps.unfinished"), next: t("steps.next") };
  const list = (
    <ol className="steps-list">
      {line.steps.map((step, i) => {
        const is = state(i);
        return (
          <li key={i} className={`steps-row ${is}`} aria-current={is === "now" && phase ? "step" : undefined}>
            <span className="steps-icon" role="img" aria-label={said[is]}>
              {is === "done" ? <Check size={10} strokeWidth={3} aria-hidden="true" /> : is === "now" ? <CurrentIcon phase={phase} /> : <CircleDashed size={14} aria-hidden="true" />}
            </span>
            <span>{step}</span>
          </li>
        );
      })}
    </ol>
  );
  if (!phase && line.current >= total) {
    return (
      <details className="steps-card folded" aria-label={t("steps.label")}>
        <summary>
          <span className="steps-row done">
            <span className="steps-icon">
              <Check size={10} strokeWidth={3} aria-hidden="true" />
            </span>
            <span>{t(total === 1 ? "steps.all1" : "steps.all", { n: total })}</span>
          </span>
          <ChevronDown size={14} className="steps-chev" aria-hidden="true" />
        </summary>
        {list}
      </details>
    );
  }
  return (
    <section className="steps-card" aria-label={t("steps.label")}>
      {list}
      {phase ? null : <p className="steps-last">{t("steps.last", { n: line.current + 1, total })}</p>}
    </section>
  );
}
