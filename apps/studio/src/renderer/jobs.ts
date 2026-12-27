// What the screens say about an away job (T-280.9). Pure, no React and no Studio window: the phone app shows the same
// sentences (T-280.10).
import { aiName, BUILT_IN_AIS, OLD_CHAT_AI } from "./ais";
import type { MsgKey, T } from "./i18n";
import type { JobChecks, JobCli, JobEvent, JobReason, JobRecord, JobState, JobSummary, JobWait } from "./types";

export type JobTone = "running" | "ok" | "you" | "bad" | "quiet";

export const MAX_CRITERIA = 5;
export const GOAL_MAX = 20_000;
export const CRITERION_MAX = 500;

const TONE: Record<JobState, JobTone> = { running: "running", done: "ok", needs_you: "you", stopped: "quiet", failed: "bad", interrupted: "quiet" };

export const jobTone = (j: { state: JobState }): JobTone => TONE[j.state];

/** The AIs a job can be given to; the first one unless the user picks. */
export const JOB_CLIS: readonly JobCli[] = BUILT_IN_AIS;
/** "Claude": the AI of a job. */
export const jobAi = (j: { cli?: JobCli }): string => aiName(j.cli ?? OLD_CHAT_AI);

/** A few words for a list: the step while it runs, else how it ended. */
export function jobStatus(j: Pick<JobSummary, "state" | "step" | "rescuing" | "wait"> & { cli?: JobCli }, t: T): string {
  if (jobWaits(j) && j.wait) return t(`jobs.waiting.${j.wait.why ?? "quota"}`, { ai: jobAi(j) });
  if (j.state === "running") return t(`jobs.step.${j.step}` as MsgKey);
  if (j.rescuing) return t("jobs.rescuing");
  return t(`jobs.state.${j.state}` as MsgKey);
}

/** It runs, but only waits for its AI: its usage limit (T-280.4), or an outage (T-280.11). */
export const jobWaits = (j: Pick<JobSummary, "state" | "step">): boolean => j.state === "running" && j.step === "waiting";

const PAUSED = ["question", "quota", "network", "overloaded", "auth", "core_stopped"] as const;

/** The sentence on top of a job that is over, or paused. */
export function jobHeadline(j: Pick<JobRecord, "state" | "reason" | "paused"> & { cli?: JobCli; checks?: JobChecks | JobSummary["checks"] }, t: T): string {
  if (j.paused) return t(`jobs.paused.${PAUSED.find((r) => r === j.reason) ?? "other"}`, { ai: jobAi(j) });
  if (j.state === "done") return t((typeof j.checks === "string" ? j.checks : j.checks?.state) === "passed" ? "jobs.end.done" : "jobs.end.unchecked");
  return t(`jobs.end.${j.reason ?? ("internal" satisfies JobReason)}` as MsgKey, { ai: jobAi(j) });
}

/** What 5ilence's own checks say about the result as it is. */
export function checksShown(c: JobChecks | undefined): "passed" | "failed" | "unchecked" | "stale" {
  if (!c || c.state === "unchecked") return "unchecked";
  return c.stale ? "stale" : c.state;
}

export const jobTime = (j: Pick<JobSummary, "created_at" | "ended_at">, now: number): number => Math.max(0, (j.ended_at ? Date.parse(j.ended_at) : now) - Date.parse(j.created_at));

/** `03:10`, or `Sat 26 Dec, 03:10` on another day than `now`. */
export function clockTime(iso: string, now: number, locale = "en-GB"): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === new Date(now).toDateString() ? time : `${jobDay(iso, locale)}, ${time}`;
}

/** `Sat 26 Dec` (`en-GB` alone puts a comma after the day of the week, or not, by its version). */
export function jobDay(iso: string, locale = "en-GB"): string {
  const at = new Date(iso);
  return `${at.toLocaleDateString(locale, { weekday: "short" })} ${at.toLocaleDateString(locale, { day: "numeric", month: "short" })}`;
}

/** What a waiting job waits for, and until when. */
export function waitText(w: JobWait, job: { cli?: JobCli }, now: number, t: T): string {
  const ai = jobAi(job);
  const retry = clockTime(w.retry_at, now, t("jobs.locale"));
  if (w.why) return t(`jobs.wait.${w.why}`, { ai, retry });
  if (!w.until) return t("jobs.wait.unknown", { ai, retry });
  const time = clockTime(w.until, now, t("jobs.locale"));
  // Later than the job may wait: it will not go on then.
  return Date.parse(w.retry_at) < Date.parse(w.until) ? t("jobs.wait.late", { ai, time, retry }) : t("jobs.wait.until", { ai, time });
}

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

/** Events for reading: hosts the proxy refused become one entry at the end, they are mostly the AI's own telemetry. */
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
