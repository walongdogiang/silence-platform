import { UserX } from "lucide-react";
import { aiName } from "../ais";
import { useT } from "../i18n";
import type { AccountView, CliId } from "../types";
import { useFocusBack } from "./GoneAiBar";
import { MAX_ACCOUNTS } from "./QuotaBar";

/**
 * Above the message box when the chat's AI has no login it could run on (T-437.2): an account that is saved already is one click away, a new
 * one is signed in to in Settings. It only warns: the user may have signed in elsewhere just now, so a message can still go out.
 */
export function SignInBar(props: {
  cli: CliId;
  accounts: AccountView[];
  onUseAccount: (id: string) => void;
  onSignIn: () => void;
  switching: boolean;
  /** Why the account could not be taken. */
  error: string;
  onFocusLost: () => void;
}) {
  const t = useT();
  const bar = useFocusBack(props.onFocusLost);
  const saved = props.accounts.slice(0, MAX_ACCOUNTS);
  // A button that is disabled loses the focus: it goes to the message box before that.
  const main = "perm-btn perm-allow sm";
  return (
    <div ref={bar} className="quota-bar" role="status">
      <UserX size={14} aria-hidden />
      <span className="quota-bar-text">
        {t("signIn.out", { ai: aiName(props.cli) })}
        {props.switching ? <span className="muted"> · {t("quota.switching")}</span> : props.error ? <span role="alert"> · {props.error}</span> : null}
      </span>
      <span className="quota-bar-actions">
        {saved.map((a) => (
          <button key={a.id} type="button" className={saved.length === 1 ? main : "ghost"} title={a.email} disabled={props.switching} onClick={() => (props.onFocusLost(), props.onUseAccount(a.id))}>
            {t("quota.useAccount", { label: a.label })}
          </button>
        ))}
        <button type="button" className={saved.length ? "ghost" : main} disabled={props.switching} onClick={props.onSignIn}>
          {t("signIn.button")}
        </button>
      </span>
    </div>
  );
}
