import { CircleCheck, CircleDashed, CircleSlash, CircleX, ExternalLink, FileWarning, GitBranch, Hourglass, Package, Upload } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { OLD_CHAT_AI } from "../../ais";
import { useT, type MsgKey } from "../../i18n";
import { checksShown, GOAL_MAX, jobAi, jobDay, jobHeadline, jobTime, longTime, readEvents, waitText } from "../../jobs";
import type { JobCriterion, JobEvent, JobRecord, JobSummary, JobWatchFile } from "../../types";
import { CopyButton } from "../CodeView";
import type { ConfirmRequest } from "../ConfirmDialog";
import { checkTime } from "../VerifyCard";
import { JobBranchDialog } from "./JobBranchDialog";
import { JobDiff } from "./JobDiff";
import { JobPushDialog } from "./JobPushDialog";
import { JobStatus, Said } from "./parts";
import { SandboxFix, SandboxProgress, SandboxTrouble, useSandboxProblem } from "./SandboxSetup";
import { errorText, type JobsState, useJob } from "./useJobs";

const RECENT = 6;
const WATCH_SHOWN = 8;
/** Less work time than this is worth a word before the user answers. */
const LITTLE_MS = 30 * 60_000;

export function JobDetail(props: { summary: JobSummary; state: JobsState; workspace: string; confirm: (r: ConfirmRequest) => Promise<boolean>; onNotice: (text: string) => void }) {
  const t = useT();
  const { summary: s, state, confirm } = props;
  const { data, error, reload } = useJob(s);
  const [now, setNow] = useState(Date.now());
  const [stopping, setStopping] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [failed, setFailed] = useState("");
  const [branching, setBranching] = useState(false);
  const [pushing, setPushing] = useState(false);
  const running = s.state === "running";
  const { markSeen } = state;
  // A paused job that goes on, and one that ended meanwhile, start with fresh buttons.
  useEffect(() => {
    setStopping(false);
    setResuming(false);
  }, [s.state]);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  useEffect(() => {
    if (!running) markSeen(s.id);
  }, [running, s.id, markSeen]);

  const act = async (method: string, params: Record<string, unknown>): Promise<unknown> => {
    setFailed("");
    try {
      return await window.silence.rpc(method, { id: s.id, ...params });
    } catch (e) {
      setFailed(t("jobs.actionFailed", { error: errorText(e) }));
      return null;
    }
  };
  const stop = async () => {
    if (!(await confirm({ title: t("jobs.stop.title"), body: t("jobs.stop.body"), confirmLabel: t("jobs.stop.do"), danger: true }))) return;
    setStopping(true);
    const r = (await act("job.stop", {})) as { stopping: boolean } | null;
    if (!r) setStopping(false);
    else if (!r.stopping) setFailed(t("jobs.stop.late"));
  };
  /** End a paused job: the answer comes when the sandbox is free. */
  const end = async () => {
    if (!(await confirm({ title: t("jobs.finish.title"), body: t("jobs.finish.body"), confirmLabel: t("jobs.finish.do"), danger: true }))) return;
    setStopping(true);
    await act("job.stop", {});
    setStopping(false);
  };
  /** Go on with a paused job; one that asks gets its answer. */
  const resume = async (answer?: string) => {
    setResuming(true);
    if (!(await act("job.resume", answer === undefined ? {} : { answer }))) return setResuming(false);
    state.setAnswer(s.id, "");
  };
  const branch = data?.job.result?.branch;
  const push = data?.job.result?.push;
  const discard = async () => {
    const body = s.in_sandbox ? t("jobs.discard.bodySandbox") : branch ? t("jobs.discard.bodyBranch", { branch }) : t("jobs.discard.body");
    const github = push?.pr ? t("jobs.discard.pr", { n: push.pr.number }) : push?.pushed ? t("jobs.discard.pushed", { branch: push.branch }) : "";
    if (!(await confirm({ title: t("jobs.discard.title"), body: github ? `${body} ${github}` : body, confirmLabel: t("jobs.discard.do"), danger: true }))) return;
    const r = (await act("job.discard", {})) as { kept_ref?: string } | null;
    if (r?.kept_ref) props.onNotice(t("jobs.discard.kept", { ref: r.kept_ref }));
  };
  const drop = async () => {
    if (await confirm({ title: t("jobs.kept.dropTitle"), body: t("jobs.kept.dropBody"), confirmLabel: t("jobs.kept.dropDo"), danger: true })) await act("job.discard", { leftovers_only: true });
  };
  const create = async (name: string) => {
    await window.silence.rpc("job.branch", { id: s.id, name });
    reload();
  };
  const closeBranch = useCallback(() => setBranching(false), []);
  const closePush = useCallback(() => setPushing(false), []);
  const reuse = (job: JobRecord) => {
    state.setDraft(props.workspace, { goal: job.goal, criteria: job.criteria.map((c) => c.text), cli: job.cli, model: "", effort: "auto" });
    state.select("new");
  };

  const { sandbox } = state;
  const cli = s.cli ?? OLD_CHAT_AI;
  const signedOut = s.paused === true && s.reason === "auth";
  /** Signed in again since the job stopped for it. */
  const signedIn = signedOut && sandbox.last?.kind === "sign_in" && sandbox.last.ok && sandbox.last.cli === cli && Date.parse(sandbox.last.at) > Date.parse(s.ended_at ?? s.created_at);
  const trouble = useSandboxProblem(s.paused === true && (s.reason === "wall" || s.reason === "sandbox" || failed !== ""), sandbox);
  const job = data?.job;
  const here = samePath(s.root, props.workspace);
  const asks = s.paused === true && s.reason === "question";
  /** Only what cannot change any more goes to GitHub. */
  const pushable = job?.result !== undefined && !s.paused && !s.in_sandbox && !push?.pr;
  return (
    <article className="job-detail" aria-label={s.title}>
      <header className="job-head">
        <div className="job-head-text">
          <h2>
            <Said text={s.title} />
          </h2>
          <p className="job-meta">
            <JobStatus job={s} />
            <span>{s.project}</span>
            <span>{jobAi(s)}</span>
            <span>{t(running ? "jobs.running.for" : "jobs.took", { time: longTime(jobTime(s, now)) })}</span>
            {s.expires_at ? <span>{t("jobs.expires", { date: jobDay(s.expires_at) })}</span> : null}
          </p>
        </div>
        <div className="job-actions">
          {running ? (
            <button type="button" className="btn-light" disabled={stopping} onClick={() => void stop()}>
              {t(stopping ? "jobs.running.stopping" : "jobs.running.stop")}
            </button>
          ) : (
            <>
              <button type="button" className="btn-light" disabled={s.rescuing || resuming || stopping} onClick={() => void discard()}>
                {t("jobs.discard")}
              </button>
              {s.paused ? (
                <button type="button" className="btn-light" disabled={s.rescuing || resuming || stopping} onClick={() => void end()}>
                  {t(stopping ? "jobs.finish.doing" : "jobs.finish")}
                </button>
              ) : null}
              {job && s.state !== "done" && !s.paused && here ? (
                <button type="button" className="btn-light" title={t("jobs.reuseHint")} onClick={() => reuse(job)}>
                  {t("jobs.reuse")}
                </button>
              ) : null}
              {job?.result && !branch ? (
                <button type="button" className="btn-light" onClick={() => setBranching(true)}>
                  {t("jobs.branch")}
                </button>
              ) : null}
              {pushable ? (
                <button type="button" className="btn-solid" onClick={() => setPushing(true)}>
                  {t("jobs.push")}
                </button>
              ) : null}
              {s.paused && !asks ? (
                <button type="button" className={signedOut && !signedIn ? "btn-light" : "btn-solid"} disabled={s.rescuing || resuming || stopping || sandbox.now !== null} onClick={() => void resume()}>
                  {t(resuming ? "jobs.resume.doing" : "jobs.resume")}
                </button>
              ) : null}
            </>
          )}
        </div>
      </header>
      {failed ? (
        <p className="job-note bad" role="alert">
          {failed}
        </p>
      ) : null}
      {branch ? (
        <p className="job-note ok">
          <GitBranch size={14} aria-hidden />
          <span>{t("jobs.branch.done", { branch })}</span>
          <CopyButton text={branch} label={t("jobs.branch.copy")} />
        </p>
      ) : null}
      {push?.pr ? (
        <p className="job-note ok">
          <Upload size={14} aria-hidden />
          <span>
            {t("jobs.push.done", { branch: push.branch, repo: push.repo })}{" "}
            <button type="button" className="link-btn" onClick={() => void window.silence.openExternal(push.pr!.url)}>
              {t("jobs.push.open", { n: push.pr.number })} <ExternalLink size={11} aria-hidden />
            </button>
          </span>
        </p>
      ) : push?.pushed ? (
        <p className="job-note warn">
          <Upload size={14} aria-hidden />
          <span>
            {t("jobs.push.half", { branch: push.branch, repo: push.repo })}{" "}
            <button type="button" className="link-btn" onClick={() => void window.silence.openExternal(`https://github.com/${push.repo}/compare/${push.base}...${push.branch}?expand=1`)}>
              {t("jobs.push.byHand")} <ExternalLink size={11} aria-hidden />
            </button>
          </span>
        </p>
      ) : null}
      {s.wait && running ? (
        <div className="job-note warn">
          <Hourglass size={14} aria-hidden />
          <div>
            <strong>{waitText(s.wait, s, now, t)}</strong>
            <p>{t("jobs.wait.note")}</p>
          </div>
        </div>
      ) : null}
      {s.paused ? (
        <div className="job-note warn">
          <Package size={14} aria-hidden />
          <div>
            <strong>{signedIn ? t("sandbox.signIn.done", { ai: jobAi(s) }) : jobHeadline(s, t)}</strong>
            <p>{t(asks ? "jobs.paused.bodyQuestion" : "jobs.paused.body")}</p>
            {signedOut && !signedIn && !sandbox.now && !trouble ? <SandboxFix problem={{ fix: "sign_in" }} cli={cli} sandbox={sandbox} confirm={confirm} /> : null}
          </div>
        </div>
      ) : null}
      {s.paused && sandbox.now ? <SandboxProgress key={sandbox.now.started_at} now={sandbox.now} sandbox={sandbox} /> : null}
      {trouble ? <SandboxTrouble problem={trouble} cli={cli} sandbox={sandbox} confirm={confirm} /> : null}
      {s.in_sandbox && !running && !s.paused ? (
        <div className="job-note warn">
          <Package size={14} aria-hidden />
          <div>
            <strong>{t("jobs.kept.title")}</strong>
            <p>{t(s.rescuing ? "jobs.kept.saving" : "jobs.kept.body")}</p>
            {s.rescuing ? null : (
              <button type="button" className="btn-light danger" onClick={() => void drop()}>
                {t("jobs.kept.drop")}
              </button>
            )}
          </div>
        </div>
      ) : null}
      {error ? (
        <p className="job-note bad" role="alert">
          <span>
            {t("jobs.loadFailed", { error })}{" "}
            <button type="button" className="link-btn" onClick={reload}>
              {t("jobs.retry")}
            </button>
          </span>
        </p>
      ) : null}
      {!data ? error ? null : <p className="muted">{t("common.loading")}</p> : running ? <Running job={data.job} events={data.events} /> : <Result job={data.job} kept={s.in_sandbox === true} events={data.events} watch={data.watch} answer={asks ? <Answer left={data.left_ms} text={state.answers[s.id] ?? ""} busy={resuming} off={s.rescuing === true || stopping} onText={(x) => state.setAnswer(s.id, x)} onSend={(x) => void resume(x)} /> : null} />}
      {branching && job ? <JobBranchDialog job={job} runs={data.watch.filter((w) => w.why === "runs").length} onCreate={create} onClose={closeBranch} /> : null}
      {pushing && job ? (
        <JobPushDialog
          job={job}
          onChange={reload}
          onDone={() => {
            reload();
            setPushing(false);
          }}
          onClose={closePush}
        />
      ) : null}
    </article>
  );
}

