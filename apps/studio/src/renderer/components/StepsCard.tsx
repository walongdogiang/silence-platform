import { Check, ChevronDown } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useT } from "../i18n";
import type { RunPhase } from "../runStatus";
import { stepTime, workMs, type StepsLine } from "../steps";
import type { StepWork } from "../types";
import { RunIndicator } from "./RunIndicator";
import { StepMark } from "./StepMark";

/** Icon of the step the AI is on; `phase` null = its turn is over. */
function CurrentIcon({ phase }: { phase: RunPhase | null }) {
  if (phase === "working") return <span className="steps-ring" aria-hidden="true" />;
  if (phase === "awaiting_permission" || phase === "awaiting_answer") return <RunIndicator phase={phase} />;
  return <StepMark kind="paused" />;
}

const DoneIcon = () => (
  <span className="steps-icon">
    <Check size={10} strokeWidth={3} aria-hidden="true" />
  </span>
);

export type StepState = "done" | "now" | "next";
export const stepState = (line: StepsLine, i: number): StepState => (i < line.current ? "done" : i === line.current ? "now" : "next");

/** A step's state in words; `phase` null = its turn is over. */
export function stepSaid(t: ReturnType<typeof useT>, is: StepState, phase: RunPhase | null): string {
  if (is !== "now") return t(is === "done" ? "steps.done" : "steps.next");
  return t(phase === "awaiting_permission" ? "run.waiting" : phase === "awaiting_answer" ? "history.waitingQuestion" : phase ? "steps.now" : "steps.unfinished");
}

export function StepIcon({ is, phase, label }: { is: StepState; phase: RunPhase | null; label: string }) {
  return (
    <span className="steps-icon" role="img" aria-label={label}>
      {is === "done" ? <Check size={10} strokeWidth={3} aria-hidden="true" /> : is === "now" ? <CurrentIcon phase={phase} /> : <StepMark kind="next" />}
    </span>
  );
}

/** Now, each second while `on`. */
export function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, [on]);
  return now;
}

/** What 5ilence saw the AI do in a step: files it wrote, commands it ran and how they ended. */
function Work({ work }: { work: StepWork }) {
  const t = useT();
  return (
    <div className="steps-work">
      {work.files?.length ? <div>{t("steps.edited", { files: work.files.join(", ") })}</div> : null}
      {work.commands?.map((c, i) => (
        <div key={i}>
          {t(c.ok === undefined ? "steps.started" : "steps.ran", { command: c.text })}
          {c.ok === undefined ? null : <span className={c.ok ? "ok" : "bad"}> {t(c.ok ? "steps.ok" : "steps.failed")}</span>}
        </div>
      ))}
    </div>
  );
}

/**
 * The steps the AI works through (T-348, T-396, docs/frontend/status.md → Danh sách bước), at the end of its turn. The AI names the steps and
 * says which are done; the times and what was done in a step are what the core measured. A list that was not finished stays as it was
 * last told. A finished one folds into a line once the turn is over. `doing`: what the AI does at this moment, or after its turn what still
 * runs in the background.
 */
export function StepsCard({ line, phase, doing }: { line: StepsLine; phase: RunPhase | null; doing?: string }) {
  const t = useT();
  const total = line.steps.length;
  // No clock runs on after the turn. A core that went away never said so, and the list is saved with the chat.
  const work = (line.work ?? []).map((w) => (w && !phase ? { ...w, since: undefined } : w));
  const now = useNow(phase === "working" && work.some((w) => w?.since !== undefined));
  const all = work.reduce((ms, w) => ms + workMs(w, now), 0);
  const time = all ? stepTime(all) : "";
  const below = phase === "awaiting_permission" ? t("steps.waitApproval") : phase === "awaiting_answer" ? t("history.waitingQuestion") : phase === "stopping" ? undefined : doing;
  const list = (
    <ol className="steps-list">
      {line.steps.map((step, i) => {
        const is = stepState(line, i);
        const w = work[i];
        /** `more`: its arrow, before the time, so the times stay in one column. */
        const row = (more?: ReactNode) => (
          <>
            <StepIcon is={is} phase={phase} label={stepSaid(t, is, phase)} />
            <span className="steps-name">{step}</span>
            {more}
            {w && workMs(w, now) >= 1000 ? <span className="steps-time">{stepTime(workMs(w, now))}</span> : null}
          </>
        );
        return (
          <li key={i} className={is} aria-current={is === "now" && phase ? "step" : undefined}>
            {w?.files?.length || w?.commands?.length ? (
              <details className="steps-more">
                <summary className={`steps-row ${is}`} title={t("steps.what")}>
                  {row(<ChevronDown size={14} className="steps-chev" aria-hidden="true" />)}
                </summary>
                <Work work={w} />
              </details>
            ) : (
              <div className={`steps-row ${is}`}>{row()}</div>
            )}
            {is === "now" && below ? <div className="steps-doing">{below}</div> : null}
          </li>
        );
      })}
    </ol>
  );
  const head = (count: string) =>
    line.intro || time ? (
      <div className="steps-head">
        <b>{line.intro}</b>
        <span className="steps-time">{[count, time].filter(Boolean).join(" · ")}</span>
      </div>
    ) : null;
  if (!phase && line.current >= total) {
    return (
      <details className="steps-card folded" aria-label={t("steps.label")}>
        <summary>
          <span className="steps-row done">
            <DoneIcon />
            <span>{t(total === 1 ? "steps.all1" : "steps.all", { n: total })}</span>
          </span>
          {time ? <span className="steps-time">{time}</span> : null}
          <ChevronDown size={14} className="steps-chev" aria-hidden="true" />
        </summary>
        {line.intro ? <p className="steps-intro">{line.intro}</p> : null}
        {list}
      </details>
    );
  }
  return (
    <section className="steps-card" aria-label={t("steps.label")}>
      {head(`${Math.min(line.current + 1, total)}/${total}`)}
      {list}
      {phase ? null : <p className="steps-last">{t("steps.last", { n: line.current + 1, total })}</p>}
    </section>
  );
}
