import { CircleAlert, CircleCheck, Loader, Plus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { effortOptions } from "../../effort";
import { useT, type T } from "../../i18n";
import { CRITERION_MAX, GOAL_MAX, JOB_CLIS, jobAi, MAX_CRITERIA } from "../../jobs";
import { latestOnly } from "../../latestOnly";
import type { JobCheckResult, JobCli, JobProblem, ModelInfo } from "../../types";
import type { ConfirmRequest } from "../ConfirmDialog";
import { SandboxFix, SandboxProgress, sentence } from "./SandboxSetup";
import { EMPTY_DRAFT, errorText, type JobDraft, type JobsState } from "./useJobs";

/** The core's sentence as one, plus what to do where neither it nor a button says it. */
const problemText = (p: JobProblem, t: T): string => `${sentence(p.message)}${p.code === "sandbox_missing" ? ` ${t(p.fix ? "sandbox.once" : "sandbox.noProgram")}` : ""}`;

/** Can a job with this AI start in this folder: asked when the form opens, when the window comes back, and again while another job ends. */
function useCheck(workspace: string, cli: JobCli, refused: boolean, setup: boolean) {
  const [state, setState] = useState<{ res?: JobCheckResult; error?: string }>({});
  const gate = useRef(latestOnly());
  const ask = useCallback(() => {
    const newest = gate.current.begin();
    window.silence.rpc("job.check", { workspace, cli }).then(
      (r) => newest() && setState({ res: r as JobCheckResult }),
      (e: unknown) => newest() && setState({ error: errorText(e) }),
    );
  }, [workspace, cli]);
  useEffect(() => {
    setState({});
    ask();
    const g = gate.current;
    window.addEventListener("focus", ask);
    return () => {
      g.cancel();
      window.removeEventListener("focus", ask);
    };
  }, [ask]);
  useEffect(() => {
    if (refused) ask();
  }, [refused, ask]);
  // The sandbox was seen to: what was wrong before is not to be read meanwhile.
  const was = useRef(setup);
  useEffect(() => {
    if (was.current && !setup) {
      setState({});
      ask();
    }
    was.current = setup;
  }, [setup, ask]);
  const waiting = state.res?.problems.some((p) => p.code === "busy") ?? false;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(ask, 5000);
    return () => clearInterval(timer);
  }, [waiting, ask]);
  return { ...state, ask };
}

export function JobForm(props: { workspace: string; wsName: string; state: JobsState; models: Partial<Record<JobCli, ModelInfo[]>>; onModels: (cli: JobCli) => void; confirm: (r: ConfirmRequest) => Promise<boolean>; onOpenWorkspace: () => void }) {
  const t = useT();
  const { workspace } = props;
  if (!workspace)
    return (
      <div className="job-empty">
        <p>{t("jobs.form.noFolder")}</p>
        <button type="button" className="btn-solid" onClick={props.onOpenWorkspace}>
          {t("common.openWorkspace")}
        </button>
      </div>
    );
  // Another folder is another form: its own draft, its own check.
  return <Form key={workspace} {...props} />;
}

