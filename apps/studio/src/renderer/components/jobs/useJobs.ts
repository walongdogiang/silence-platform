import { useCallback, useEffect, useRef, useState } from "react";
import { latestOnly } from "../../latestOnly";
import { unseenJobs } from "../../jobs";
import { useSandbox } from "./useSandbox";
import type { JobChangedEvent, JobCli, JobGetResult, JobSummary } from "../../types";

export type JobDraft = { goal: string; criteria: string[]; cli: JobCli; model: string; effort: string };
export const EMPTY_DRAFT: JobDraft = { goal: "", criteria: [""], cli: "claude", model: "", effort: "auto" };
const SEEN_KEY = "silence.jobs.seen";

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function loadSeen(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function storeSeen(ids: string[]): void {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(ids));
  } catch {
    /* storage full: the dot comes back after a restart */
  }
}

export type JobsState = ReturnType<typeof useJobs>;

/**
 * Away jobs for the whole window (T-280.9): kept in App, so that the draft of each folder, an order that is still being
 * given and the title bar's dot do not depend on the page being open.
 */
export function useJobs(coreOn: boolean, onEnded: (job: JobSummary) => void) {
  const [jobs, setJobs] = useState<JobSummary[] | null>(null);
  const [error, setError] = useState("");
  const sandbox = useSandbox(coreOn);
  const [seen, setSeen] = useState(loadSeen);
  const [selected, setSelected] = useState<string | "new" | null>(null);
  const [drafts, setDrafts] = useState<Record<string, JobDraft>>({});
  /** Answers being written to a question of the AI, by job (T-280.6). */
  const [answers, setAnswers] = useState<Record<string, string>>({});
  /** The order being given (`job.start` answers once the job runs), or why the last one was refused. */
  const [start, setStart] = useState<{ workspace: string; busy: boolean; error?: string } | null>(null);
  const ended = useRef(onEnded);
  ended.current = onEnded;
  const known = useRef(new Map<string, JobSummary["state"]>());

  const take = useCallback((list: JobSummary[]) => {
    known.current = new Map(list.map((j) => [j.id, j.state]));
    setJobs(list);
    setError("");
  }, []);

  const reload = useCallback(() => {
    window.silence?.rpc("job.list").then(
      (r) => take((r as { jobs: JobSummary[] }).jobs),
      (e: unknown) => setError(errorText(e)),
    );
  }, [take]);
  useEffect(() => {
    if (coreOn) reload();
  }, [coreOn, reload]);

  useEffect(
    () =>
      window.silence?.onEvent((payload) => {
        const { jobs: all, job_changed: one } = payload as { jobs?: { jobs?: JobSummary[] }; job_changed?: JobChangedEvent };
        if (Array.isArray(all?.jobs)) take(all.jobs);
        if (!one) return;
        const { id, job } = one;
        if (!job) {
          known.current.delete(id);
          setJobs((xs) => xs && xs.filter((j) => j.id !== id));
          return;
        }
        if (known.current.get(id) === "running" && job.state !== "running") ended.current(job);
        known.current.set(id, job.state);
        setJobs((xs) => (xs?.some((j) => j.id === id) ? xs.map((j) => (j.id === id ? job : j)) : [job, ...(xs ?? [])]));
      }),
    [take],
  );

  const markSeen = useCallback((id: string) => {
    setSeen((xs) => {
      if (xs.includes(id)) return xs;
      // Ids of jobs thrown away long ago are not kept for ever.
      const next = [...xs, id].slice(-200);
      storeSeen(next);
      return next;
    });
  }, []);

  // A paused job that goes on is news again when it ends (T-280.4).
  useEffect(() => {
    const again = (jobs ?? []).filter((j) => j.state === "running" && seen.includes(j.id)).map((j) => j.id);
    if (!again.length) return;
    const next = seen.filter((id) => !again.includes(id));
    setSeen(next);
    storeSeen(next);
  }, [jobs, seen]);

  const setDraft = useCallback((workspace: string, d: JobDraft) => setDrafts((all) => ({ ...all, [workspace]: d })), []);

  const setAnswer = useCallback((id: string, text: string) => setAnswers((all) => ({ ...all, [id]: text })), []);

  const give = useCallback(async (workspace: string, d: JobDraft): Promise<void> => {
    setStart({ workspace, busy: true });
    try {
      const criteria = d.criteria.map((c) => c.trim()).filter(Boolean);
      const { id } = (await window.silence.rpc("job.start", { workspace, goal: d.goal.trim(), criteria, cli: d.cli, ...(d.model ? { model: d.model } : {}), ...(d.effort !== "auto" ? { effort: d.effort } : {}) })) as { id: string };
      setStart(null);
      setDrafts(({ [workspace]: _done, ...rest }) => rest);
      // Show it, unless the user went on to another job or the list. (What was selected may be a job thrown away since.)
      setSelected((s) => (s !== null && s !== "new" && (s === "list" || known.current.has(s)) ? s : id));
    } catch (e) {
      setStart({ workspace, busy: false, error: errorText(e) });
    }
  }, []);

  const list = jobs ?? [];
  return {
    jobs,
    error,
    reload,
    running: list.find((j) => j.state === "running") ?? null,
    unseen: jobs ? unseenJobs(list, seen).length : 0,
    seen,
    markSeen,
    selected,
    select: setSelected,
    drafts,
    setDraft,
    answers,
    setAnswer,
    start,
    give,
    sandbox,
  };
}

/** One job with its events. Asked again every 3 s while it runs: the core tells of steps, not of each command. */
export function useJob(summary: JobSummary): { data: JobGetResult | null; error: string; reload: () => void } {
  const [data, setData] = useState<JobGetResult | null>(null);
  const [error, setError] = useState("");
  const gate = useRef(latestOnly());
  const { id, state } = summary;
  const load = useCallback(() => {
    const newest = gate.current.begin();
    window.silence.rpc("job.get", { id }).then(
      (r) => {
        if (!newest()) return;
        setData(r as JobGetResult);
        setError("");
      },
      (e: unknown) => newest() && setError(errorText(e)),
    );
  }, [id]);
  // `summary` is a new object with every `job.changed` of this job.
  useEffect(() => load(), [load, summary]);
  useEffect(() => {
    if (state !== "running") return;
    const timer = setInterval(() => document.visibilityState === "visible" && load(), 3000);
    return () => clearInterval(timer);
  }, [load, state]);
  useEffect(() => {
    const g = gate.current;
    return () => g.cancel();
  }, []);
  return { data, error, reload: load };
}
