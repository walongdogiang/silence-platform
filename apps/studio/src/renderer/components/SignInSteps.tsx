import { CheckCircle2, ExternalLink, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { useT, type T } from "../i18n";
import type { AccountsLogin, AccountsLoginEvent, AccountView, AccountAnswer } from "../types";

// Signing in to an account that the provider wants verified first (T-421): the steps in Settings → Accounts, where the card of a turn
// that failed over it leads too. The core keeps the page's link; `accounts.verify_open` has Studio's main process open it.

/** What the core says of the sign-in now, after `ev`. */
export function loginAfter(was: AccountsLogin | undefined, ev: AccountsLoginEvent): AccountsLogin | undefined {
  const base: AccountsLogin = { login_id: ev.login_id, ...(was?.expect ? { expect: was.expect } : {}) };
  if (ev.status === "url") return { ...base, url: ev.url };
  if (ev.status === "verify") return { ...base, verify: { link: ev.link, opened: ev.opened } };
  if (ev.status === "checking") return { ...base, checking: true };
  return undefined;
}

/** Why the AI did not answer on an account just signed in to. */
export function noAnswer(check: Extract<AccountAnswer, { state: "refused" }>, ai: string, t: T): string {
  return t(`signIn.bad.${check.why}`, { ai, detail: check.detail ?? "" });
}

export function Ready(props: { children: ReactNode }) {
  const t = useT();
  return (
    <>
      <span className="acct-ready"><CheckCircle2 size={12} aria-hidden="true" /> {t("signIn.ready")}</span> {props.children}
    </>
  );
}

/** The steps from "verify the account" on. */
export function SignInSteps(props: { login: AccountsLogin; ai: string; busy?: boolean; onOpen: () => void; onContinue: () => void; onCancel: () => void }) {
  const t = useT();
  const { login: l, ai } = props;
  if (l.checking) return <p className="sign-in-text" role="status">{t("signIn.checking", { ai })}</p>;
  if (!l.verify) return null;
  const { link, opened } = l.verify;
  const text = !link ? "signIn.noLink" : opened ? "signIn.opened" : "signIn.verify";
  return (
    <div className="sign-in">
      <span className="acct-verify">{t("verify.needed")}</span>
      <p className="sign-in-text" role="status">{t(text)}</p>
      <div className="sign-in-actions">
        <button type="button" className="btn-light" onClick={props.onCancel}>{t("common.cancel")}</button>
        {link ? (
          <button type="button" className={opened ? "btn-light" : "btn-strong"} disabled={props.busy} onClick={props.onOpen}>
            {opened ? <ExternalLink size={13} aria-hidden="true" /> : <ShieldCheck size={13} aria-hidden="true" />} {t(opened ? "signIn.openAgain" : "err.VERIFY.button")}
          </button>
        ) : null}
        {opened || !link ? <button type="button" className="btn-strong" disabled={props.busy} onClick={props.onContinue}>{t("signIn.continue")}</button> : null}
      </div>
    </div>
  );
}

/**
 * Verify on the card of a chat: begins the sign-in to that account and only then shows Settings → Accounts, the one place that has the
 * steps. When one is open already, that is what it shows.
 */
export async function signInInSettings(cli: string, email: string | undefined, show: () => void): Promise<void> {
  await window.silence.rpc("accounts.add", { cli, ...(email ? { expect: email } : {}) }).catch(() => undefined);
  show();
}

/** What the user reads when adding an account ended without one. */
export function failedText(reason: string, cli: string, t: T, detail?: string): string {
  if (reason === "cancelled") return t("accounts.login.cancelled");
  if (reason === "timeout") return t("accounts.login.timeout");
  if (reason === "same_account") return t("accounts.login.same", { cli });
  if (reason === "other_account") return t("signIn.otherAccount", { account: detail ?? t("err.VERIFY.account") });
  if (reason === "not_found") return t("accounts.login.notFound", { cli });
  return detail ? t("accounts.login.failedWhy", { cli, detail }) : t("accounts.login.failed", { cli });
}

/** Where an account just added stands. */
export function addedText(account: AccountView, check: AccountAnswer | undefined, ai: string, t: T): string {
  if (!check) return t("accounts.login.done", { label: account.label });
  if (check.state === "ok") return t(account.active ? "signIn.done.active" : "signIn.done", { label: account.label, ai });
  return `${t("accounts.login.done", { label: account.label })} ${noAnswer(check, ai, t)}`;
}
