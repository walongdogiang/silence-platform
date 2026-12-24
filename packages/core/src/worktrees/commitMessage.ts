// T-174: the commit that `mergeWorktree` makes for leftover work gets a Conventional Commits message
// written by one short Claude call from the staged diff and the chat title. Anything wrong (call fails,
// times out, empty or malformed answer) returns null and the caller keeps the old `5ilence: <title>`.
import { looksLikeSecret } from "../sessions/personal.js";
import { redact } from "../store/redact.js";
import { redactPem } from "../store/redactPem.js";

/** Same shape as `SessionManagerOptions.oneShot` (the helper the lesson loop uses). */
export type CommitOneShot = (system: string, prompt: string, o: { model?: string; cwd: string }) => Promise<{ text: string }>;

export interface CommitMessageOptions {
  oneShot: CommitOneShot;
  /** Give up after this long; the merge must not wait on a model (default 20 s). */
  timeoutMs?: number;
  /** Cap on the diff text sent (default 12 000 characters). */
  maxDiffChars?: number;
  model?: string;
}

export const COMMIT_TIMEOUT_MS = 20_000;
export const COMMIT_MAX_DIFF_CHARS = 12_000;
const MAX_SUBJECT = 100;
const MAX_BODY = 1000;

export const COMMIT_SYSTEM = `You write one git commit message in Conventional Commits format.
Input: a chat title (what the user asked for), a file summary and a possibly truncated diff.
Reply with ONLY the message: a first line "<type>(<optional scope>): <subject>" in English, imperative, lower case after the colon, at most 72 characters; then optionally a blank line and a short body of at most 4 lines.
Types: feat, fix, docs, style, refactor, perf, test, build, ci, chore. No quotes, no code fences, no trailing period, no commentary. Never copy secrets, tokens or keys.`;

const FIRST_LINE = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([\w./ -]+\))?!?: \S/;

/** What the logs would mask counts too: a line (or a title) too many costs little here. */
const holdsAny = (text: string) => looksLikeSecret(text) || redact(text) !== text;

/**
 * Private key blocks (whole text first: only the BEGIN line looks like a secret) and lines that look like secrets never
 * reach the model. Only the first `max` characters are looked at line by line, the rest must be cut off (`capDiff`): a
 * diff of 16 MB would keep the core busy for seconds.
 */
export function redactDiff(diff: string, max: number): string {
  let size = 0;
  const line = (l: string) => {
    const out = size < max && holdsAny(l) ? "[line removed: looks like a secret]" : l;
    size += out.length + 1;
    return out;
  };
  return redactPem(diff).split("\n").map(line).join("\n");
}

/** Cut to `max` characters, saying so (the model should know it is not the whole diff). */
export function capDiff(diff: string, max: number): string {
  return diff.length <= max ? diff : `${diff.slice(0, max)}\n[diff truncated: ${diff.length - max} more characters not shown]`;
}

export function commitPrompt(title: string, stat: string, diff: string, maxDiffChars = COMMIT_MAX_DIFF_CHARS): string {
  const safeTitle = holdsAny(title) ? "chat changes" : title.slice(0, 200);
  return `Chat title: ${safeTitle}\n\nFiles:\n${redactDiff(stat, Infinity)}\n\nDiff:\n${capDiff(redactDiff(diff, maxDiffChars), maxDiffChars)}`;
}

/** The model's answer as a commit message, or null when it is not a usable Conventional Commits message. */
export function parseCommitMessage(text: string): string | null {
  const cleaned = text.replace(/^\s*```[a-z]*\n?/i, "").replace(/\n?```\s*$/, "").trim();
  const lines = cleaned.split("\n").map((l) => l.trimEnd());
  const subject = (lines[0] ?? "").trim().replace(/\.$/, "");
  if (!FIRST_LINE.test(subject) || subject.length > MAX_SUBJECT) return null;
  const body = lines.slice(1).join("\n").trim().slice(0, MAX_BODY);
  const message = body ? `${subject}\n\n${body}` : subject;
  return looksLikeSecret(message) ? null : message;
}

/** One bounded model call. Never throws: null means "use the fallback". */
export async function generateCommitMessage(cwd: string, title: string, stat: string, diff: string, o: CommitMessageOptions): Promise<string | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const prompt = commitPrompt(title, stat, diff, o.maxDiffChars ?? COMMIT_MAX_DIFF_CHARS);
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), o.timeoutMs ?? COMMIT_TIMEOUT_MS);
    });
    const res = await Promise.race([o.oneShot(COMMIT_SYSTEM, prompt, { model: o.model ?? "haiku", cwd }), timeout]);
    return parseCommitMessage(res.text);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
