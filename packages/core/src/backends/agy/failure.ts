// Why agy gave up (T-280.5; agy 1.6.0 against its real API without a network, and against a made-up one, 2026-12-25). It ends a
// turn that failed like any other, `end_turn`, and says so only in its answer: `⚠ agent executor error: … Error 429, Message: …`.
// While it still tries again it says nothing; its log has the same words (`retryLog.ts`).
import type { BackendErrorCode } from "../types.js";

export interface AgyFailure {
  code: BackendErrorCode;
  message: string;
  outage?: "network" | "overloaded";
}

const KINDS: Array<[RegExp, Pick<AgyFailure, "code" | "outage">]> = [
  // First: a request that never arrived names no status of its own. The last words: offline agy opens a conversation, but has no models to set.
  [/dial tcp|proxyconnect|connectex|wsarecv|wsasend|no such host|connection (?:was |re)|\bEOF\b|TLS handshake|i\/o timeout|Client\.Timeout|network is unreachable|connection lost|context deadline exceeded|GOAWAY|without an active model/i, { code: "network", outage: "network" }],
  [/RESOURCE_EXHAUSTED|QUOTA_EXHAUSTED|\b429\b|exhausted your|quota (?:reached|exceeded)|credits balance/i, { code: "quota_exhausted" }],
  [/UNAUTHENTICATED|\b401\b|Authentication required|not (?:logged|signed) in|not logged into|invalid_grant/i, { code: "auth_required" }],
  [/\b50[0-4]\b|\b529\b|UNAVAILABLE|DEADLINE_EXCEEDED|overloaded|capacity|Status: INTERNAL/i, { code: "overloaded", outage: "overloaded" }],
];

export function failureOf(words: string): AgyFailure {
  const kind = KINDS.find(([re]) => re.test(words))?.[1] ?? { code: "api_error" as const };
  return { ...kind, message: words.trim().slice(0, 1000) };
}

/** The end of an answer that is agy's own report of a failure, and the text before it. */
export function splitFailure(answer: string): { text: string; failure?: AgyFailure } {
  const m = /(?:^|\n)[ \t]*⚠ agent executor error: ([\s\S]+)$/.exec(answer);
  return m ? { text: answer.slice(0, m.index), failure: failureOf(m[1]!) } : { text: answer };
}

const REPORT = "⚠ agent executor error: ";

/** How much of a growing answer can be shown: a last line that is, or can still become, agy's report of a failure waits. */
export function shownLength(answer: string): number {
  const at = answer.search(/(?:^|\n)[ \t]*⚠ agent executor error: /);
  if (at >= 0) return at;
  const line = answer.lastIndexOf("\n") + 1;
  const last = answer.slice(line).trimStart();
  return last && REPORT.startsWith(last) ? line : answer.length;
}
