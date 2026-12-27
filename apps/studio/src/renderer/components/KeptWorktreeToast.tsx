import { Info, X } from "lucide-react";
import { useT, type T } from "../i18n";

/** Why the core kept a deleted chat's worktree (`session.delete` → `kept_worktrees[].reason`, T-146). */
export type KeptReason = "dirty" | "unmerged" | "shared" | "failed";

/** `Kept the worktree of “Fix login”: it has uncommitted changes. Merge or delete it with git.` */
export function keptWorktreeText(t: T, title: string, reason: KeptReason): string {
  return t("history.keptWorktree", { title, reason: t(`history.keptWorktree.${reason}`) });
}

/**
 * Notice after a chat was deleted for good but its worktree still holds work (T-146): nothing else in the
 * app points at that folder now, so say why it stays and where it is. Stays until closed.
 */
export function KeptWorktreeToast(props: { title: string; path: string; reason: KeptReason; onClose: () => void }) {
  const t = useT();
  return (
    <div className="app-toast undo-toast kept-wt-toast" role="status" aria-live="polite">
      <Info size={14} strokeWidth={2} className="app-toast-ico" aria-hidden />
      <div className="kept-wt-body">
        <span>{keptWorktreeText(t, props.title, props.reason)}</span>
        <code className="kept-wt-path" title={props.path}>
          {props.path}
        </code>
      </div>
      <button type="button" className="undo-toast-close" title={t("common.close")} aria-label={t("common.close")} onClick={props.onClose}>
        <X size={13} aria-hidden />
      </button>
    </div>
  );
}
