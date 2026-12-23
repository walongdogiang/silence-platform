// What the screens say about an away job (T-280.9). Pure, no React and no Studio window: the phone app shows the same
// sentences (T-280.10).
import type { MsgKey, T } from "./i18n";
import type { JobChecks, JobEvent, JobReason, JobRecord, JobState, JobSummary } from "./types";

export type JobTone = "running" | "ok" | "you" | "bad" | "quiet";

export const MAX_CRITERIA = 5;
export const GOAL_MAX = 20_000;
export const CRITERION_MAX = 500;

const TONE: Record<JobState, JobTone> = { running: "running", done: "ok", needs_you: "you", stopped: "quiet", failed: "bad", interrupted: "quiet" };

export const jobTone = (j: { state: JobState }): JobTone => TONE[j.state];

/** A few words for a list: the step while it runs, else how it ended. */
export function jobStatus(j: Pick<JobSummary, "state" | "step" | "rescuing">, t: T): string {
  if (j.state === "running") return t(`jobs.step.${j.step}` as MsgKey);
  if (j.rescuing) return t("jobs.rescuing");
  return t(`jobs.state.${j.state}` as MsgKey);
}

/** The sentence on top of a job that is over. */
export function jobHeadline(j: Pick<JobRecord, "state" | "reason" | "checks">, t: T): string {
  if (j.state === "done") return t(j.checks?.state === "passed" ? "jobs.end.done" : "jobs.end.unchecked");
  return t(`jobs.end.${j.reason ?? ("internal" satisfies JobReason)}` as MsgKey);
}

/** What 5ilence's own checks say about the result as it is. */
export function checksShown(c: JobChecks | undefined): "passed" | "failed" | "unchecked" | "stale" {
  if (!c || c.state === "unchecked") return "unchecked";
  return c.stale ? "stale" : c.state;
}

export const jobTime = (j: Pick<JobSummary, "created_at" | "ended_at">, now: number): number => Math.max(0, (j.ended_at ? Date.parse(j.ended_at) : now) - Date.parse(j.created_at));

/** `45s`, `12m`, `1h 05m`. */
export function longTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** Name offered for the branch of a result: `job/<title>` without accents, else `job/<id>`. */
export function branchName(j: { id: string; title: string }): string {
  const slug = j.title
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 50)
    .replace(/^-+|-+$/g, "");
  return `job/${slug || j.id}`;
}

/** Events for reading: hosts the proxy refused become one entry at the end, they are mostly Claude's own telemetry. */
export function readEvents(events: JobEvent[]): { list: JobEvent[]; hosts: string[] } {
  const hosts: string[] = [];
  const list = events.filter((e) => {
    const host = e.kind === "problem" ? /^network: (\S+?):? /.exec(e.text)?.[1] : undefined;
    if (host && !hosts.includes(host)) hosts.push(host);
    return !host;
  });
  return { list, hosts };
}

/** Jobs that are over and were not opened since. */
export const unseenJobs = (jobs: JobSummary[], seen: string[]): JobSummary[] => jobs.filter((j) => j.state !== "running" && !seen.includes(j.id));