const samePath = (a: string, b: string) => a.replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase() === b.replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase();

function Criteria(props: { criteria: JobCriterion[] }) {
  const t = useT();
  return (
    <section aria-label={t("jobs.criteria")}>
      <h3 className="job-h">{t("jobs.criteria")}</h3>
      <ul className="job-lines">
        {props.criteria.map((c, i) => (
          <li key={i} className={c.met ? "ok" : ""}>
            {c.met ? <CircleCheck size={14} aria-label={t("jobs.met")} /> : <CircleDashed size={14} aria-label={t("jobs.notMet")} />}
            <div>
              <Said text={c.text} />
              {c.note ? <Said className="note" text={c.note} /> : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Events(props: { list: JobEvent[]; brief?: boolean }) {
  const t = useT();
  return (
    <ul className={`job-events${props.brief ? " brief" : ""}`}>
      {props.list.map((e, i) => (
        <li key={`${e.ts}-${i}`} className={e.kind}>
          <time dateTime={e.ts}>{new Date(e.ts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</time>
          <span className="job-kind">{t(`jobs.event.${e.kind}`)}</span>
          <Said text={e.kind === "step" ? t(`jobs.step.${e.text}` as MsgKey) : props.brief ? (e.text.split("\n").find((l) => l.trim()) ?? "") : e.text} />
        </li>
      ))}
    </ul>
  );
}

function Running(props: { job: JobRecord; events: JobEvent[] }) {
  const t = useT();
  const { list } = readEvents(props.events);
  return (
    <>
      <p className="muted">{t("jobs.form.awake")}</p>
      <Criteria criteria={props.job.criteria} />
      <section aria-label={t("jobs.running.recent")}>
        <h3 className="job-h">{t("jobs.running.recent")}</h3>
        {list.length ? <Events list={list.slice(-RECENT).reverse()} brief /> : <p className="muted">{t("jobs.running.nothing")}</p>}
      </section>
      <Fold title={t("jobs.goal")}>
        <Said text={props.job.goal} />
      </Fold>
    </>
  );
}

/** The user's answer to the AI's question (T-280.6). What is typed stays while another page is open. */
function Answer(props: { left?: number; text: string; busy: boolean; off: boolean; onText: (text: string) => void; onSend: (text: string) => void }) {
  const t = useT();
  const ready = props.text.trim() !== "" && !props.busy && !props.off;
  return (
    <div className="job-answer">
      <label className="job-label" htmlFor="job-answer">
        {t("jobs.answer")}
      </label>
      <textarea
        id="job-answer"
        value={props.text}
        maxLength={GOAL_MAX}
        rows={3}
        disabled={props.busy}
        aria-describedby="job-answer-hint"
        onChange={(e) => props.onText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || !ready) return;
          e.preventDefault();
          props.onSend(props.text);
        }}
      />
      {props.left !== undefined && props.left < LITTLE_MS ? <p className="job-warn-text">{t("jobs.answer.left", { time: longTime(props.left) })}</p> : null}
      <div className="job-answer-end">
        <span id="job-answer-hint" className="muted">
          {t("jobs.answer.hint")}
        </span>
        <button type="button" className="btn-solid" disabled={!ready} onClick={() => props.onSend(props.text)}>
          {t(props.busy ? "jobs.resume.doing" : "jobs.answer.send")}
        </button>
      </div>
    </div>
  );
}

function Fold(props: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details className="job-fold" open={props.open}>
      <summary>{props.title}</summary>
      <div>{props.children}</div>
    </details>
  );
}

function Result(props: { job: JobRecord; kept: boolean; events: JobEvent[]; watch: JobWatchFile[]; answer: ReactNode }) {
  const t = useT();
  const { job } = props;
  const files = job.result?.files ?? [];
  const { list, hosts } = readEvents(props.events);
  const partial = job.state !== "done";
  return (
    <>
      {props.answer ? (
        <section className="job-question" aria-label={t("jobs.question")}>
          <h3 className="job-h">{t("jobs.question")}</h3>
          <Said text={job.detail || t("jobs.question.none")} />
          {props.answer}
        </section>
      ) : null}
      {/* Why a paused job waits stands above, with what to do about it. */}
      {job.paused && !job.result ? null : (
        <p className="job-headline">
          {job.paused ? null : jobHeadline(job, t)} {!partial ? null : job.result ? t("jobs.partial") : props.kept ? null : t("jobs.noChanges")}
        </p>
      )}
      {job.detail && !props.answer ? (
        job.reason === "question" ? (
          <section className="job-question" aria-label={t("jobs.question")}>
            <h3 className="job-h">{t("jobs.question")}</h3>
            <Said text={job.detail} />
          </section>
        ) : (
          <Fold title={t("jobs.detail")} open={job.paused}>
            <Said text={job.detail} />
          </Fold>
        )
      ) : null}
      {props.watch.length ? <Watch files={props.watch} /> : null}
      <div className="job-two">
        <Criteria criteria={job.criteria} />
        <Checks job={job} />
      </div>
      {job.result ? <JobDiff key={job.result.commit} id={job.id} commit={job.result.commit} files={files} watch={props.watch} /> : null}
      <Fold title={t("jobs.goal")}>
        <Said text={job.goal} />
      </Fold>
      <Fold title={t("jobs.activity")}>
        {job.summary ? (
          <>
            <h4>{t("jobs.activity.summary")}</h4>
            <Said text={job.summary} />
          </>
        ) : null}
        {job.refused ? <p className="muted">{t("jobs.activity.refused", { n: job.refused })}</p> : null}
        {hosts.length ? <p className="muted">{t("jobs.activity.hosts", { hosts: hosts.join(", ") })}</p> : null}
        <Events list={list} />
      </Fold>
    </>
  );
}

function Watch(props: { files: JobWatchFile[] }) {
  const t = useT();
  return (
    <section className="job-watch" aria-label={t("jobs.watch.title")}>
      <FileWarning size={16} aria-hidden />
      <div>
        <strong>{t("jobs.watch.title")}</strong>
        <dl>
          {(["runs", "link", "packages", "tests", "check_config"] as const).map((why) => {
            const of = props.files.filter((f) => f.why === why);
            if (!of.length) return null;
            return (
              <div key={why}>
                <dt>{t(`jobs.watch.${why}`)}</dt>
                <dd>
                  {of.slice(0, WATCH_SHOWN).map((f) => (
                    <code key={f.path}>
                      <Said text={f.path} />
                    </code>
                  ))}
                  {of.length > WATCH_SHOWN ? <span className="muted">{t("jobs.watch.more", { n: of.length - WATCH_SHOWN })}</span> : null}
                </dd>
              </div>
            );
          })}
        </dl>
        <p className="muted">{t("jobs.watch.note")}</p>
      </div>
    </section>
  );
}

function Checks(props: { job: JobRecord }) {
  const t = useT();
  const { checks, result } = props.job;
  const shown = checksShown(checks);
  return (
    <section aria-label={t("jobs.checks")}>
      <h3 className="job-h">{t("jobs.checks")}</h3>
      {shown === "unchecked" ? (
        <p className="job-lines-note">
          <CircleSlash size={14} aria-hidden /> {t("jobs.checks.unchecked")}
        </p>
      ) : null}
      {shown === "stale" ? <p className="job-warn-text">{t("jobs.checks.stale")}</p> : null}
      <ul className={`verify-checks${shown === "stale" ? " job-stale" : ""}`}>
        {checks?.results.map((c, i) => (
          <li key={i} className={c.ok ? "ok" : "fail"}>
            <span className="verify-row">
              {c.ok ? <CircleCheck size={13} aria-label={t("verify.ok")} /> : <CircleX size={13} aria-label={t("verify.fail")} />}
              <code>{c.command === "pairs" ? t("verify.pairs") : c.command}</code>
              <span className="verify-time">{checkTime(c.ms)}</span>
            </span>
            {!c.ok && c.output ? (
              <details>
                <summary>{t("verify.output")}</summary>
                <pre>
                  <Said text={c.output} />
                </pre>
              </details>
            ) : null}
          </li>
        ))}
      </ul>
      {checks?.changed.length ? <Names title={t("jobs.checks.changed")} names={checks.changed} /> : null}
      {result?.ignored.length ? <Names title={t("jobs.checks.ignored")} names={result.ignored} /> : null}
    </section>
  );
}

function Names(props: { title: string; names: string[] }) {
  return (
    <Fold title={`${props.title} ${props.names.length}`}>
      <ul className="job-names">
        {props.names.slice(0, 50).map((n) => (
          <li key={n}>
            <Said text={n} />
          </li>
        ))}
      </ul>
    </Fold>
  );
}
