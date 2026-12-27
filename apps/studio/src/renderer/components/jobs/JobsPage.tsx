import { ArrowLeft, Moon, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import { jobAi, jobTime, longTime } from "../../jobs";
import type { JobCli, ModelInfo } from "../../types";
import type { ConfirmRequest } from "../ConfirmDialog";
import { JobDetail } from "./JobDetail";
import { JobForm } from "./JobForm";
import { JobStatus, Said } from "./parts";
import type { JobsState } from "./useJobs";

/**
 * Away jobs (T-280.9, docs/frontend/jobs.md): the jobs of every project on the left, a new job or one of them on the
 * right. In a narrow window only one of the two shows.
 */
export function JobsPage(props: {
  state: JobsState;
  coreOn: boolean;
  workspace: string;
  wsName: string;
  models: Partial<Record<JobCli, ModelInfo[]>>;
  /** The user looks at the models of this AI. */
  onModels: (cli: JobCli) => void;
  confirm: (r: ConfirmRequest) => Promise<boolean>;
  onOpenWorkspace: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const { state } = props;
  const [now, setNow] = useState(Date.now());
  const [notice, setNotice] = useState("");
  const ticking = state.running !== null;
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);

  const jobs = state.jobs ?? [];
  const open = typeof state.selected === "string" && state.selected !== "new" ? jobs.find((j) => j.id === state.selected) : undefined;
  // What the user came for: the job that runs, else one that ended and was not looked at, else a new one.
  const first = state.selected === null ? (state.running ?? jobs.find((j) => !state.seen.includes(j.id))) : undefined;
  const firstId = first?.id;
  const { select } = state;
  useEffect(() => {
    if (firstId) select(firstId);
  }, [firstId, select]);
  const shown = open ?? first;
  const isNew = !shown && state.selected !== "list";

  return (
    <section className="jobs-page" aria-label={t("jobs.title")}>
      <header className="metrics-head">
        <Moon size={16} aria-hidden />
        <h2>{t("jobs.title")}</h2>
        <button type="button" className="icon-btn" title={t("common.close")} aria-label={t("common.close")} onClick={props.onClose}>
          <X size={16} />
        </button>
      </header>
      {!props.coreOn ? (
        <p className="job-empty muted">{t("jobs.coreOff")}</p>
      ) : state.error && !state.jobs ? (
        <div className="job-empty" role="alert">
          <p>{t("jobs.loadFailed", { error: state.error })}</p>
          <button type="button" className="btn-light" onClick={state.reload}>
            {t("jobs.retry")}
          </button>
        </div>
      ) : !state.jobs ? (
        <p className="job-empty muted">{t("common.loading")}</p>
      ) : (
        <div className={`jobs-body${state.selected === "list" ? " list-only" : ""}`}>
          <nav className="jobs-list" aria-label={t("jobs.list")}>
            <button type="button" className={`btn-light jobs-new${isNew ? " on" : ""}`} aria-current={isNew} onClick={() => state.select("new")}>
              <Plus size={14} aria-hidden /> {t("jobs.new")}
            </button>
            {jobs.length ? (
              <ul>
                {jobs.map((j) => (
                  <li key={j.id}>
                    <button type="button" className={`jobs-item${j.id === shown?.id ? " on" : ""}`} aria-current={j.id === shown?.id} onClick={() => state.select(j.id)}>
                      <span className="jobs-item-title">
                        <Said text={j.title} />
                      </span>
                      <span className="jobs-item-row">
                        <JobStatus job={j} />
                        <span>{longTime(jobTime(j, now))}</span>
                        {j.state !== "running" && !state.seen.includes(j.id) ? <span className="chrome-jobs-dot" aria-hidden /> : null}
                      </span>
                      <span className="jobs-item-row muted">
                        {j.project} · {jobAi(j)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">{t("jobs.none")}</p>
            )}
          </nav>
          <div className="jobs-main">
            <button type="button" className="job-plain-btn jobs-back" onClick={() => state.select("list")}>
              <ArrowLeft size={14} aria-hidden /> {t("jobs.all")}
            </button>
            {notice ? (
              <p className="job-note warn jobs-notice" role="status">
                <span>{notice}</span>
                <button type="button" className="icon-btn" title={t("common.close")} aria-label={t("common.close")} onClick={() => setNotice("")}>
                  <X size={13} aria-hidden />
                </button>
              </p>
            ) : null}
            {shown ? (
              <JobDetail key={shown.id} summary={shown} state={state} workspace={props.workspace} confirm={props.confirm} onNotice={setNotice} />
            ) : (
              <JobForm workspace={props.workspace} wsName={props.wsName} state={state} models={props.models} onModels={props.onModels} confirm={props.confirm} onOpenWorkspace={props.onOpenWorkspace} />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
