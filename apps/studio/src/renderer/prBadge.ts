// PR badge of a chat row in the history rail (T-101): which PR to show, its state word, colour and tooltip.
// Data comes from the core (`pr.list` / `pr.changed`); nothing here talks to GitHub.
import type { T } from "./i18n";
import type { ChatThread } from "./models";
import type { PrInfo } from "./types";

/** One word per PR, first match wins: merged, closed, conflict, CI failed, draft, CI running, open. */
export type PrKind = "merged" | "closed" | "conflict" | "ci_failed" | "draft" | "ci_running" | "open";
/** Colour of the badge: `--pr-merged`, `--text-muted`, `--error`, `--success`. */
export type PrTone = "merged" | "muted" | "error" | "ok";

export function prKind(p: PrInfo): PrKind {
  if (p.state === "merged") return "merged";
  if (p.state === "closed") return "closed";
  if (p.conflict) return "conflict";
  if (p.checks === "fail") return "ci_failed";
  if (p.draft) return "draft";
  if (p.checks === "pending") return "ci_running";
  return "open";
}

export const PR_TONE: Record<PrKind, PrTone> = {
  merged: "merged",
  closed: "muted",
  draft: "muted",
  conflict: "error",
  ci_failed: "error",
  ci_running: "ok",
  open: "ok",
};

const LABEL = {
  merged: "pr.merged",
  closed: "pr.closed",
  conflict: "pr.conflict",
  ci_failed: "pr.ciFailed",
  draft: "pr.draft",
  ci_running: "pr.ciRunning",
  open: "pr.open",
} as const;

/** Lower = shown first when a chat has several PRs: what needs you, then open work, then finished. */
const RANK: Record<PrKind, number> = { conflict: 0, ci_failed: 0, ci_running: 1, open: 1, draft: 2, merged: 3, closed: 4 };

/** The chat's PRs, most important first (ties: linked last first). */
export function sortPrs(prs: PrInfo[]): PrInfo[] {
  return [...prs].sort((a, b) => RANK[prKind(a)] - RANK[prKind(b)] || b.linked_at - a.linked_at);
}

/** PRs of each thread, by thread id, most important first (`ChatThread.sessionId` is the core's chat id). */
export function prsByThread(threads: Pick<ChatThread, "id" | "sessionId">[], prs: PrInfo[]): Record<string, PrInfo[]> {
  if (!prs.length) return {};
  const bySession = new Map<string, PrInfo[]>();
  for (const p of prs) for (const s of p.sessions) bySession.set(s, [...(bySession.get(s) ?? []), p]);
  const out: Record<string, PrInfo[]> = {};
  for (const t of threads) {
    const mine = t.sessionId ? bySession.get(t.sessionId) : undefined;
    if (mine?.length) out[t.id] = sortPrs(mine);
  }
  return out;
}

/** State word of one PR, with a note when it was never read or the last read failed. */
export function prStateText(p: PrInfo, tr: T): string {
  if (p.checked_at === undefined) return tr(p.error === "gh_missing" ? "pr.ghMissing" : "pr.notRead");
  const word = tr(LABEL[prKind(p)]);
  if (!p.error) return word;
  return `${word} · ${tr(p.error === "gh_missing" ? "pr.ghMissing" : "pr.readFailed")}`;
}

/**
 * One-line tooltip (the tooltip layer does not wrap). One PR: `#7 Title · owner/repo · Conflict · +3 −1`.
 * Several (already sorted): `2 PRs · #9 Conflict · #7 Merged`. Ends with the click hint.
 */
export function prTip(prs: PrInfo[], tr: T): string {
  if (prs.length === 1) {
    const p = prs[0]!;
    const parts = [`#${p.number}${p.title ? ` ${p.title}` : ""}`, p.repo, prStateText(p, tr)];
    if (p.checked_at !== undefined && (p.additions || p.deletions)) parts.push(`+${p.additions} −${p.deletions}`);
    return `${parts.join(" · ")} — ${tr("pr.openOnGitHub")}`;
  }
  return `${[tr("pr.many", { count: prs.length }), ...prs.map((p) => `#${p.number} ${prStateText(p, tr)}`)].join(" · ")} — ${tr("pr.openOnGitHub")}`;
}

/** Whether one of these PRs has a conflict or failed CI. */
export function prsNeedYou(prs: PrInfo[]): boolean {
  return prs.some((p) => PR_TONE[prKind(p)] === "error");
}

export type PrNote = { text: string; tone: PrTone; tip?: string; checks?: true };
export type PrRow = {
  /** State in words, for a screen reader. */
  word: string;
  size: boolean;
  /** After the number of a finished PR: "Merged" / "Closed". */
  end?: string;
  /** CI, whatever the icon says (a PR in conflict can have green checks). */
  dot?: { kind: "pass" | "pending" | "fail"; label: string };
  /** Lines under the number: what is wrong, or why the state may be old. */
  notes: PrNote[];
};

/** What one PR shows in the open chat's Changes block (T-351.1). The badge has room for one word, this has it all. */
export function prRow(p: PrInfo, tr: T): PrRow {
  const word = prStateText(p, tr);
  if (p.checked_at === undefined) return { word, size: false, notes: [{ text: word, tone: "muted" }] };
  const stale: PrNote[] = p.error ? [{ text: tr(p.error === "gh_missing" ? "pr.ghMissing" : "pr.readFailed"), tone: "muted" }] : [];
  if (p.state !== "open") return { word, size: false, end: tr(LABEL[prKind(p)]), notes: [] };
  const notes: PrNote[] = [];
  if (p.conflict) notes.push({ text: tr("changes.conflicts"), tone: "error" });
  if (p.checks === "fail") {
    const names = p.failed_checks ?? [];
    const text = !names.length ? tr("pr.ciFailed") : names.length === 1 ? tr("changes.failed", { name: names[0]! }) : tr("changes.failedMore", { name: names[0]!, count: names.length });
    notes.push({ text, tone: "error", tip: [...names.slice(0, 5), tr("changes.seeChecks")].join(" · "), checks: true });
  }
  if (p.draft) notes.push({ text: tr("pr.draft"), tone: "muted" });
  if (p.checks === "pending") notes.push({ text: tr("pr.ciRunning"), tone: "muted", tip: tr("changes.seeChecks"), checks: true });
  const label = p.checks === "pass" ? tr("changes.ciPassed") : tr(p.checks === "fail" ? "pr.ciFailed" : "pr.ciRunning");
  return { word, size: true, ...(p.checks === "none" ? {} : { dot: { kind: p.checks, label } }), notes: [...notes, ...stale] };
}
