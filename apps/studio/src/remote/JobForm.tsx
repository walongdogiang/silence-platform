// Give an away job from the phone (T-280.7): a project the user allowed in Studio, the AI, a goal, 1–5 criteria. Where the job
// would begin stands above the form: the user cannot see the checkout.
import { Plus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Said } from "../renderer/components/jobs/parts";
import { CRITERION_MAX, GOAL_MAX, JOB_CLIS, jobAi, MAX_CRITERIA } from "../renderer/jobs";
import { DEFAULT_LANG, translator } from "../renderer/i18n";
import { nextLabel } from "./chatState";
import type { ConnState, RemoteClient } from "./client";
import { dropDraft, type JobDraft, loadDraft, newRequestId, RESEND_MS, saveDraft, withGoal } from "./drafts";
import { errorText, isLost, problemText } from "./jobErrors";
import { usePoll } from "./Jobs";
import type { PhoneJobCheck, PhoneJobStart, PhoneProject } from "./jobTypes";

const t = translator(DEFAULT_LANG);
const store = window.localStorage;
const LAST = "silence.remote.project";

/** `goal`: typed on the home screen. */
export function JobForm({ client, conn, goal, onJob }: { client: RemoteClient; conn: ConnState; goal: string; onJob: (id: string) => void }) {
  const load = useCallback(() => client.call<{ projects: PhoneProject[] }>("job.projects"), [client]);
  // Asked again while there is none: the user may be allowing one in Studio right now.
  const { data, error, reload } = usePoll(load, conn === "open", (d) => d.projects.length === 0);
  const [picked, setPicked] = useState(() => store.getItem(LAST) ?? "");
  if (!data)
    return (
      <main className="page job">
        {error ? (
          <p className="err" role="alert">
            {error} <button onClick={reload}>{t("jobs.retry")}</button>
          </p>
        ) : (
          <p className="muted">Loading…</p>
        )}
      </main>
    );
  const project = data.projects.find((p) => p.id === picked) ?? data.projects[0];
  if (!project)
    return (
      <main className="page job">
        <section className="card">
          <h3>No project is allowed yet</h3>
          <p>On the computer, open the project in Studio, then Settings, Phone, and choose Allow under Jobs from the phone.</p>
        </section>
      </main>
    );
  return (
    <main className="page job">
      <label className="field">
        <span>{t("jobs.form.project")}</span>
        {data.projects.length > 1 ? (
          <select
            value={project.id}
            onChange={(e) => {
              setPicked(e.target.value);
              store.setItem(LAST, e.target.value);
            }}
          >
            {data.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        ) : (
          <strong>{project.name}</strong>
        )}
      </label>
      <Form key={project.id} client={client} conn={conn} project={project} typed={goal} onJob={onJob} />
    </main>
  );
}

function Form({ client, conn, project, typed, onJob }: { client: RemoteClient; conn: ConnState; project: PhoneProject; typed: string; onJob: (id: string) => void }) {
  const [d, setD] = useState<JobDraft>(() => withGoal(loadDraft(store, project.id), typed));
  const [busy, setBusy] = useState<"" | "sending" | "lost">("");
  const [error, setError] = useState("");
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  /** Sent, the connection was lost, and nobody knows whether it arrived. */
  const lost = useRef<{ order: PhoneJobStart; at: number } | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const cli = d.cli ?? "claude";
  const load = useCallback(() => client.call<PhoneJobCheck>("job.check", { project: project.id, cli }).then((c) => ({ ...c, cli })), [client, project.id, cli]);
  const { data: checked, error: checkError, reload } = usePoll(load, conn === "open" && !busy, (c) => c.problems.includes("busy"));
  const check = checked?.cli === cli ? checked : null; // the last answer may be about the other AI

  const keep = (next: JobDraft) => {
    setD(next);
    saveDraft(store, project.id, next);
  };
  const set = (more: Partial<JobDraft>) => {
    const { sent: _changed, ...rest } = d; // another order now
    keep({ ...rest, ...more });
  };

  const send = useCallback(
    async (order: PhoneJobStart, at: number) => {
      lost.current = null;
      setBusy("sending");
      setError("");
      try {
        const { id } = await client.call<{ id: string }>("job.start", order);
        dropDraft(store, project.id);
        if (here.current) onJob(id);
      } catch (e) {
        if (isLost(e)) {
          lost.current = { order, at };
          if (here.current) setBusy("lost");
          return;
        }
        // The core said no: nothing was started, and the next try is a new one.
        const { sent: _refused, ...rest } = loadDraft(store, project.id);
        saveDraft(store, project.id, rest);
        if (!here.current) return;
        setD(rest);
        setError(errorText(e, jobAi({ cli: order.cli })));
        setBusy("");
        reload();
      }
    },
    [client, onJob, project.id, reload],
  );
  // The user still looks at this page and waits: the same order again, which the core starts once. Later, they decide.
  useEffect(() => {
    const again = lost.current;
    if (conn !== "open" || busy !== "lost" || !again) return;
    if (Date.now() - again.at < RESEND_MS) void send(again.order, again.at);
    else {
      lost.current = null;
      setBusy("");
    }
  }, [conn, busy, send]);

  const criteria = d.criteria.map((c) => c.trim()).filter(Boolean);
  const filled = d.goal.trim() !== "" && criteria.length > 0;
  const start = () => {
    const at = Date.now();
    const sent = { id: d.sent?.id ?? newRequestId(), at };
    keep({ ...d, sent }); // first: the app can end before the answer
    void send({ project: project.id, goal: d.goal, criteria, request_id: sent.id, ...(d.defaultModel ? { default_model: true } : {}), ...(d.cli ? { cli: d.cli } : {}) }, at);
  };
  const add = () => {
    set({ criteria: [...d.criteria, ""] });
    requestAnimationFrame(() => list.current?.querySelector<HTMLInputElement>("li:last-child input")?.focus());
  };
  const { model, effort } = (cli === "claude" ? project : project[cli]) ?? {};
  const usual = { cli, ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
  const ai = jobAi({ cli });

  return (
    <form
      className="job-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (filled && !busy && check?.ready && conn === "open") start();
      }}
    >
      {d.sent && !busy && <p className="card warn">This may not have been sent: the connection was lost. Look for it on the home screen, or send it again below. It will not start twice.</p>}
      <label className="field">
        <span>{t("jobs.form.ai")}</span>
        <select
          value={cli}
          disabled={busy !== ""}
          onChange={(e) => {
            const { cli: _other, defaultModel: _its, sent: _changed, ...rest } = d;
            keep({ ...rest, ...(e.target.value === "claude" ? {} : { cli: e.target.value as JobDraft["cli"] }) });
          }}
        >
          {JOB_CLIS.map((c) => (
            <option key={c} value={c}>
              {jobAi({ cli: c })}
            </option>
          ))}
        </select>
      </label>
      <Ready check={check} ai={ai} error={checkError} reload={reload} onJob={onJob} />
      <label className="field">
        <span>{t("jobs.form.goal")}</span>
        <textarea rows={6} value={d.goal} maxLength={GOAL_MAX} disabled={busy !== ""} placeholder={t("jobs.form.goalHint")} onChange={(e) => set({ goal: e.target.value })} />
      </label>
      <fieldset className="field" disabled={busy !== ""}>
        <legend>{t("jobs.form.criteria")}</legend>
        <ol ref={list}>
          {d.criteria.map((c, i) => (
            <li key={i}>
              <input
                type="text"
                value={c}
                maxLength={CRITERION_MAX}
                enterKeyHint="next"
                aria-label={t("jobs.form.criterion", { n: i + 1 })}
                placeholder={i === 0 ? t("jobs.form.criterionHint") : undefined}
                onChange={(e) => set({ criteria: d.criteria.map((x, k) => (k === i ? e.target.value : x)) })}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault(); // not the whole form: that gives the job
                  if (c.trim() && i === d.criteria.length - 1 && d.criteria.length < MAX_CRITERIA) add();
                }}
              />
              {d.criteria.length > 1 && (
                <button type="button" className="icon" aria-label={t("jobs.form.remove", { n: i + 1 })} onClick={() => set({ criteria: d.criteria.filter((_, k) => k !== i) })}>
                  <X size={18} aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ol>
        {d.criteria.length < MAX_CRITERIA && (
          <button type="button" className="plain" onClick={add}>
            <Plus size={16} aria-hidden /> {t("jobs.form.add")}
          </button>
        )}
      </fieldset>
      {model || effort ? (
        <label className="check">
          <input type="checkbox" checked={!d.defaultModel} disabled={busy !== ""} onChange={(e) => set({ defaultModel: !e.target.checked })} />
          <span>
            {nextLabel(usual)}
            <span className="muted small">As the last job with {ai} in this project. Off: {ai}'s default model.</span>
          </span>
        </label>
      ) : (
        <p className="muted small">{nextLabel(usual)}. To use another one, give the first job with {ai} in Studio: later ones follow it.</p>
      )}
      {error && (
        <p className="err" role="alert">
          {t("jobs.form.startFailed", { error })}
        </p>
      )}
      {busy && (
        <p className="muted" role="status">
          {busy === "lost" ? "The connection was lost. This is sent again as soon as it is back." : t("jobs.form.startingHint")}
        </p>
      )}
      <div className="actions">
        <button type="submit" className="primary" disabled={!filled || busy !== "" || !check?.ready || conn !== "open"}>
          {busy ? t("jobs.form.starting") : d.sent ? "Send again" : t("jobs.form.start")}
        </button>
      </div>
    </form>
  );
}

function Ready({ check, ai, error, reload, onJob }: { check: PhoneJobCheck | null; ai: string; error: string; reload: () => void; onJob: (id: string) => void }) {
  if (error)
    return (
      <p className="err" role="alert">
        {error}{" "}
        <button type="button" onClick={reload}>
          {t("jobs.retry")}
        </button>
      </p>
    );
  if (!check) return <p className="muted">{t("jobs.form.checking")}</p>;
  const { start } = check;
  return (
    <div className="ready" aria-live="polite">
      {!check.ready && (
        <section className="card warn">
          <h3>{t("jobs.form.notReady")}</h3>
          {check.problems.map((code) => (
            <p key={code}>{problemText(code, ai)}</p>
          ))}
          <div className="actions">
            {check.job && (
              <button type="button" onClick={() => onJob(check.job!)}>
                {t("jobs.form.openRunning")}
              </button>
            )}
            <button type="button" onClick={reload}>
              Check again
            </button>
          </div>
        </section>
      )}
      {start && (
        <p>
          Starts from {start.branch ? <code>{start.branch}</code> : "a commit on no branch"}: <Said text={start.title} />
        </p>
      )}
      {start && !start.on_github && <p className="note small">This commit does not seem to be on GitHub yet. A draft pull request for the result can then only be opened in Studio.</p>}
      {check.uncommitted > 0 && <p className="note small">{t("jobs.form.uncommitted", { n: check.uncommitted })}</p>}
      {check.ready && check.checks === "none" && <p className="note small">{t("jobs.form.noChecks")}</p>}
    </div>
  );
}
