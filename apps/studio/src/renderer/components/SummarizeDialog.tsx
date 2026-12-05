import { useEffect, useRef, useState } from "react";
import { ListCollapse } from "lucide-react";
import { useT } from "../i18n";

export type SummarizeDialogProps = {
  /** `from` = this message and after; `upto` = the messages before it. */
  range: "from" | "upto";
  /** User messages the summary replaces. */
  messages: number;
  /** `null` = cancelled; otherwise the optional focus for the summary. */
  onResult: (choice: { instructions: string } | null) => void;
};

/**
 * "Summarize from here / up to here" confirm (T-103.13, spec docs/frontend/chat.md → "Tóm tắt từ đây /
 * tới đây"). Same frame as `RewindDialog`; an optional "Add context" field like Claude CLI's rewind menu.
 * Focus starts on the field; Esc / backdrop = Cancel; Ctrl/Cmd+Enter = Summarize.
 */
export function SummarizeDialog(props: SummarizeDialogProps) {
  const t = useT();
  const boxRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const { onResult } = props;
  const [instructions, setInstructions] = useState("");

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    fieldRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onResult(null);
        return;
      }
      if (e.key === "Tab") {
        const els = Array.from(boxRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled), textarea") ?? []);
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

  const submit = () => onResult({ instructions: instructions.trim() });
  return (
    <div className="unsaved-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onResult(null)}>
      <div ref={boxRef} className="unsaved-dialog delete-chat-dialog rewind-dialog" role="dialog" aria-modal="true" aria-labelledby="summarize-title" aria-describedby="summarize-body">
        <h3 id="summarize-title">
          <span className="confirm-ico">
            <ListCollapse size={16} aria-hidden />
          </span>
          {t(props.range === "from" ? "summarize.titleFrom" : "summarize.titleUpto")}
        </h3>
        <p id="summarize-body">{props.messages === 1 ? t("summarize.bodyOne") : t("summarize.body", { count: props.messages })}</p>
        <label className="summarize-context">
          {t("summarize.context")}
          <textarea
            ref={fieldRef}
            rows={2}
            value={instructions}
            placeholder={t("summarize.contextHint")}
            onChange={(e) => setInstructions(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                submit();
              }
            }}
          />
        </label>
        <div className="unsaved-actions">
          <button type="button" className="btn-light" onClick={() => onResult(null)}>
            {t("common.cancel")}
          </button>
          <button type="button" className="btn-light" onClick={submit}>
            {t("summarize.do")}
          </button>
        </div>
      </div>
    </div>
  );
}
