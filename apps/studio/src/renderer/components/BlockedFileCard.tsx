import { Lock } from "lucide-react";
import { blockedReason, type BlockedFile } from "../blockedFiles";
import { useT } from "../i18n";
import { vscodeTarget } from "../vscodeTarget";
import { VsCodeButton } from "./VsCodeButton";

/**
 * "The agent couldn't edit <file>" under a turn (T-218): a write the core refused (hard block, deny
 * rule, the user's Deny), or allowed after the file had changed (T-274; worded so that it stays true when
 * the agent edits the file later in the turn). Stays visible after the turn folds, so the user can fix the file in VS Code.
 * A file outside the chat's folders shows its full path and no button (main opens only files inside).
 */
export function BlockedFileCard(props: { file: BlockedFile; roots: (string | undefined)[] }) {
  const t = useT();
  const target = vscodeTarget(props.file.path, props.roots);
  const sep = (p: string) => p.split("\\").join("/");
  const shown = target ? sep(props.file.path).slice(sep(target.root).replace(/\/+$/, "").length + 1) : props.file.path;
  const reason = blockedReason(props.file.reason);
  return (
    <section className="blocked-file" aria-label={t("blocked.label")}>
      <Lock size={14} aria-hidden="true" />
      <div className="blocked-file-body">
        <div className="blocked-file-head">
          {props.file.by === "changed" ? (
            <>
              <code title={props.file.path}>{shown}</code> <span>{t("blocked.changed")}</span>
            </>
          ) : (
            <>
              <span>{t("blocked.title")}</span> <code title={props.file.path}>{shown}</code>
              <span className="blocked-file-by"> · {t(props.file.by === "user" ? "blocked.byUser" : props.file.by === "rule" ? "blocked.byRule" : "blocked.byPolicy")}</span>
            </>
          )}
        </div>
        {/* Only a deny rule says more (which rule); the policy text is the risk catalog's, not UI copy. */}
        {reason && props.file.by === "rule" ? <p className="blocked-file-reason">{reason}</p> : null}
        {!target ? <p className="blocked-file-reason">{t("blocked.outside")}</p> : null}
      </div>
      {target ? <VsCodeButton root={target.root} path={target.path} labeled="sm" /> : null}
    </section>
  );
}
