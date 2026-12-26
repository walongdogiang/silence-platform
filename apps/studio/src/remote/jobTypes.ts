// Copies of the `PhoneJob*` and `Push*` types of `packages/protocol`, explained there (T-280.10, T-280.7, T-280.14).
import type { JobCli, JobEvent, JobFileChange, JobPush, JobPushPlan, JobRecord, JobSummary, JobWatchFile } from "../renderer/types";

export type PhoneJobSummary = Pick<JobSummary, "id" | "project" | "title" | "cli" | "state" | "step" | "reason" | "created_at" | "ended_at" | "checks" | "in_sandbox" | "rescuing" | "wait" | "paused"> & { result?: { finished: boolean; files: number } };
export type PhoneJob = Omit<JobRecord, "root" | "result"> & { result?: { finished: boolean; files: JobFileChange[]; total: number; ignored: string[]; branch?: string; push?: JobPush; push_error?: string } };
export type PhoneJobGet = { job: PhoneJob; events: JobEvent[]; watch: JobWatchFile[]; allowed: boolean; left_ms?: number; rescuing?: true; pushing?: true };
export type PhonePushPlan = Omit<JobPushPlan, "problem" | "title" | "body"> & { problem?: string; title?: string; body?: string; pin: "none" | "set" | "locked" };
export type PhoneProject = { id: string; name: string; model?: string; effort?: string; codex?: { model?: string; effort?: string }; agy?: { model?: string; effort?: string } };
export type PhoneJobCheck = { ready: boolean; problems: string[]; uncommitted: number; checks: "user" | "repo" | "none"; job?: string; start?: { branch?: string; title: string; on_github: boolean } };
export type PhoneJobStart = { project: string; goal: string; criteria: string[]; request_id: string; default_model?: true; cli?: JobCli };
/** Also `TurnDiffResult`, of a turn of a chat; only that one can be `gone`. */
export type PhoneJobDiff = { diff?: string; masked?: boolean; too_big?: boolean; secret_file?: boolean; gone?: boolean };
export type PushStatus = { key: string; phone: "this" | "other" | "none" | "gone" };
export type PushTest = { ok: true } | { ok: false; error: string };
