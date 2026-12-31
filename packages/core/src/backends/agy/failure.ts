// Why agy gave up (T-280.5; agy 1.6.0 against its real API without a network, and against a made-up one, 2026-12-25). It ends a
// turn that failed like any other, `end_turn`, and says so only in its answer: `⚠ agent executor error: … Error 429, Message: …`.
// While it still tries again it says nothing; its log has the same words (`retryLog.ts`).
import type { BackendErrorCode } from "../types.js";
import { demandAt, demands, noLinks } from "./verify.js";

export interface AgyFailure {
  code: BackendErrorCode;
  message: string;
  outage?: "network" | "overloaded";
  /** When a limit resets (ms), if agy says. */
  resetsAt?: number;
}

const KINDS: Array<[RegExp, Pick<AgyFailure, "code" | "outage">]> = [
  // First: a request that never arrived names no status of its own. The last words: offline agy opens a conversation, but has no models to set.
  [/dial tcp|proxyconnect|connectex|wsarecv|wsasend|no such host|connection (?:was |re)|\bEOF\b|TLS handshake|i\/o timeout|Client\.Timeout|network is unreachable|connection lost|context deadline exceeded|GOAWAY|without an active model/i, { code: "network", outage: "network" }],
  [/RESOURCE_EXHAUSTED|QUOTA_EXHAUSTED|\b429\b|exhausted your|quota (?:reached|exceeded)|credits balance/i, { code: "quota_exhausted" }],
  [/UNAUTHENTICATED|\b401\b|Authentication required|not (?:logged|signed) in|not logged into|invalid_grant/i, { code: "auth_required" }],
  [/\b50[0-4]\b|\b529\b|UNAVAILABLE|DEADLINE_EXCEEDED|overloaded|capacity|Status: INTERNAL/i, { code: "overloaded", outage: "overloaded" }],
];

/** `Resets in 139h54m23s.`, `Your quota will reset after 2h10m0s.` */
function resetIn(words: string): number | undefined {
  const m = /\bresets? (?:in|after) (?=\d)(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)(?:\.\d+)?s)?(?![\w])/i.exec(words);
  if (!m) return undefined;
  const [d, h, min, sec] = m.slice(1).map((n) => Number(n ?? 0)) as [number, number, number, number];
  return (((d * 24 + h) * 60 + min) * 60 + sec) * 1000 || undefined;
}

export function failureOf(words: string, now = Date.now()): AgyFailure {
  const kind = (demands(words) ? { code: "verify_required" as const } : KINDS.find(([re]) => re.test(words))?.[1]) ?? { code: "api_error" as const };
  const wait = kind.code === "quota_exhausted" ? resetIn(words) : undefined;
  return { ...kind, message: (kind.code === "verify_required" ? noLinks(words) : words.trim()).slice(0, 1000), ...(wait !== undefined ? { resetsAt: now + wait } : {}) };
}

/**
 * agy's own reports, each the last thing of an answer: a failed call to its API, and the account's own limit (T-347: one line and
 * nothing else, `⚠ Individual quota reached. … Resets in 139h54m23s.`, seen on 1.6.0 on 2026-12-26).
 */
const REPORTS = ["⚠ agent executor error: ", "⚠ Individual quota reached."];
const REPORT = /(?:^|\n)[ \t]*⚠ (?:agent executor error: ([\s\S]+)|(Individual quota reached\.[^\n]*)\s*)$/;

/** The end of an answer that is agy's own report of a failure, and the text before it. */
export function splitFailure(answer: string): { text: string; failure?: AgyFailure } {
  const m = REPORT.exec(answer);
  if (m) return { text: answer.slice(0, m.index), failure: failureOf((m[1] ?? m[2])!) };
  const at = demandAt(answer);
  return at >= 0 ? { text: answer.slice(0, at), failure: { code: "verify_required", message: noLinks(answer.slice(at)) } } : { text: answer };
}

/** How much of a growing answer can be shown: a last line that is, or can still become, agy's report of a failure waits. */
export function shownLength(answer: string): number {
  const at = answer.search(REPORT);
  if (at >= 0) return at;
  const demand = demandAt(answer, true);
  if (demand >= 0) return demand;
  const line = answer.lastIndexOf("\n") + 1;
  const last = answer.slice(line).trimStart();
  return last && REPORTS.some((r) => r.startsWith(last)) ? line : answer.length;
}
