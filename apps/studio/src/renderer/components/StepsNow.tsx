import { ChevronRight } from "lucide-react";
import { useRef, useState } from "react";
import { useT } from "../i18n";
import type { RunPhase } from "../runStatus";
import { stepTime, workMs, type StepsLine } from "../steps";
import { useFocusHandOff } from "../useFocusHandOff";
import { StepIcon, stepSaid, stepState, useNow } from "./StepsCard";

/**
 * The step the AI of the open chat is on, on top of the details column (T-388), so that it is in sight while the conversation is
 * scrolled up. One line only, as the turn's own card (`StepsCard`) says the rest; its head unfolds the others. Only while a turn runs.
 */
export function StepsNow({ line, phase, onFocusLost }: { line: StepsLine; phase: RunPhase; onFocusLost?: () => void }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const head = useRef<HTMLButtonElement>(null);
  useFocusHandOff(head, onFocusLost);
  const work = line.work ?? [];
  const now = useNow(phase === "working" && work.some((w) => w?.since !== undefined));
  const total = line.steps.length;
  /** All done, and the turn still runs: the last one stays. */
  const at = Math.min(line.current, total - 1);
  const time = (ms: number) => (ms >= 1000 ? stepTime(ms) : "");
  const count = [`${at + 1}/${total}`, time(work.reduce((ms, w) => ms + workMs(w, now), 0))].filter(Boolean).join(" · ");
  if (!total) return null;
  return (
    <section aria-label={t("steps.label")}>
      <button ref={head} type="button" className={`history-group history-group-toggle${all ? " open" : ""}`} aria-expanded={all} onClick={() => setAll(!all)}>
        <ChevronRight size={12} />
        {t("steps.label")}
        <span className="overview-brief">
          <span>{count}</span>
        </span>
      </button>
      <ol>
        {line.steps.map((step, i) => {
          if (!all && i !== at) return null;
          const is = stepState(line, i);
          return (
            <li key={i} className={`overview-row steps-row ${is}`} aria-current={is === "now" ? "step" : undefined}>
              <StepIcon is={is} phase={phase} label={stepSaid(t, is, phase)} />
              <span className="overview-name" title={step}>{step}</span>
              <span className="overview-dim keep">{time(workMs(work[i], now))}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
