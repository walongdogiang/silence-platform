import { CircleAlert, FileWarning, Globe, KeyRound, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "../../i18n";
import { jobDay } from "../../jobs";
import type { JobPushPlan, JobRecord } from "../../types";
import { Said } from "./parts";
import { errorText } from "./useJobs";

const sentence = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}.`;

/**
 * What goes to GitHub, before it goes (T-280.6): `job.push_check` when it opens and after every failure, `job.push` with the
 * token of the plan on the screen. The core refuses the push when the plan is another one by then. Esc / backdrop = Cancel,
 * but not in the middle of a push.
 */
export function JobPushDialog(props: { job: JobRecord; onDone: () => void; onChange: () => void; onClose: () => void }) {
  const t = useT();
  const { job, onClose, onDone, onChange } = props;
  const boxRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  const [plan, setPlan] = useState<JobPushPlan | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [looking, setLooking] = useState(true);
  const pushing = useRef(false);

  const check = useCallback(async () => {
    setPlan(null);
    setLooking(true);
    try {
      const p = (await window.silence.rpc("job.push_check", { id: job.id })) as JobPushPlan;
      if (alive.current) setPlan(p);
    } catch (e) {
      if (alive.current) setError(sentence(errorText(e)));
    }
    if (alive.current) setLooking(false);
  }, [job.id]);

  useEffect(() => {
    alive.current = true;
    void check();
    const opener = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!pushing.current) onClose();
      } else if (e.key === "Tab") {
        const els = Array.from(boxRef.current?.querySelectorAll<HTMLElement>("summary, button:not(:disabled)") ?? []);
        const [first, last] = [els[0], els.at(-1)];
        const at = document.activeElement;
        if (!first || !last || (boxRef.current?.contains(at) && at !== (e.shiftKey ? first : last))) return;
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      alive.current = false;
      window.removeEventListener("keydown", onKey, true);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [check, onClose]);

  const push = async () => {
    if (!plan?.token || pushing.current) return;
    pushing.current = true;
    setBusy(true);
    setError("");
    try {
      await window.silence.rpc("job.push", { id: job.id, token: plan.token });
      onDone();
    } catch (e) {
      onChange(); // the branch may be there now
      if (alive.current) {
        setError(sentence(errorText(e)));
        void check();
      }
    }
    pushing.current = false;
    if (alive.current) setBusy(false);
  };

  const again = () => {
    setError("");
    void check();
  };
  return (
    <div className="unsaved-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div ref={boxRef} className="unsaved-dialog delete-chat-dialog job-push" role="dialog" aria-modal="true" aria-labelledby="job-push-title">
        <h3 id="job-push-title">
          <span className="confirm-ico">
            <Upload size={16} aria-hidden />
          </span>
          {t("jobs.push.title")}
        </h3>
        {error ? (
          <Note tone="bad" icon={<CircleAlert size={14} aria-hidden />} alert>
            {error}
          </Note>
        ) : null}
        {plan ? <Plan plan={plan} job={job} /> : error && !looking ? null : <p role="status">{t(busy ? "jobs.push.doing" : "jobs.push.checking")}</p>}
        <div className="unsaved-actions">
          <button type="button" className="btn-light" ref={cancelRef} disabled={busy} onClick={onClose}>
            {t(plan && !plan.ready ? "common.close" : "common.cancel")}
          </button>
          {plan?.ready ? (
            <button type="button" className="btn-solid" disabled={busy} onClick={() => void push()}>
              {t(busy ? "jobs.push.doing" : plan.pushed ? "jobs.push.doPr" : "jobs.push.do")}
            </button>
          ) : (
            <button type="button" className="btn-light" disabled={busy || looking} onClick={again}>
              {t("jobs.push.again")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Note(props: { tone: "warn" | "bad"; icon: ReactNode; alert?: boolean; children: ReactNode }) {
  return (
    <div className={`job-note ${props.tone}`} role={props.alert ? "alert" : undefined}>
      {props.icon}
      <div>{props.children}</div>
    </div>
  );
}

function Plan({ plan, job }: { plan: JobPushPlan; job: JobRecord }) {
  const t = useT();
  return (
    <div className="job-push-plan">
      {plan.problem ? (
        <Note tone="bad" icon={plan.secrets.length ? <KeyRound size={14} aria-hidden /> : <CircleAlert size={14} aria-hidden />} alert>
          <strong>{sentence(plan.problem.message)}</strong>
          {plan.secrets.length ? (
            <>
              <ul>
                {plan.secrets.map((s, i) => (
                  <li key={i}>
                    {s.file === undefined ? (s.commit ? t("jobs.push.inMessage", { commit: s.commit.slice(0, 7) }) : t("jobs.push.inText")) : <Path file={s.file} line={s.line} commit={plan.unpushed.some((c) => c.commit === s.commit) ? s.commit : undefined} />}
                    {" · "}
                    {s.kind}
                  </li>
                ))}
              </ul>
              <p>{t("jobs.push.secretsNext")}</p>
            </>
          ) : null}
        </Note>
      ) : null}
      {plan.repo && !plan.secrets.length ? (
        <dl className="job-push-where">
          <dt>{t("jobs.push.repo")}</dt>
          <dd>
            {plan.repo}
            {plan.public ? (
              <span className="job-tag">
                <Globe size={11} aria-hidden /> {t("jobs.push.public")}
              </span>
            ) : null}
          </dd>
          {plan.branch ? (
            <>
              <dt>{t("jobs.push.branch")}</dt>
              <dd>
                <code>{plan.branch}</code>
              </dd>
              <dt>{t("jobs.push.into")}</dt>
              <dd>
                <code>{plan.base}</code>
              </dd>
            </>
          ) : null}
        </dl>
      ) : null}
      {plan.ready ? (
        <>
          {plan.pushed ? <p>{t("jobs.push.onlyPr")}</p> : null}
          {job.result?.finished === false ? <p className="job-warn-text">{t("jobs.branch.unfinished")}</p> : null}
          {plan.unpushed.length ? (
            <section className="job-push-yours" aria-label={t("jobs.push.unpushed", { n: plan.unpushed.length })}>
              <Note tone="warn" icon={<Upload size={14} aria-hidden />}>
                <strong>{t("jobs.push.unpushed", { n: plan.unpushed.length })}</strong>
                <ul>
                  {plan.unpushed.map((c) => (
                    <li key={c.commit}>
                      <code>{c.commit.slice(0, 7)}</code> <Said text={c.title} /> <span className="muted">{jobDay(c.date)}</span>
                    </li>
                  ))}
                </ul>
              </Note>
            </section>
          ) : null}
          {plan.runs.length ? (
            <section aria-label={t("jobs.push.runs", { n: plan.runs.length })}>
              <Note tone="warn" icon={<FileWarning size={14} aria-hidden />}>
                <strong>{t("jobs.push.runs", { n: plan.runs.length })}</strong>
                <ul>
                  {plan.runs.map((f) => (
                    <li key={f}>
                      <Path file={f} />
                    </li>
                  ))}
                </ul>
              </Note>
            </section>
          ) : null}
          {plan.more ? <p>{t("jobs.push.more", { n: plan.more >= 200 ? "200+" : plan.more, base: plan.base ?? "" })}</p> : null}
          <p>{t("jobs.push.ci")}</p>
          <details className="job-fold" open={plan.public}>
            <summary>{t("jobs.push.text")}</summary>
            <div>
              <strong>
                <Said text={plan.title} />
              </strong>
              <p>
                <Said text={plan.body} />
              </p>
            </div>
          </details>
        </>
      ) : null}
    </div>
  );
}

function Path(props: { file: string; line?: number; commit?: string }) {
  return (
    <>
      <code>
        <Said text={props.file} />
        {props.line ? `:${props.line}` : ""}
      </code>
      {props.commit ? ` (${props.commit.slice(0, 7)})` : ""}
    </>
  );
}
