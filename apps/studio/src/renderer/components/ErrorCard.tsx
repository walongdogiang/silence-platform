import { AlertCircle, RotateCcw } from "lucide-react";
import { errorCopy, errorDetail } from "../errorCopy";
import { useT } from "../i18n";
import type { ErrorInfo } from "../types";

/** Thẻ lỗi inline trong lượt chat. Không toast/dialog; chi tiết kỹ thuật thu gọn. */
export function ErrorCard(props: {
  message: string;
  info?: ErrorInfo;
  /** Extra line under the body, e.g. an approval card that expired with the turn (T-107). */
  note?: string;
  retryDisabled?: boolean;
  onRetry?: () => void;
}) {
  const t = useT();
  const c = errorCopy(props.info, t, props.message);
  return (
    <div className="msg-error" role="alert">
      <div className="msg-error-head">
        <AlertCircle size={15} strokeWidth={1.75} />
        <b>{c.title}</b>
      </div>
      <p className="msg-error-body">{c.body}</p>
      {props.note ? <p className="msg-error-body">{props.note}</p> : null}
      <p className="msg-error-hint">{c.hint.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}</p>
      {c.canRetry && props.onRetry ? (
        <div className="row">
          <button type="button" className="perm-btn perm-allow sm" disabled={props.retryDisabled} onClick={props.onRetry}>
            <RotateCcw size={12} strokeWidth={1.75} /> {t("err.retry")}
          </button>
        </div>
      ) : null}
      <details className="msg-error-detail">
        <summary>{t("err.details")}</summary>
        <pre>{errorDetail(props.info, props.message)}</pre>
      </details>
    </div>
  );
}
