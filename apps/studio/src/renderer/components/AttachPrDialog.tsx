import { GitPullRequest } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT, type T } from "../i18n";
import type { PrAttachResult } from "../types";

/** The sentence for a refused `pr.attach` (T-194); `null` when it was attached. */
export function attachPrError(res: PrAttachResult, tr: T): string | null {
  if (res.ok) return null;
  switch (res.reason) {
    case "invalid_url":
      return tr("pr.attachInvalidUrl");
    case "no_folder":
      return tr("pr.attachNoFolder");
    case "no_repo":
      return tr("pr.attachNoRepo");
    case "other_repo":
      return tr("pr.attachOtherRepo", { repos: (res.repos ?? []).join(", ") });
    case "not_found":
      return tr("pr.attachNotFound");
    case "gh_missing":
      return tr("pr.attachGhMissing");
    default:
      return tr("pr.attachGhFailed");
  }
}

/**
 * History ⋯ → Attach PR… (T-194, spec docs/frontend/status.md → Huy hiệu PR): paste a PR link, the core checks
 * it (`pr.attach`). Same frame as `SummarizeDialog`. Focus starts on the field; Enter = Attach; Esc / backdrop =
 * Cancel. A refusal stays in the dialog under the field, the pasted text kept for fixing; success closes it and
 * the badge comes with `pr.changed`.
 */
export function AttachPrDialog(props: { onAttach: (url: string) => Promise<PrAttachResult>; onClose: () => void }) {
  const t = useT();
  const boxRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const { onClose, onAttach } = props;
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    alive.current = true;
    const opener = document.activeElement as HTMLElement | null;
    fieldRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === "Tab") {
        const els = Array.from(boxRef.current?.querySelectorAll<HTMLElement>("input:not(:disabled), button:not(:disabled)") ?? []);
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
      alive.current = false;
      window.removeEventListener("keydown", onKey, true);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [onClose]);

  const submit = async () => {
    if (busy || !url.trim()) return;
    setBusy(true);
    setError("");
    let msg: string | null;
    try {
      msg = attachPrError(await onAttach(url.trim()), t);
    } catch (e) {
      msg = t("pr.attachFailed", { error: e instanceof Error ? e.message : String(e) });
    }
    if (!alive.current) return;
    if (msg === null) return onClose();
    setBusy(false);
    setError(msg);
    requestAnimationFrame(() => fieldRef.current?.focus());
  };

  return (
    <div className="unsaved-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={boxRef} className="unsaved-dialog delete-chat-dialog" role="dialog" aria-modal="true" aria-labelledby="attach-pr-title" aria-describedby="attach-pr-body">
        <h3 id="attach-pr-title">
          <span className="confirm-ico">
            <GitPullRequest size={16} aria-hidden />
          </span>
          {t("pr.attachTitle")}
        </h3>
        <p id="attach-pr-body">{t("pr.attachBody")}</p>
        <div className="attach-pr-field">
          <label htmlFor="attach-pr-url">{t("pr.attachLabel")}</label>
          <input
            id="attach-pr-url"
            ref={fieldRef}
            type="url"
            value={url}
            disabled={busy}
            spellCheck={false}
            placeholder={t("pr.attachHint")}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "attach-pr-error" : undefined}
            onChange={(e) => {
              setUrl(e.target.value);
              if (error) setError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submit();
              }
            }}
          />
          {error ? (
            <p id="attach-pr-error" className="attach-pr-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="unsaved-actions">
          <button type="button" className="btn-light" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className="btn-solid" disabled={busy || !url.trim()} onClick={() => void submit()}>
            {t(busy ? "pr.attachChecking" : "pr.attachDo")}
          </button>
        </div>
      </div>
    </div>
  );
}
