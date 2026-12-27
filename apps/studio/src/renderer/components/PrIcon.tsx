import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from "lucide-react";
import type { PrKind } from "../prBadge";

/** GitHub's shape for a PR's state, drawn thick so it reads small (T-372.2); the colour comes from `PR_TONE`. */
export function PrIcon(props: { kind: PrKind; size?: number }) {
  const p = { size: props.size ?? 15, strokeWidth: 2.5, "aria-hidden": true } as const;
  if (props.kind === "merged") return <GitMerge {...p} />;
  if (props.kind === "closed") return <GitPullRequestClosed {...p} />;
  if (props.kind === "draft") return <GitPullRequestDraft {...p} />;
  return <GitPullRequest {...p} />;
}