function Form(props: { workspace: string; wsName: string; state: JobsState; models: Partial<Record<JobCli, ModelInfo[]>>; onModels: (cli: JobCli) => void; confirm: (r: ConfirmRequest) => Promise<boolean> }) {
  const t = useT();
  const { workspace, state } = props;
  const d = state.drafts[workspace] ?? EMPTY_DRAFT;
  const set = (more: Partial<JobDraft>) => state.setDraft(workspace, { ...d, ...more });
  const mine = state.start?.workspace === workspace ? state.start : null;
  const busy = state.start?.busy ?? false;
  const { sandbox } = state;
  const { res, error, ask } = useCheck(workspace, d.cli, Boolean(mine?.error), sandbox.now !== null);
  const list = useRef<HTMLOListElement>(null);
  const { onModels } = props;
  useEffect(() => onModels(d.cli), [d.cli]); // eslint-disable-line react-hooks/exhaustive-deps
  const models = (props.models[d.cli] ?? []).filter((m) => m.available !== false && m.id !== "default" && m.id !== "auto");
  const efforts = effortOptions(d.model || "auto", models);
  const filled = d.goal.trim() !== "" && d.criteria.some((c) => c.trim());
  const can = filled && !busy && res?.ready === true;
  const criterion = (i: number, text: string) => set({ criteria: d.criteria.map((c, k) => (k === i ? text : c)) });
  const add = () => {
    set({ criteria: [...d.criteria, ""] });
    requestAnimationFrame(() => list.current?.querySelector<HTMLInputElement>("li:last-child input")?.focus());
  };

  return (
    <form
      className="job-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (can) void state.give(workspace, d);
      }}
    >
      <p className="muted job-intro">{t("jobs.intro")}</p>
      <div className="job-project">
        <span className="job-label">{t("jobs.form.project")}</span>
        <strong>{props.wsName}</strong> <code>{workspace}</code>
      </div>
      {/* Above the check, which depends on it. */}
      <div className="job-pick">
        <label>
          <span className="job-label">{t("jobs.form.ai")}</span>
          <select value={d.cli} disabled={busy} onChange={(e) => set({ cli: e.target.value as JobCli, model: "", effort: "auto" })}>
            {JOB_CLIS.map((cli) => (
              <option key={cli} value={cli}>
                {jobAi({ cli })}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="job-ready" aria-live="polite">
        {sandbox.now ? (
          <SandboxProgress key={sandbox.now.started_at} now={sandbox.now} sandbox={sandbox} />
        ) : error ? (
          <p className="job-note bad">
            <CircleAlert size={14} aria-hidden />
            <span>
              {t("jobs.form.checkFailed", { error })}{" "}
              <button type="button" className="link-btn" onClick={ask}>
                {t("jobs.retry")}
              </button>
            </span>
          </p>
        ) : !res ? (
          <p className="job-note">
            <Loader size={14} className="job-spin" aria-hidden />
            <span>{t("jobs.form.checking")}</span>
          </p>
        ) : (
          <>
            {res.ready ? (
              <p className="job-note ok">
                <CircleCheck size={14} aria-hidden />
                <span>{t("jobs.form.ready")}</span>
              </p>
            ) : busy ? null : (
              <div className="job-note bad">
                <CircleAlert size={14} aria-hidden />
                <div>
                  <strong>{t("jobs.form.notReady")}</strong>
                  <ul>
                    {res.problems.map((p, i) => (
                      <li key={i}>
                        {problemText(p, t)}
                        <SandboxFix problem={p} cli={d.cli} sandbox={sandbox} confirm={props.confirm} />
                      </li>
                    ))}
                  </ul>
                  {res.job && state.jobs?.some((j) => j.id === res.job) ? (
                    <button type="button" className="link-btn" onClick={() => state.select(res.job!)}>
                      {t("jobs.form.openRunning")}
                    </button>
                  ) : null}
                </div>
              </div>
            )}
            {res.uncommitted > 0 ? <p className="job-note warn"><CircleAlert size={14} aria-hidden /><span>{t("jobs.form.uncommitted", { n: res.uncommitted })}</span></p> : null}
            {res.ready && res.checks === "none" ? <p className="job-note warn"><CircleAlert size={14} aria-hidden /><span>{t("jobs.form.noChecks")}</span></p> : null}
          </>
        )}
      </div>
      <label className="job-field">
        <span className="job-label">{t("jobs.form.goal")}</span>
        <textarea rows={6} value={d.goal} maxLength={GOAL_MAX} disabled={busy} placeholder={t("jobs.form.goalHint")} onChange={(e) => set({ goal: e.target.value })} />
      </label>
      <fieldset className="job-field" disabled={busy}>
        <legend className="job-label">{t("jobs.form.criteria")}</legend>
        <ol ref={list} className="job-criteria-edit">
          {d.criteria.map((c, i) => (
            <li key={i}>
              <input
                type="text"
                value={c}
                maxLength={CRITERION_MAX}
                aria-label={t("jobs.form.criterion", { n: i + 1 })}
                placeholder={i === 0 ? t("jobs.form.criterionHint") : undefined}
                onChange={(e) => criterion(i, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault(); // not the whole form: that gives the job
                  if (c.trim() && i === d.criteria.length - 1 && d.criteria.length < MAX_CRITERIA) add();
                }}
              />
              {d.criteria.length > 1 ? (
                <button type="button" className="icon-btn" aria-label={t("jobs.form.remove", { n: i + 1 })} title={t("jobs.form.remove", { n: i + 1 })} onClick={() => set({ criteria: d.criteria.filter((_, k) => k !== i) })}>
                  <X size={14} aria-hidden />
                </button>
              ) : null}
            </li>
          ))}
        </ol>
        {d.criteria.length < MAX_CRITERIA ? (
          <button type="button" className="job-plain-btn" onClick={add}>
            <Plus size={14} aria-hidden /> {t("jobs.form.add")}
          </button>
        ) : null}
      </fieldset>
      <div className="job-pick">
        <label>
          <span className="job-label">{t("jobs.form.model")}</span>
          <select value={d.model} disabled={busy} onChange={(e) => set({ model: e.target.value, effort: "auto" })}>
            <option value="">{t("jobs.form.default")}</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label || m.id}
              </option>
            ))}
          </select>
        </label>
        {efforts.length ? (
          <label>
            <span className="job-label">{t("jobs.form.effort")}</span>
            <select value={d.effort} disabled={busy} onChange={(e) => set({ effort: e.target.value })}>
              <option value="auto">{t("jobs.form.default")}</option>
              {efforts.map((x) => (
                <option key={x} value={x}>
                  {t(`effort.${x}`)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {mine?.error ? <p className="job-note bad" role="alert"><CircleAlert size={14} aria-hidden /><span>{t("jobs.form.startFailed", { error: mine.error })}</span></p> : null}
      <div className="job-form-end">
        <span className="muted">{busy ? t("jobs.form.startingHint") : t("jobs.form.awake")}</span>
        <button type="submit" className="btn-solid" disabled={!can}>
          {t(busy ? "jobs.form.starting" : "jobs.form.start")}
        </button>
      </div>
    </form>
  );
}
