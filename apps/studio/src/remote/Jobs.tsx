// Away jobs on the phone: look at them and stop one (T-280.10), answer the AI, let a paused one go on or end it (T-280.7; to
// give one: `JobForm.tsx`; its result to GitHub: `JobPush.tsx`). Taking a result happens in Studio. The sentences and the order of the result are Studio's (`renderer/jobs.ts`, `JobDetail.tsx`).
import { Plus } from "lucide-react";
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DiffTable, TokenLine } from "../renderer/components/CodeView";
import { JobStatus, Said } from "../renderer/components/jobs/parts";
import { firstRows, parseGitPatch } from "../renderer/gitPatch";
import { DEFAULT_LANG, type MsgKey, translator } from "../renderer/i18n";
import { checksShown, GOAL_MAX, jobAi, jobHeadline, jobTime, longTime, readEvents, waitText } from "../renderer/jobs";
import type { JobCriterion, JobEvent, JobFileChange, JobWatchFile } from "../renderer/types";
import type { ConnState, RemoteClient } from "./client";
import { dropAnswer, loadAnswer, saveAnswer } from "./drafts";
import { errorText, isLost } from "./jobErrors";
import { JobPush } from "./JobPush";
import type { PhoneJob, PhoneJobDiff, PhoneJobGet, PhoneJobSummary } from "./jobTypes";

const t = translator(DEFAULT_LANG);
const POLL_MS = 5000;
const SHOWN = 20;
const RECENT = 6;
const ROWS = 300;
/** Less work time than this is worth a word before the user answers. */
const LITTLE_MS = 30 * 60_000;

