// Marks of the phone app (T-327.2). A dot says how a chat stands, a pull request icon where its code is; in a card a filled
// shape says what the user is asked for. Each meaning has its own shape or place, so that no colour is needed to tell them apart.
import { CircleAlert, CircleCheck, CircleX, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, Lock, MessageCircleQuestion, TriangleAlert } from "lucide-react";
import type { ChatItem } from "./chatState";
import type { Dot as DotKind } from "./homeState";
import { t } from "./i18n";

const DOT = { wait: "row.wait", run: "row.run", new: "dot.new", failed: "row.failed", stopped: "row.stopped" } as const satisfies Record<Exclude<DotKind, "none">, string>;

export const Dot = ({ kind }: { kind: DotKind }) => (kind === "none" ? <span className="mark" /> : <span className="mark" role="img" aria-label={t(DOT[kind])}><span className={`dot-${kind}`} /></span>);

export const NeedIcon = () => <CircleAlert className="i-wait solid" size={22} aria-hidden />;
export const AskIcon = () => <MessageCircleQuestion className="i-wait solid" size={22} aria-hidden />;
export const LookIcon = () => <TriangleAlert className="i-wait solid" size={22} aria-hidden />;
export const OkIcon = () => <CircleCheck className="i-ok solid" size={20} aria-hidden />;
export const BadIcon = () => <CircleX className="i-bad solid" size={20} aria-hidden />;
export const LockIcon = () => <Lock className="i-lock" size={17} aria-hidden />;

type Pr = NonNullable<ChatItem["prs"]>[number];
const PR = {
  open: { Icon: GitPullRequest, label: "pr.open" },
  draft: { Icon: GitPullRequestDraft, label: "pr.draft" },
  merged: { Icon: GitMerge, label: "pr.merged" },
  closed: { Icon: GitPullRequestClosed, label: "pr.closed" },
} as const;
const standing = (p: Pr): keyof typeof PR => (p.state === "open" && p.draft ? "draft" : p.state);

/** One icon for a chat's pull requests: the one still going on, else the latest; with their number when there are several. */
export function PrMark({ prs }: { prs: Pr[] }) {
  if (!prs.length) return null;
  const one = prs.find((p) => p.state === "open") ?? prs[prs.length - 1]!;
  const { Icon, label } = PR[standing(one)];
  return (
    <span className={`pr ${standing(one)}`} role="img" aria-label={t(prs.length > 1 ? "pr.many" : "pr.one", { what: t(label), n: one.number, all: prs.length })}>
      <Icon size={20} aria-hidden />
      {prs.length > 1 && prs.length}
    </span>
  );
}
