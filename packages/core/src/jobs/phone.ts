// What the phone gets of an away job (T-280.10): chosen fields only, so that a new field of the record does not go out by
// itself, and every text masked. The record in memory is not masked (`JobStore` does that on the way to the disk).
import { isSecret } from "../risk/classify.js";
import { redactBroad } from "../store/redact.js";
import { redactNamed } from "../store/redactNamed.js";
import { ErrorCodes, RpcFailure } from "../api/jsonrpc.js";
import type { PhonePinState } from "../phone/settings.js";
import { type JobPush, PHONE_FILES, PushError, type PushPlan, type PushProblemCode, type PushSecret } from "./publish.js";
import { JobError, JobRefused } from "./runner.js";
import type { JobCheck, JobEvent, JobRecord, JobStartPoint, JobSummary } from "./types.js";
import type { WatchFile } from "./watch.js";

const EVENTS = 40;
const EVENT_CHARS = 1000;

/**
 * Values the logs keep because they may be code. Only for the phone: masking too much costs nothing there, Studio shows it all.
 * `keep` is the part before the secret, which stays.
 */
const WIDER: RegExp[] = [
  // `"password": "…"`, `AWS_SECRET_ACCESS_KEY=…`, `DB_PASS: …`; in JSON text the quotes are escaped.
  /(?<keep>(?:api[_-]?key|access[_-]?key|private[_-]?key|account[_-]?key|secret|token|passw(?:or)?d|passphrase|credential|pwd|(?<![a-z])pass(?![a-z]))[\w-]{0,40}(?:\\{0,3}["'`])?\s{0,20}[:=]\s{0,20})(?:\\{0,3}"[^"\n]{3,}?"|'[^'\n]{3,}?'|`[^`\n]{3,}?`|[^\s"'`,;]{8,})/gi,
  /(?<keep><[\w:.-]{0,40}(?:password|secret|token|api[_-]?key)[\w:.-]{0,40}>)[^<\n]{3,}/gi,
  /(?<keep>\b[a-z][a-z0-9+.-]{1,20}:\/\/)[^\s:@/"']{0,100}:[^\s@/"']{1,200}(?=@)/gi,
  /\b(?:[srp]k_(?:live|test)_|whsec_|xox[a-z]-|xapp-|glpat-|npm_|hf_|SG\.|ya29\.)[\w.-]{10,}/g,
  /\bAIza[\w-]{30,}/g,
  /\beyJ[\w-]{10,4096}\.[\w-]{10,}(?:\.[\w-]*)?/g,
];
/** A line of nothing but base64: the middle of a key whose BEGIN line is not in this part of the diff. */
const BARE_KEY = /^([ \t]*)[A-Za-z0-9+/]{40,}={0,2}[ \t\r]*$/gm;

export function phoneText(text: string): string {
  let out = redactBroad(text, true, true);
  for (const re of WIDER) out = out.replace(re, (...m: unknown[]) => `${(m.at(-1) as { keep?: string }).keep ?? ""}[REDACTED]`);
  return redactNamed(out.replace(BARE_KEY, "$1[REDACTED]")); // last, so that it only adds to the above
}

function phoneValue<T>(v: T): T {
  if (typeof v === "string") return phoneText(v) as T;
  if (Array.isArray(v)) return v.map(phoneValue) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, phoneValue(x)])) as T;
  return v;
}

export type PhoneJobSummary = Pick<JobSummary, "id" | "project" | "title" | "cli" | "state" | "step" | "reason" | "created_at" | "ended_at" | "checks" | "in_sandbox" | "rescuing" | "wait" | "paused"> & { result?: { finished: boolean; files: number } };
export type PhoneJob = Pick<JobRecord, "id" | "project" | "title" | "goal" | "criteria" | "cli" | "model" | "effort" | "state" | "step" | "reason" | "detail" | "summary" | "created_at" | "ended_at" | "in_sandbox" | "refused" | "wait" | "paused"> & {
  checks?: Pick<NonNullable<JobRecord["checks"]>, "state" | "stale" | "results" | "changed">;
  /** `files`: the first ones of `total`; the place in the list is the `index` of `job.diff`. */
  result?: Pick<NonNullable<JobRecord["result"]>, "finished" | "files" | "ignored" | "branch" | "push" | "push_error"> & { total: number };
};

/** The named fields that are there. */
function pick<T extends object, K extends keyof T>(from: T, ...keys: K[]): Pick<T, K> {
  return Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]])) as Pick<T, K>;
}

export function phoneSummary(j: JobSummary): PhoneJobSummary {
  return phoneValue({
    ...pick(j, "id", "project", "title", "cli", "state", "step", "reason", "created_at", "ended_at", "checks", "in_sandbox", "rescuing", "wait", "paused"),
    ...(j.result ? { result: pick(j.result, "finished", "files") } : {}),
  });
}

interface PhoneJobGet {
  job: PhoneJob;
  events: JobEvent[];
  watch: WatchFile[];
  /** Its project may be used from the phone. */
  allowed: boolean;
  left_ms?: number;
  rescuing?: true;
  pushing?: true;
}

/** Where a result is on GitHub. Names GitHub gave, and the link must work: only the branch of the project is masked. */
export const phonePush = (p: JobPush): JobPush => ({ ...pick(p, "repo", "branch", "pushed", "pr"), base: phoneText(p.base) });

export function phoneJob(got: { job: JobRecord; events: JobEvent[]; watch: WatchFile[]; left_ms?: number; rescuing?: true; pushing?: true }, allowed: boolean): PhoneJobGet {
  const { job: j } = got;
  // The core's own words name the project's folder, and with it the user.
  const here = (text: string) => [j.root, j.git_dir].reduce<string>((t, dir) => (dir ? t.replaceAll(dir, j.project).replaceAll(dir.replaceAll("\\", "/"), j.project) : t), text);
  const { checks, result } = j;
  const job: PhoneJob = {
    ...pick(j, "id", "project", "title", "goal", "criteria", "cli", "model", "effort", "state", "step", "reason", "detail", "summary", "created_at", "ended_at", "in_sandbox", "refused", "wait", "paused"),
    ...(checks ? { checks: pick(checks, "state", "stale", "results", "changed") } : {}),
    ...(result ? { result: { ...pick(result, "finished", "ignored", "branch", "push_error"), files: result.files.slice(0, PHONE_FILES), total: result.files.length } } : {}),
  };
  // Masked before it is cut: half a key fits no pattern.
  const events = got.events.slice(-EVENTS).map((e) => {
    const text = phoneText(here(e.text));
    return { ...e, text: text.length > EVENT_CHARS ? `${text.slice(0, EVENT_CHARS)}…` : text };
  });
  if (job.detail) job.detail = here(job.detail);
  const out = phoneValue(job);
  if (result?.push) out.result!.push = phonePush(result.push);
  return { job: out, events, watch: phoneValue(got.watch), allowed, ...pick(got, "left_ms", "rescuing", "pushing") };
}

export type PhonePushPlan = Pick<PushPlan, "ready" | "repo" | "public" | "branch" | "base" | "unpushed" | "more" | "runs" | "secrets" | "pushed" | "token"> & {
  problem?: PushProblemCode;
  /** Only when `ready`: word for word what will be public. */
  title?: string;
  body?: string;
  pin: PhonePinState;
};

/**
 * What a push would send, for the phone (T-280.14). The text of the pull request is not masked: a plan that is `ready` was
 * looked through for secrets, and the user has to read just what will stand there. All else is masked as everywhere.
 */
export function phonePlan(plan: PushPlan, pin: PhonePinState): PhonePushPlan {
  const { title, body, problem, base, ready } = plan;
  return {
    ...pick(plan, "ready", "repo", "public", "branch", "more", "pushed", "token"),
    ...(base === undefined ? {} : { base: phoneText(base) }),
    unpushed: plan.unpushed.map((c) => ({ ...c, title: phoneText(c.title) })),
    runs: phoneValue(plan.runs.slice(0, PHONE_FILES)),
    // Not the commit: a bare one looks like a key.
    secrets: plan.secrets.map((s): PushSecret => ({ ...phoneValue(s), ...pick(s, "commit") })),
    ...(problem ? { problem: problem.code } : {}),
    ...(ready ? { title, body } : {}),
    pin,
  };
}

/** Can a job start, for the phone: codes only, the core's sentences have folders in them. */
export function phoneCheck(c: JobCheck, start: JobStartPoint | null) {
  return {
    ready: c.ready,
    problems: c.problems.map((p) => p.code),
    uncommitted: c.uncommitted,
    checks: c.checks,
    ...(c.job ? { job: c.job } : {}),
    ...(start ? { start: phoneValue(start) } : {}),
  };
}

/**
 * What the phone hears when an order fails: a code, for which the app has a sentence. Words go along only where they are
 * known to name no folder: those of the core about the order itself.
 */
export function phoneError(e: unknown): RpcFailure {
  const fail = (code: string, message = "see Studio on the computer", rpc: number = ErrorCodes.InvalidRequest) => new RpcFailure(rpc, message, { code });
  if (e instanceof RpcFailure) {
    const known = (e.data as { code?: unknown } | undefined)?.code;
    return typeof known === "string" ? e : new RpcFailure(e.code, phoneText(e.message), { code: "invalid" });
  }
  if (e instanceof JobRefused) return fail(e.problems[0]?.code ?? "internal");
  if (e instanceof PushError) return fail(e.code); // git's and GitHub's words are in the job's events
  if (e instanceof JobError) return e.code === "folder_gone" ? fail(e.code) : fail(e.code, phoneText(e.message));
  return fail("internal");
}

/** Files whose name says that they hold secrets: their changes stay on the computer. */
export const staysHere = (file: string): boolean => isSecret(file);

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * One file's `git diff-tree -p` with secrets masked, line for line: the phone counts the lines (`parseGitPatch`) and
 * shows nothing when they do not add up. The file before and the file after are masked each as one text, without the
 * diff's signs, so that a key of many lines or a value on the next line is found. `whole`: the two files, to find also what
 * begins above the lines of the diff.
 */
export function phoneDiff(diff: string, whole?: { before: string; after: string }): { diff: string; masked?: true } {
  const hidden = [whole?.before, whole?.after].map((text) => {
    if (text === undefined) return null;
    const [real, safe] = [text.split("\n"), phoneText(text).split("\n")];
    // `undefined`: nothing to hide in this line.
    return real.map((l, n) => (real.length !== safe.length ? "[REDACTED]" : l === safe[n] ? undefined : safe[n]));
  });
  const lines = diff.split("\n");
  const out = [...lines];
  let i = 0;
  while (i < lines.length) {
    const h = HUNK.exec(lines[i]!);
    out[i] = phoneText(lines[i]!);
    i++;
    if (!h) continue;
    let [oldLeft, newLeft] = [Number(h[2] ?? 1), Number(h[4] ?? 1)];
    const first = [Number(h[1]) - 1, Number(h[3]) - 1];
    const before: number[] = [];
    const after: number[] = [];
    for (; i < lines.length && (oldLeft > 0 || newLeft > 0); i++) {
      const sign = lines[i]![0];
      if (sign === "\\") continue;
      if (sign !== "+") (before.push(i), oldLeft--);
      if (sign !== "-") (after.push(i), newLeft--);
    }
    for (const [s, side] of [before, after].entries()) {
      const text = phoneText(side.map((n) => lines[n]!.slice(1)).join("\n")).split("\n");
      side.forEach((n, k) => {
        const safe = hidden[s]?.[first[s]! + k] ?? text[k]!;
        if (safe !== lines[n]!.slice(1)) out[n] = lines[n]![0]! + safe;
      });
    }
  }
  const masked = out.join("\n");
  return masked === diff ? { diff } : { diff: masked, masked: true };
}
