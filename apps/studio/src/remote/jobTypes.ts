// Copies of the `PhoneJob*` and `Push*` types of `packages/protocol`, explained there (T-280.10).
import type { JobEvent, JobFileChange, JobRecord, JobSummary, JobWatchFile } from "../renderer/types";

export type PhoneJobSummary = Pick<JobSummary, "id" | "project" | "title" | "state" | "step" | "reason" | "created_at" | "ended_at" | "checks" | "in_sandbox" | "rescuing" | "wait" | "paused"> & { result?: { finished: boolean; files: number } };
export type PhoneJob = Omit<JobRecord, "root" | "result"> & { result?: { finished: boolean; files: JobFileChange[]; total: number; ignored: string[]; branch?: string } };
export type PhoneJobGet = { job: PhoneJob; events: JobEvent[]; watch: JobWatchFile[] };
export type PhoneJobDiff = { diff?: string; masked?: boolean; too_big?: boolean; secret_file?: boolean };
export type PushStatus = { key: string; phone: "this" | "other" | "none" | "gone" };
export type PushTest = { ok: true } | { ok: false; error: string };
