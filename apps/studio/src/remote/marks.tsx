// Marks of the phone app (T-327.2). A dot says how a chat stands, a pull request icon where its code is; in a card a filled
// shape says what the user is asked for. Each meaning has its own shape or place, so that no colour is needed to tell them apart.
import { CircleAlert, CircleCheck, CircleX, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, Lock, MessageCircleQuestion, TriangleAlert } from "lucide-react";
import type { ChatItem } from "./chatState";
import type { Dot as DotKind } from "./homeState";

const DOT: Record<Exclude<DotKind, "none">, string> = { wait: "Waiting for you", run: "Working", new: "Done, not seen yet", failed: "Failed", stopped: "Stopped" };

export const Dot = ({ kind }: { kind: DotKind }) => (kind === "none" ? <span className="mark" /> : <span className="mark" role="img" aria-label={DOT[kind]}><span className={`dot-${kind}`} /></span>);

export const NeedIcon = () => <CircleAlert className="i-wait solid" size={22} aria-hidden />;
export const AskIcon = () => <MessageCircleQuestion className="i-wait solid" size={22} aria-hidden />;
export const LookIcon = () => <TriangleAlert className="i-wait solid" size={22} aria-hidden />;
export const OkIcon = () => <CircleCheck className="i-ok solid" size={20} aria-hidden />;
export const BadIcon = () => <CircleX className="i-bad solid" size={20} aria-hidden />;
export const LockIcon = () => <Lock className="i-lock" size={17} aria-hidden />;

type Pr = NonNullable<ChatItem["prs"]>[number];
const PR = {
  open: { Icon: GitPullRequest, label: "Open pull request" },
  draft: { Icon: GitPullRequestDraft, label: "Draft pull request" },
  merged: { Icon: GitMerge, label: "Merged pull request" },
  closed: { Icon: GitPullRequestClosed, label: "Closed pull request" },
};
const standing = (p: Pr): keyof typeof PR => (p.state === "open" && p.draft ? "draft" : p.state);

/** One icon for a chat's pull requests: the one still going on, else the latest; with their number when there are several. */
export function PrMark({ prs }: { prs: Pr[] }) {
  if (!prs.length) return null;
  const one = prs.find((p) => p.state === "open") ?? prs[prs.length - 1]!;
  const { Icon, label } = PR[standing(one)];
  return (
    <span className={`pr ${standing(one)}`} role="img" aria-label={`${label} #${one.number}${prs.length > 1 ? `, ${prs.length} in all` : ""}`}>
      <Icon size={20} aria-hidden />
      {prs.length > 1 && prs.length}
    </span>
  );
}
