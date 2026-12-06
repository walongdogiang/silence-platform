// Automatic review card (T-103.8, docs/frontend/chat.md "Review card"): how `review` events become one
// chat line per review, and the texts of the card. Pure: no React, no RPC.
import type { T } from "./i18n";
import type { ChatLine } from "./models";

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

/** Company that gets the code when `cli` reviews: the consent question names it. */
export function companyOf(cli: string): string {
  return cli === "codex" ? "OpenAI" : cli === "agy" ? "Google" : "Anthropic";
}

/** Headline of the card. */
export function reviewTitle(l: ReviewLine, t: T): string {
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
    default:
      return reason;
  }
}

/** The other company's CLI the writer's own CLI stood in for, when the user was not asked yet. */
export function consentAsk(l: ReviewLine, writer: string | undefined, consent: Partial<Record<string, boolean>>): string | null {
  if (l.fallback !== "no_consent" || !writer) return null;
  const other = writer === "claude" ? "codex" : "claude";
  return consent[other] === undefined ? other : null;
}
