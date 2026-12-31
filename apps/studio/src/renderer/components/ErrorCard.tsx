import { AlertCircle, RotateCcw, ShieldCheck, Terminal } from "lucide-react";
import { useContext, useSyncExternalStore } from "react";
import { errorCopy, errorDetail } from "../errorCopy";
import { useT } from "../i18n";
import { CommandContext, type CommandActions, verifyCard } from "../runs";
import type { ErrorInfo } from "../types";

/** Thẻ lỗi inline trong lượt chat. Không toast/dialog; chi tiết kỹ thuật thu gọn. */
export function ErrorCard(props: {
  message: string;
  info?: ErrorInfo;
  /** Extra line under the body, e.g. an approval card that expired with the turn (T-107). */
  note?: string;
  retryDisabled?: boolean;
  onRetry?: () => void;
  /** The open chat, when this is its last turn: where Verify opens its terminal (T-417). */
  chat?: string;
}) {
  const t = useT();
  const actions = useContext(CommandContext);
  const { info, chat } = props;
  const verify = info?.code === "verify_required" && info.cli && !info.account?.saved && chat && actions ? { chat, cli: info.cli, account: info.account ?? {}, actions } : null;
  const c = errorCopy(props.info, t, props.message);
  return (
    <div className="msg-error" role="alert">
      <div className="msg-error-head">
        <AlertCircle size={15} />
        <b>{c.title}</b>
      </div>
      <p className="msg-error-body">{c.body}</p>
      {props.note ? <p className="msg-error-body">{props.note}</p> : null}
      <p className="msg-error-hint">{(verify ? t("err.VERIFY.hint.button") : c.hint).split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}</p>
      {verify ? (
        <Verify {...verify} retryDisabled={props.retryDisabled} onRetry={props.onRetry} />
      ) : c.canRetry && props.onRetry ? (
        <div className="row">
          <Retry main disabled={props.retryDisabled} onRetry={props.onRetry} />
        </div>
      ) : null}
      <details className="msg-error-detail">
        <summary>{t("err.details")}</summary>
        <pre>{errorDetail(props.info, props.message)}</pre>
      </details>
    </div>
  );
}

function Retry(props: { main: boolean; disabled?: boolean; onRetry: () => void }) {
  const t = useT();
  return (
    <button type="button" className={`perm-btn ${props.main ? "perm-allow" : "perm-ghost"} sm`} disabled={props.disabled} onClick={props.onRetry}>
      <RotateCcw size={12} /> {t("err.retry")}
    </button>
  );
}

/** Verify opens `agy` in the terminal; once it was opened, Retry is what comes next. */
function Verify(props: { chat: string; cli: string; account: NonNullable<ErrorInfo["account"]>; actions: CommandActions; retryDisabled?: boolean; onRetry?: () => void }) {
  const t = useT();
  const { runs, onShow } = props.actions;
  const card = () => runs.card(verifyCard(props.chat));
  const s = useSyncExternalStore(runs.subscribe, card, card);
  const open = s.kind === "run" && !s.run.ended;
  const next = s.kind === "run" || (s.kind === "note" && s.note === "other_account");
  const go = async () => {
    const run = open ? s.run.run_id : await runs.verify(props.chat, props.cli, props.account);
    if (run) onShow(run);
  };
  return (
    <>
      {s.kind === "note" ? <p className="msg-error-body" role="status">{s.note === "other_account" ? t("err.VERIFY.other_account") : t(`cmd.${s.note}`, { detail: s.detail ?? "" })}</p> : null}
      <div className="row">
        <button type="button" className={`perm-btn ${next ? "perm-ghost" : "perm-allow"} sm`} disabled={s.kind === "starting"} onClick={() => void go()}>
          {open ? <Terminal size={12} /> : <ShieldCheck size={12} />} {t(open ? "err.VERIFY.show" : "err.VERIFY.button")}
        </button>
        {props.onRetry ? <Retry main={next} disabled={props.retryDisabled} onRetry={props.onRetry} /> : null}
      </div>
    </>
  );
}
