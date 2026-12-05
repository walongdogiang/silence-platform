import { useEffect, useRef, useState } from "react";
import { History, TriangleAlert } from "lucide-react";
import { useT, type MsgKey } from "../i18n";
import { needsChecklist, pickedFiles, rewindFileCount, rewindRows, type RewindGroup, type RewindPreview, type RewindRow } from "../rewindPlan";

/** What the user picked: cut the conversation (`rewind` only) and/or put back `files`. */
export type RewindChoice = { code: boolean; files: string[] };

export type RewindDialogProps = {
  /** `rewind` = "Rewind to here" (conversation, code optional); `code` = "Restore code to here" (code only). */
  mode: "rewind" | "code";
  /** User messages the cut drops (`rewind`). */
  messages: number;
  /** `session.rewind_preview`; a failed call is passed as `{…, unavailable: <error>}`. */
  preview: RewindPreview;
  onResult: (choice: RewindChoice | null) => void;
};

const GROUP_LABEL: Record<RewindGroup, MsgKey> = {
  restore: "rewind.groupRestore",
  remove: "rewind.groupRemove",
  other: "rewind.groupOther",
  conflict: "rewind.groupConflict",
};

/**
 * Rewind dialog (T-103.14, spec docs/frontend/chat.md → "Rewind và trả code"). A plain confirm when
 * every file is one the AI changed; a ticked file list when some were changed by commands (`other`,
 * ticked) or again after the AI (`conflict`, not ticked). Focus starts on Cancel; Esc / backdrop = Cancel.
 */
export function RewindDialog(props: RewindDialogProps) {
  const t = useT();
  const boxRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const { onResult, preview, mode } = props;
  const count = rewindFileCount(preview);
  const canCode = !preview.unavailable && count > 0;
  const [code, setCode] = useState(canCode);
  const [rows, setRows] = useState<RewindRow[]>(() => rewindRows(preview));
  const list = canCode && code && needsChecklist(preview);
  const picked = pickedFiles(rows);
  // "Restore code to here" with nothing to put back is only a notice.
  const notice = mode === "code" && !canCode;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onResult(null);
        return;
      }
      if (e.key === "Tab") {
        const els = Array.from(boxRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)") ?? []);
        if (!els.length) return;
        const first = els[0];
        const last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [onResult]);

  const summary = t("rewind.summary", { restore: preview.restore.length + preview.other.length, remove: preview.remove.length });
  let body: string;
  if (mode === "rewind") body = t(props.messages > 1 ? "rewind.bodyMany" : "rewind.bodyOne", { count: props.messages });
  else if (preview.unavailable) body = t("rewind.unavailable", { reason: preview.unavailable });
  else if (!count) body = t("rewind.nothing");
  else body = t("rewind.codeBody");

  function toggle(path: string) {
    setRows((rs) => rs.map((r) => (r.path === path ? { ...r, picked: !r.picked } : r)));
  }

  const confirmDisabled = mode === "code" ? !picked.length : false;
  return (
    <div className="unsaved-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onResult(null)}>
      <div
        ref={boxRef}
        className="unsaved-dialog delete-chat-dialog rewind-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="rewind-title"
        aria-describedby="rewind-body"
      >
        <h3 id="rewind-title">
          <span className="confirm-ico danger">
            <History size={16} aria-hidden />
          </span>
          {t(mode === "rewind" ? "rewind.title" : "rewind.codeTitle")}
        </h3>
        <p id="rewind-body">{body}</p>
        {mode === "rewind" && preview.unavailable ? (
          <p className="rewind-note">{t("rewind.unavailable", { reason: preview.unavailable })}</p>
        ) : null}
        {mode === "rewind" && canCode ? (
          <label className="rewind-code">
            <input type="checkbox" checked={code} onChange={(e) => setCode(e.target.checked)} />
            {t(count > 1 ? "rewind.alsoCode" : "rewind.alsoCodeOne", { count })}
          </label>
        ) : null}
        {canCode && code && !list ? <p className="rewind-note">{summary}</p> : null}
        {list ? (
          <>
            <p className="rewind-note">{t("rewind.pick")}</p>
            <ul className="rewind-list" aria-label={t("rewind.filesLabel")}>
              {rows.map((r, i) => (
                <li key={r.path} className={r.group === "conflict" ? "conflict" : undefined}>
                  {i === 0 || rows[i - 1].group !== r.group ? (
                    <div className="rewind-group">
                      {r.group === "conflict" ? <TriangleAlert size={12} aria-hidden /> : null}
                      {t(GROUP_LABEL[r.group])}
                    </div>
                  ) : null}
                  <label>
                    <input type="checkbox" checked={r.picked} onChange={() => toggle(r.path)} />
                    <code>{r.path}</code>
                  </label>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <div className="unsaved-actions">
          <button type="button" className="btn-light" ref={cancelRef} onClick={() => onResult(null)}>
            {t(notice ? "common.close" : "common.cancel")}
          </button>
          {notice ? null : (
            <button
              type="button"
              className="btn-light danger delete-chat-confirm"
              disabled={confirmDisabled}
              onClick={() => onResult({ code: canCode && code && picked.length > 0, files: canCode && code ? picked : [] })}
            >
              {t(mode === "rewind" ? "app.rewindDo" : "rewind.codeDo")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
