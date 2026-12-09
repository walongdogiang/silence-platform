// Automatic review card (T-103.8, T-133, docs/frontend/chat.md "Review card"): how `review` events become
// one chat line per review, and the texts of the card. Pure: no React, no RPC.
import type { T } from "./i18n";
import type { ChatLine } from "./models";
import type { ReviewerState } from "./types";

export type ReviewLine = Extract<ChatLine, { kind: "review" }>;

/** Add a `review` event as a line, or update the line of the same review id (later phases win, missing fields keep the earlier value). */
export function mergeReview(lines: ChatLine[], line: ReviewLine): ChatLine[] {
  const i = lines.findIndex((x) => x.kind === "review" && x.id === line.id);
  if (i < 0) return [...lines, line];
  const prev = lines[i] as ReviewLine;
  const kept = Object.fromEntries(Object.entries(line).filter(([, v]) => v !== undefined)) as Partial<ReviewLine>;
  const next = [...lines];
  next[i] = { ...prev, ...kept };
  return next;
}

/** "Codex", "Claude", "Antigravity". */
export function cliName(cli: string | undefined): string {
  return cli === "codex" ? "Codex" : cli === "agy" ? "Antigravity" : cli === "claude" ? "Claude" : cli ?? "";
}

/** "Codex · gpt-5.5". */
export function reviewerName(r: { cli: string; model: string }): string {
  return `${cliName(r.cli)} · ${r.model}`;
}

/** Headline of the card. One reviewer that ran is named with its model; several are counted. */
export function reviewTitle(l: ReviewLine, t: T): string {
  const rs = l.reviewers;
  if (rs?.length) {
    const ran = rs.filter((r) => r.phase !== "skipped");
    const n = ran.length;
    const one = n <= 1;
    const name = reviewerName(ran[0] ?? rs[0]!);
    const k = l.findings?.length ?? 0;
    if (l.phase === "running") return one ? t("review.running", { who: name }) : t("review.runningMany", { n });
    if (l.phase === "fixing") return one ? t("review.fixing", { who: name, n: k }) : t("review.fixingMany", { n, k });
    if (l.phase === "skipped") return t("review.skipped");
    if (l.phase === "failed") return one ? t("review.failed", { who: name }) : t("review.failedMany");
    if (k) return one ? t("review.done", { who: name, n: k }) : t("review.doneMany", { n, k });
    if (one && l.raw) return t("review.unstructured", { who: name });
    return one ? t("review.clean", { who: name }) : t("review.cleanMany", { n });
  }
  // A card saved before T-133: one reviewer, no model.
  const who = cliName(l.reviewer);
  if (l.phase === "running") return t("review.running", { who });
  if (l.phase === "fixing") return t("review.fixing", { who, n: l.findings?.length ?? 0 });
  if (l.phase === "skipped") return t("review.skipped");
  if (l.phase === "failed") return t("review.failed", { who });
  return l.findings?.length ? t("review.done", { who, n: l.findings.length }) : l.raw ? t("review.unstructured", { who }) : t("review.clean", { who });
}

/** Why the review did not run or ended early, in the UI language (the core sends fixed codes). */
export function reviewReason(reason: string, t: T): string {
  switch (reason) {
    case "secret":
      return t("review.why.secret");
    case "no_git":
      return t("review.why.noGit");
    case "budget":
      return t("review.why.budget");
    case "daily_limit":
      return t("review.why.daily");
    case "timeout":
      return t("review.why.timeout");
    case "quota":
      return t("review.why.quota");
    case "stopped":
      return t("review.why.stopped");
    case "unavailable":
      return t("review.why.unavailable");
    // The CLI said so when it last ran as a side AI (T-173).
    case "not_installed":
      return t("review.why.notInstalled");
    case "login":
      return t("review.why.login");
    default:
      return reason;
  }
}

/**
 * One line per reviewer under the headline, when the headline does not tell it all: several reviewers,
 * or one that was skipped or failed while another ran. Empty for one reviewer or an old card.
 */
export function reviewerLines(l: ReviewLine, t: T): Array<{ key: string; name: string; text: string; phase: ReviewerState["phase"] }> {
  const rs = l.reviewers ?? [];
  if (rs.length < 2) return [];
  return rs.map((r) => ({
    key: `${r.cli}:${r.model}`,
    name: reviewerName(r),
    phase: r.phase,
    text:
      r.phase === "running"
        ? t("review.state.running")
        : r.phase === "skipped"
          ? t("review.state.skipped", { why: reviewReason(r.reason ?? "", t) })
          : r.phase === "failed"
            ? t("review.state.failed", { why: reviewReason(r.reason ?? "", t) })
            : r.raw
              ? t("review.state.unstructured")
              : t("review.state.done", { n: r.findings ?? 0 }),
  }));
}
