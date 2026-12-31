import { AlertCircle, CheckCircle2, RotateCcw, ShieldCheck, Terminal } from "lucide-react";
import { useContext, useSyncExternalStore } from "react";
import { aiName } from "../ais";
import { errorCopy, errorDetail, ofSettings, ofTerminal } from "../errorCopy";
import { useT } from "../i18n";
import { CommandContext, type CommandActions, verifyCard } from "../runs";
import type { ErrorInfo } from "../types";
import { SignInSteps, useSignIn } from "./SignInSteps";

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
  // While Google waits, agy says elsewhere only that nobody is signed in: the same way out.
  const login = info?.code === "auth_required";
  const verify = info?.cli && ofTerminal(info) && chat && actions ? { chat, cli: info.cli, login, account: info.account ?? {}, actions } : null;
  const signIn = info?.cli && ofSettings(info) && chat ? { cli: info.cli, account: info.account ?? {} } : null;
  const c = errorCopy(props.info, t, props.message);
  return (
    <div className="msg-error" role="alert">
      <div className="msg-error-head">
        <AlertCircle size={15} />
        <b>{c.title}</b>
      </div>
      <p className="msg-error-body">{c.body}</p>
      {props.note ? <p className="msg-error-body">{props.note}</p> : null}
      {signIn ? null : <p className="msg-error-hint">{coded(verify ? t(login ? "err.VERIFY.hint.login" : "err.VERIFY.hint.button") : c.hint)}</p>}
      {verify ? (
        <Verify {...verify} retryDisabled={props.retryDisabled} onRetry={props.onRetry} />
      ) : signIn ? (
        <SignIn {...signIn} retryDisabled={props.retryDisabled} onRetry={props.onRetry} />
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

/** Commands in a text stand between backticks. */
const coded = (text: string) => text.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));

function Retry(props: { main: boolean; disabled?: boolean; onRetry: () => void }) {
  const t = useT();
  return (
    <button type="button" className={`perm-btn ${props.main ? "perm-allow" : "perm-ghost"} sm`} disabled={props.disabled} onClick={props.onRetry}>
      <RotateCcw size={12} /> {t("err.retry")}
    </button>
  );
}

/**
 * Verify opens `agy` in the terminal. Once that closes, or on Check, the AI is asked: only its answer makes this green, and Retry the next step.
 */
function Verify(props: { chat: string; cli: string; login: boolean; account: NonNullable<ErrorInfo["account"]>; actions: CommandActions; retryDisabled?: boolean; onRetry?: () => void }) {
  const t = useT();
  const { runs, onShow } = props.actions;
  const card = () => runs.card(verifyCard(props.chat));
  const found = () => runs.checked(props.chat);
  const s = useSyncExternalStore(runs.subscribe, card, card);
  const check = useSyncExternalStore(runs.subscribe, found, found);
  const open = s.kind === "run" && !s.run.ended;
  const checking = check?.kind === "checking";
  const ok = check?.kind === "ok" || (!check && s.kind === "note" && s.note === "other_account");
  const go = async () => {
    const run = open ? s.run.run_id : await runs.verify(props.chat, props.cli, props.account);
    if (run) onShow(run);
  };
  const note = s.kind === "note" && !check ? (s.note === "other_account" ? t("err.VERIFY.other_account") : t(`cmd.${s.note}`, { detail: s.detail ?? "" })) : "";
  return (
    <>
      {note ? <p className="msg-error-body" role="status">{note}</p> : null}
      {check?.kind === "ok" ? (
        <p className="msg-error-ok" role="status"><CheckCircle2 size={13} /> {t(props.login ? "err.VERIFY.ok.login" : "err.VERIFY.ok")}</p>
      ) : check ? (
        <p className="msg-error-body" role="status">{coded(check.kind === "checking" ? t("err.VERIFY.checking") : t(`err.VERIFY.bad.${check.why}`, { detail: check.detail ?? "" }))}</p>
      ) : null}
      <div className="row">
        {ok ? null : (
          <button type="button" className={`perm-btn ${open || checking ? "perm-ghost" : "perm-allow"} sm`} disabled={s.kind === "starting" || (checking && !open)} onClick={() => void go()}>
            {open ? <Terminal size={12} /> : <ShieldCheck size={12} />} {t(open ? "err.VERIFY.show" : props.login ? "err.VERIFY.open" : "err.VERIFY.button")}
          </button>
        )}
        {!ok && (check || s.kind === "run") ? (
          <button type="button" className={`perm-btn ${open || checking ? "perm-allow" : "perm-ghost"} sm`} disabled={checking} onClick={() => void runs.check(props.chat, props.cli)}>
            {t("err.VERIFY.check")}
          </button>
        ) : null}
        {props.onRetry && !checking ? <Retry main={ok} disabled={props.retryDisabled} onRetry={props.onRetry} /> : null}
      </div>
    </>
  );
}

/** An account added in Settings (T-421): Verify signs in to it again, with the steps of Settings → Accounts, and no terminal. */
function SignIn(props: { cli: string; account: NonNullable<ErrorInfo["account"]>; retryDisabled?: boolean; onRetry?: () => void }) {
  const t = useT();
  const ai = aiName(props.cli);
  const s = useSignIn(props.cli, props.account);
  const ok = s.end?.ok === true;
  if (s.login?.verify || s.login?.checking)
    return (
      <>
        {s.end && !s.end.ok ? <p className="msg-error-body" role="status">{s.end.text}</p> : null}
        <SignInSteps login={s.login} ai={ai} look={{ main: "perm-btn perm-allow sm", other: "perm-btn perm-ghost sm" }} busy={s.busy} onOpen={s.open} onContinue={s.goOn} onCancel={s.cancel} />
      </>
    );
  if (s.login)
    return (
      <>
        <p className="msg-error-body" role="status">{t("signIn.browser", { account: props.account.email ?? t("err.VERIFY.account") })}</p>
        <div className="row"><button type="button" className="perm-btn perm-ghost sm" onClick={s.cancel}>{t("common.cancel")}</button></div>
      </>
    );
  return (
    <>
      {s.end?.ok ? (
        <p className="msg-error-ok" role="status"><CheckCircle2 size={13} /> {t("signIn.answers", { ai })}</p>
      ) : (
        <>
          <p className="msg-error-hint">{t("err.VERIFY.hint.signIn", { account: props.account.email ?? t("err.VERIFY.account") })}</p>
          {s.end ? <p className="msg-error-body" role="status">{s.end.text}</p> : null}
        </>
      )}
      <div className="row">
        {ok ? null : (
          <button type="button" className="perm-btn perm-allow sm" disabled={s.busy} onClick={() => void s.start()}>
            <ShieldCheck size={12} /> {t("err.VERIFY.button")}
          </button>
        )}
        {props.onRetry ? <Retry main={ok} disabled={props.retryDisabled} onRetry={props.onRetry} /> : null}
      </div>
    </>
  );
}
