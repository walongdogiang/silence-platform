import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from "lucide-react";
import type { PrKind } from "../prBadge";

/** GitHub's shape for a PR's state; the colour comes from `PR_TONE`. */
export function PrIcon(props: { kind: PrKind; size?: number }) {
  const size = props.size ?? 12;
  if (props.kind === "merged") return <GitMerge size={size} aria-hidden />;
  if (props.kind === "closed") return <GitPullRequestClosed size={size} aria-hidden />;
  if (props.kind === "draft") return <GitPullRequestDraft size={size} aria-hidden />;
  return <GitPullRequest size={size} aria-hidden />;
}