/** The answer of `load`, asked again every few seconds while the app is on screen and `more` says so. */
export function usePoll<T>(load: () => Promise<T>, on: boolean, more: (v: T) => boolean): { data: T | null; error: string; reload: () => void } {
  const [s, setS] = useState<{ data: T | null; error: string }>({ data: null, error: "" });
  const [n, setN] = useState(0);
  const wants = useRef(more);
  wants.current = more;
  useEffect(() => {
    if (!on) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      clearTimeout(timer);
      if (document.visibilityState !== "visible") return; // `visibilitychange` asks again
      let again = true;
      try {
        const data = await load();
        if (gone) return;
        setS({ data, error: "" });
        again = wants.current(data);
      } catch (e) {
        if (gone) return;
        setS((old) => ({ ...old, error: errorText(e) }));
      }
      clearTimeout(timer);
      if (again) timer = setTimeout(() => void ask(), POLL_MS);
    };
    const wake = () => void ask();
    void ask();
    document.addEventListener("visibilitychange", wake);
    return () => {
      gone = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [load, on, n]);
  return { ...s, reload: useCallback(() => setN((x) => x + 1), []) };
}

export const listJobs = async (client: RemoteClient): Promise<PhoneJobSummary[]> => (await client.call<{ jobs: PhoneJobSummary[] }>("job.list")).jobs;

/** The job a notice was about: the one that ended last. */
export const lastEnded = (jobs: PhoneJobSummary[]): PhoneJobSummary | undefined =>
  jobs.filter((j) => j.state !== "running").reduce<PhoneJobSummary | undefined>((a, b) => (!a || (b.ended_at ?? "") > (a.ended_at ?? "") ? b : a), undefined);

export function JobList({ client, conn, onOpen, onNew }: { client: RemoteClient; conn: ConnState; onOpen: (id: string) => void; onNew: () => void }) {
  const load = useCallback(() => listJobs(client), [client]);
  const { data, error } = usePoll(load, conn === "open", () => true);
  return (
    <>
      <div className="head">
        <h2>Away jobs</h2>
        <button className="plain" onClick={onNew}>
          <Plus size={16} aria-hidden /> {t("jobs.new")}
        </button>
      </div>
      {error && conn === "open" && <p className="err">{t("jobs.loadFailed", { error })}</p>}
      {!data ? error ? null : <p className="muted">Loading jobs…</p> : data.length === 0 ? <p className="muted">No jobs yet. An away job runs in the sandbox on your computer while you do something else.</p> : null}
      {data?.slice(0, SHOWN).map((j) => (
        <button key={j.id} className="chat-row job-row" onClick={() => onOpen(j.id)}>
          <span className="title">
            <Said text={j.title} />
          </span>
          <span className="sub">
            <JobStatus job={j} /> · {j.project} · {jobAi(j)} · {longTime(jobTime(j, Date.now()))}
          </span>
        </button>
      ))}
    </>
  );
}

export function JobScreen({ client, conn, id }: { client: RemoteClient; conn: ConnState; id: string }) {
  const load = useCallback(() => client.call<PhoneJobGet>("job.get", { id }), [client, id]);
  const { data, error, reload } = usePoll(load, conn === "open", (g) => g.job.state === "running" || g.job.in_sandbox === true || g.pushing === true);
  return (
    <main className="list job">
      {error && conn === "open" && (
        <p className="err" role="alert">
          {t("jobs.loadFailed", { error })} <button onClick={reload}>{t("jobs.retry")}</button>
        </p>
      )}
      {!data ? error ? null : <p className="muted">Loading…</p> : <Job client={client} conn={conn} got={data} reload={reload} />}
    </main>
  );
}

function Job({ client, conn, got, reload }: { client: RemoteClient; conn: ConnState; got: PhoneJobGet; reload: () => void }) {
  const { job, events, watch } = got;
  const running = job.state === "running";
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return (
    <>
      <h2 className="job-name">
        <Said text={job.title} />
      </h2>
      <p className="job-meta">
        <JobStatus job={job} />
        <span>{job.project}</span>
        <span>{jobAi(job)}</span>
        <span>{t(running ? "jobs.running.for" : "jobs.took", { time: longTime(jobTime(job, now)) })}</span>
      </p>
      {running ? <Running client={client} conn={conn} job={job} events={events} reload={reload} /> : <Result client={client} conn={conn} got={got} reload={reload} />}
    </>
  );
}

function Running({ client, conn, job, events, reload }: { client: RemoteClient; conn: ConnState; job: PhoneJob; events: JobEvent[]; reload: () => void }) {
  const { list } = readEvents(events);
  return (
    <>
      {job.wait && (
        <p className="note">
          {waitText(job.wait, job, Date.now(), t)} {t("jobs.wait.note")}
        </p>
      )}
      <Stop client={client} conn={conn} id={job.id} reload={reload} />
      <Criteria criteria={job.criteria} />
      <h3>{t("jobs.running.recent")}</h3>
      {list.length ? <Events list={list.slice(-RECENT).reverse()} brief /> : <p className="muted">{t("jobs.running.nothing")}</p>}
      <Fold title={t("jobs.goal")}>
        <Said text={job.goal} />
      </Fold>
    </>
  );
}

/** Stop a running job, or (`finish`) end one that waits. `off`: not now. */
function Stop({ client, conn, id, reload, finish, off, children }: { client: RemoteClient; conn: ConnState; id: string; reload: () => void; finish?: boolean; off?: boolean; children?: ReactNode }) {
  const w = finish ? "jobs.finish" : "jobs.stop";
  const [step, setStep] = useState<"" | "sure" | "stopping">("");
  const [error, setError] = useState("");
  const stop = async () => {
    setStep("stopping");
    setError("");
    try {
      const r = await client.call<{ stopping: boolean }>("job.stop", { id });
      if (!r.stopping) setError(t("jobs.stop.late"));
      reload();
    } catch (e) {
      setStep("");
      setError(t("jobs.actionFailed", { error: errorText(e) }));
    }
  };
  return (
    <>
      {step === "sure" ? (
        <section className="card" role="alertdialog" aria-label={t(`${w}.title`)}>
          <h3>{t(`${w}.title`)}</h3>
          <p>{t(`${w}.body`)}</p>
          <div className="actions">
            <button onClick={() => setStep("")}>Cancel</button>
            <button className="stop" disabled={conn !== "open"} onClick={() => void stop()}>
              {t(`${w}.do`)}
            </button>
          </div>
        </section>
      ) : (
        <div className="actions">
          <button className="stop" disabled={off || step === "stopping" || conn !== "open"} onClick={() => setStep("sure")}>
            {finish ? t(off || step === "stopping" ? "jobs.finish.doing" : "jobs.finish") : t(step === "stopping" ? "jobs.running.stopping" : "jobs.running.stop")}
          </button>
          {children}
        </div>
      )}
      {error && <p className="err" role="alert">{error}</p>}
    </>
  );
}

/** What a paused job waits for: an answer, or the word to go on. */
function Paused({ client, conn, got, reload }: { client: RemoteClient; conn: ConnState; got: PhoneJobGet; reload: () => void }) {
  const { job, allowed, left_ms: left } = got;
  const asks = job.reason === "question";
  const title = asks ? t("jobs.question") : "This job waits for you";
  const asked = job.ended_at ?? "";
  const [text, setText] = useState(() => loadAnswer(window.localStorage, job.id, asked));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const resume = async () => {
    setBusy(true);
    setError("");
    try {
      await client.call("job.resume", { id: job.id, asked, ...(asks ? { answer: text } : {}) });
      dropAnswer(window.localStorage, job.id);
    } catch (e) {
      setError(isLost(e) ? "The connection was lost, so this may not have arrived. If the job still waits when it is back, send it again." : errorText(e));
    }
    setBusy(false);
    reload();
  };
  const off = conn !== "open" || busy || got.rescuing === true;
  return (
    <section className="card warn" aria-label={title}>
      <h3>{title}</h3>
      {asks ? <p>{job.detail ? <Said text={job.detail} /> : t("jobs.question.none")}</p> : <p>{jobHeadline(job, t)}</p>}
      {job.reason === "auth" && <p>Signing in works on the computer only.</p>}
      {!allowed ? (
        <p className="note">This project may not be used from the phone. To {asks ? "answer" : "continue"} here, allow it in Studio: Settings, Phone.</p>
      ) : asks ? (
        <label className="field">
          <span>{t("jobs.answer")}</span>
          <textarea
            rows={3}
            value={text}
            maxLength={GOAL_MAX}
            disabled={busy}
            onChange={(e) => {
              setText(e.target.value);
              saveAnswer(window.localStorage, job.id, asked, e.target.value);
            }}
          />
        </label>
      ) : null}
      {allowed && left !== undefined && left < LITTLE_MS && <p className="note">{t("jobs.answer.left", { time: longTime(left) })}</p>}
      <p className="muted small">{t(asks ? "jobs.paused.bodyQuestion" : "jobs.paused.body")}</p>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <Stop client={client} conn={conn} id={job.id} reload={reload} finish off={busy || got.rescuing === true}>
        {allowed && (
          <button className="primary" disabled={off || (asks && !text.trim())} onClick={() => void resume()}>
            {t(busy ? "jobs.resume.doing" : asks ? "jobs.answer.send" : "jobs.resume")}
          </button>
        )}
      </Stop>
    </section>
  );
}

function Result({ client, conn, got, reload }: { client: RemoteClient; conn: ConnState; got: PhoneJobGet; reload: () => void }) {
  const { job, events, watch } = got;
  const { list, hosts } = readEvents(events);
  const { result } = job;
  const partial = job.state !== "done";
  return (
    <>
      {job.paused && <Paused key={job.ended_at} client={client} conn={conn} got={got} reload={reload} />}
      <p className="job-headline">
        {job.paused ? null : jobHeadline(job, t)} {!partial ? null : result ? t("jobs.partial") : job.in_sandbox ? null : t("jobs.noChanges")}
      </p>
      {job.detail && job.reason === "question" && !job.paused && (
        <section className="card" aria-label={t("jobs.question")}>
          <h3>{t("jobs.question")}</h3>
          <Said text={job.detail} />
        </section>
      )}
      {job.state === "needs_you" && !job.paused && <p className="muted">This job is over. On the computer, open it in Away jobs and choose Use as new job to add your answer or try again.</p>}
      {job.detail && job.reason !== "question" && (
        <Fold title={t("jobs.detail")}>
          <Said text={job.detail} />
        </Fold>
      )}
      {job.in_sandbox && !job.paused && <p className="note">Its files are still in the sandbox. 5ilence tries to take them out before the next job; Studio shows more.</p>}
      {result?.branch && (
        <p className="muted">
          Taken as the branch <TokenLine text={result.branch} />.
        </p>
      )}
      {watch.length > 0 && <Watch files={watch} />}
      <JobPush client={client} conn={conn} got={got} reload={reload} />
      <Criteria criteria={job.criteria} />
      <Checks job={job} />
      {result && (
        <>
          <h3>{t("jobs.files", { n: result.total })}</h3>
          {result.files.map((f, i) => (
            <File key={i} client={client} id={job.id} index={i} file={f} why={watch.find((w) => w.path === f.path)?.why} />
          ))}
          {result.total > result.files.length && <p className="muted">{result.total - result.files.length} more files: see them on the computer.</p>}
        </>
      )}
      <Fold title={t("jobs.goal")}>
        <Said text={job.goal} />
      </Fold>
      <Fold title={t("jobs.activity")}>
        {job.summary && <Said text={job.summary} />}
        {job.refused > 0 && <p className="muted">{t("jobs.activity.refused", { n: job.refused })}</p>}
        {hosts.length > 0 && <p className="muted">{t("jobs.activity.hosts", { hosts: hosts.join(", ") })}</p>}
        <Events list={list} />
      </Fold>
      <p className="muted small">What looks like a password or key shows here as [REDACTED]. Studio shows the changes in full.</p>
    </>
  );
}

const Fold = (props: { title: string; children: ReactNode }) => (
  <details className="fold">
    <summary>{props.title}</summary>
    <div>{props.children}</div>
  </details>
);

const Criteria = ({ criteria }: { criteria: JobCriterion[] }) => (
  <>
    <h3>{t("jobs.criteria")}</h3>
    <ul className="lines">
      {criteria.map((c, i) => (
        <li key={i} className={c.met ? "ok" : ""}>
          <span className="mark" role="img" aria-label={t(c.met ? "jobs.met" : "jobs.notMet")}>
            {c.met ? "✓" : "○"}
          </span>
          <div>
            <Said text={c.text} />
            {c.note && <Said className="muted small" text={c.note} />}
          </div>
        </li>
      ))}
    </ul>
  </>
);

function Checks({ job }: { job: PhoneJob }) {
  const { checks, result } = job;
  const shown = checksShown(checks);
  return (
    <>
      <h3>{t("jobs.checks")}</h3>
      {shown === "unchecked" && <p className="muted">{t("jobs.checks.unchecked")}</p>}
      {shown === "stale" && <p className="note">{t("jobs.checks.stale")}</p>}
      <ul className={`lines${shown === "stale" ? " stale" : ""}`}>
        {checks?.results.map((c, i) => (
          <li key={i} className={c.ok ? "ok" : "bad"}>
            <span className="mark" role="img" aria-label={c.ok ? "Passed" : "Failed"}>
              {c.ok ? "✓" : "✗"}
            </span>
            <div>
              <code>
                <TokenLine text={c.command} />
              </code>{" "}
              <span className="muted small">{longTime(c.ms)}</span>
              {!c.ok && c.output && (
                <Fold title="Output">
                  <pre>
                    <Said text={c.output} />
                  </pre>
                </Fold>
              )}
            </div>
          </li>
        ))}
      </ul>
      {checks && checks.changed.length > 0 && <Names title={t("jobs.checks.changed")} names={checks.changed} />}
      {result && result.ignored.length > 0 && <Names title={t("jobs.checks.ignored")} names={result.ignored} />}
    </>
  );
}

const Names = ({ title, names }: { title: string; names: string[] }) => (
  <Fold title={`${title} ${names.length}`}>
    {names.slice(0, 50).map((n) => (
      <div key={n}>
        <Said text={n} />
      </div>
    ))}
  </Fold>
);

function Watch({ files }: { files: JobWatchFile[] }) {
  return (
    <section className="card warn" aria-label={t("jobs.watch.title")}>
      <h3>{t("jobs.watch.title")}</h3>
      <dl>
        {(["runs", "link", "packages", "tests", "check_config"] as const).map((why) => {
          const of = files.filter((f) => f.why === why);
          if (!of.length) return null;
          return (
            <Fragment key={why}>
              <dt>{t(`jobs.watch.${why}`)}</dt>
              {of.slice(0, 8).map((f) => (
                <dd key={f.path}>
                  <code>
                    <TokenLine text={f.path} />
                  </code>
                </dd>
              ))}
              {of.length > 8 && <dd className="muted">{t("jobs.watch.more", { n: of.length - 8 })}</dd>}
            </Fragment>
          );
        })}
      </dl>
      <p className="muted small">{t("jobs.watch.note")}</p>
    </section>
  );
}

function Events({ list, brief }: { list: JobEvent[]; brief?: boolean }) {
  return (
    <ul className={`events${brief ? " brief" : ""}`}>
      {list.map((e, i) => (
        <li key={`${e.ts}-${i}`}>
          <span className="muted small">
            {new Date(e.ts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} {t(`jobs.event.${e.kind}`)}
          </span>
          <Said text={e.kind === "step" ? t(`jobs.step.${e.text}` as MsgKey) : brief ? (e.text.split("\n").find((l) => l.trim()) ?? "") : e.text} />
        </li>
      ))}
    </ul>
  );
}

const LETTER = { added: "A", modified: "M", deleted: "D" } as const;

/** One changed file; its changes come when it is opened. */
function File({ client, id, index, file, why }: { client: RemoteClient; id: string; index: number; file: JobFileChange; why?: JobWatchFile["why"] }) {
  const [open, setOpen] = useState(false);
  const [got, setGot] = useState<{ res?: PhoneJobDiff; error?: string } | null>(null);
  const load = () => {
    setGot(null);
    client.call<PhoneJobDiff>("job.diff", { id, index }).then(
      (res) => setGot({ res }),
      (e: unknown) => setGot({ error: errorText(e) }),
    );
  };
  return (
    <div className="file">
      <button
        aria-expanded={open}
        onClick={() => {
          if (!open && !got?.res) load();
          setOpen(!open);
        }}
      >
        <span className={`letter ${file.change}`} title={t(`jobs.file.${file.change}`)}>
          {LETTER[file.change]}
        </span>
        <span className="path">
          <TokenLine text={file.path} />
          {why && <span className="muted small"> · {t(`jobs.tag.${why}`)}</span>}
        </span>
        <span className="small">
          <span className="add">+{file.added}</span> <span className="del">−{file.removed}</span>
        </span>
      </button>
      {open && (
        <div className="changes">
          {file.kind && <p className="muted">{t(`jobs.file.${file.kind}`)}</p>}
          {!got ? (
            <p className="muted">Loading…</p>
          ) : got.res ? (
            <Changes res={got.res} file={file} />
          ) : (
            <p className="err" role="alert">
              {t("jobs.file.failed", { error: got.error ?? "" })} <button onClick={load}>{t("jobs.retry")}</button>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Changes({ res, file }: { res: PhoneJobDiff; file: JobFileChange }) {
  const [max, setMax] = useState(ROWS);
  const patch = useMemo(() => (res.diff ? parseGitPatch(res.diff) : null), [res]);
  const cut = useMemo(() => (patch ? firstRows(patch.hunks, max) : null), [patch, max]);
  const note = (text: string) => <p className="muted">{text}</p>;
  if (res.secret_file) return note("Files of this name often hold passwords or keys, so its changes stay on the computer. Read them in Studio.");
  if (res.too_big) return note("The changes are too long to show here. Read them on the computer.");
  // As in Studio: a diff that does not add up is never shown as if it were whole.
  if (!patch || !cut || (!patch.binary && file.kind !== "symlink" && (patch.added !== file.added || patch.removed !== file.removed))) return note(t("jobs.file.unreadable"));
  if (patch.binary) return note(t("jobs.file.binary"));
  if (!patch.hunks.length) return file.kind ? null : note(t("jobs.file.empty"));
  return (
    <>
      {res.masked && note("Something here looks like a password or key and is hidden.")}
      <DiffTable hunks={cut.hunks} lang="plaintext" />
      {cut.rest > 0 && <button onClick={() => setMax((n) => n + 1000)}>Show more ({cut.rest} lines left)</button>}
    </>
  );
}
