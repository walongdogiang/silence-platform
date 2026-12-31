import { CheckCircle2, ExternalLink, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { aiName } from "../ais";
import { useT, type T } from "../i18n";
import type { AccountsListResult, AccountsLogin, AccountsLoginEvent, AccountView, AccountAnswer } from "../types";

// Signing in to an account that the provider wants verified first (T-421): the same steps in Settings → Accounts and on the card of a
// turn that failed over it. The core keeps the page's link; `accounts.verify_open` has Studio's main process open it.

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

/** The steps from "verify the account" on. `look`: the buttons of where it stands. */
export function SignInSteps(props: { login: AccountsLogin; ai: string; look: { main: string; other: string }; busy?: boolean; onOpen: () => void; onContinue: () => void; onCancel: () => void }) {
  const t = useT();
  const { login: l, look, ai } = props;
  if (l.checking) return <p className="sign-in-text" role="status">{t("signIn.checking", { ai })}</p>;
  if (!l.verify) return null;
  const { link, opened } = l.verify;
  const text = !link ? "signIn.noLink" : opened ? "signIn.opened" : "signIn.verify";
  return (
    <div className="sign-in">
      <span className="acct-verify">{t("verify.needed")}</span>
      <p className="sign-in-text" role="status">{t(text)}</p>
      <div className="sign-in-actions">
        <button type="button" className={look.other} onClick={props.onCancel}>{t("common.cancel")}</button>
        {link ? (
          <button type="button" className={opened ? look.other : look.main} disabled={props.busy} onClick={props.onOpen}>
            {opened ? <ExternalLink size={13} aria-hidden="true" /> : <ShieldCheck size={13} aria-hidden="true" />} {t(opened ? "signIn.openAgain" : "err.VERIFY.button")}
          </button>
        ) : null}
        {opened || !link ? <button type="button" className={look.main} disabled={props.busy} onClick={props.onContinue}>{t("signIn.continue")}</button> : null}
      </div>
    </div>
  );
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The events of the one sign-in a card is about. Between the click and the core's answer nobody knows which that is, and one of Settings may
 * be under way: what comes then waits for the answer.
 */
export class OwnEvents {
  id: string | undefined;
  private waiting: AccountsLoginEvent[] | undefined;

  starting(): void {
    this.waiting = [];
  }

  /** The core's answer, or nothing when it refused; gives what is of this sign-in already. */
  started(id?: string): AccountsLoginEvent[] {
    const held = this.waiting ?? [];
    this.waiting = undefined;
    if (id === undefined) return [];
    this.id = id;
    return held.filter((ev) => ev.login_id === id);
  }

  /** Whether `ev` is to be shown now. */
  take(ev: AccountsLoginEvent): boolean {
    if (this.waiting) this.waiting.push(ev);
    return !this.waiting && ev.login_id === this.id;
  }
}

type End = { ok: true } | { ok: false; text: string };

/** The sign-in to `account` that this card began, or one to it that still goes on. */
export function useSignIn(cli: string, account: { email?: string }) {
  const t = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const { email } = account;
  const [login, setLogin] = useState<AccountsLogin>();
  const [end, setEnd] = useState<End>();
  const [busy, setBusy] = useState(false);
  const [mine] = useState(() => new OwnEvents());
  const ended = useRef<string | undefined>(undefined);

  const show = useCallback((ev: AccountsLoginEvent) => {
    if (ev.status === "done" || ev.status === "failed") ended.current = ev.login_id;
    setLogin((l) => loginAfter(l, ev));
    if (ev.status === "failed") setEnd({ ok: false, text: failedText(ev.reason, aiName(cli), tRef.current, ev.detail, email) });
    if (ev.status === "done") setEnd(!ev.check || ev.check.state === "ok" ? { ok: true } : { ok: false, text: noAnswer(ev.check, aiName(cli), tRef.current) });
  }, [cli, email]);

  useEffect(() => {
    let live = true;
    const same = (l: AccountsLogin | undefined) => l !== undefined && (l.login_id === mine.id || (email !== undefined && l.expect?.toLowerCase() === email.toLowerCase()));
    const off = window.silence?.onEvent((payload) => {
      const ev = (payload as { accounts_login?: AccountsLoginEvent }).accounts_login;
      if (ev && mine.take(ev)) show(ev);
    });
    // The chat was left and opened again meanwhile.
    void current(cli).then((l) => {
      if (!live || mine.id || !same(l)) return;
      mine.id = l!.login_id;
      setLogin(l);
    }, () => undefined);
    return () => {
      live = false;
      off?.();
    };
  }, [cli, email, mine, show]);

  const call = useCallback(async (method: string) => {
    setBusy(true);
    setEnd(undefined);
    try {
      await window.silence.rpc(method, { cli, login_id: mine.id });
    } catch (e) {
      setEnd({ ok: false, text: errText(e) });
    }
    // The core may have been started anew since: it knows of no sign-in then, and no event will come.
    const now = await current(cli).catch(() => undefined);
    if (now?.login_id !== mine.id && ended.current !== mine.id) {
      setLogin(undefined);
      setEnd({ ok: false, text: tRef.current("signIn.gone") });
    }
    setBusy(false);
  }, [cli, mine]);

  const start = useCallback(async () => {
    setEnd(undefined);
    setBusy(true);
    mine.starting();
    try {
      const { login_id } = (await window.silence.rpc("accounts.add", { cli, ...(email ? { expect: email } : {}) })) as { login_id: string };
      const held = mine.started(login_id);
      setLogin({ login_id });
      held.forEach(show);
    } catch (e) {
      mine.started();
      const other = await current(cli).catch(() => undefined);
      setEnd({ ok: false, text: other ? tRef.current("signIn.otherOpen") : errText(e) });
    } finally {
      setBusy(false);
    }
  }, [cli, email, mine, show]);

  return {
    login, end, busy, start,
    open: () => void call("accounts.verify_open"),
    goOn: () => {
      setLogin((l) => l && { login_id: l.login_id, ...(l.expect ? { expect: l.expect } : {}) });
      void call("accounts.verify_continue");
    },
    cancel: () => void call("accounts.add_cancel"),
  };
}

const current = async (cli: string): Promise<AccountsLogin | undefined> => ((await window.silence.rpc("accounts.list")) as AccountsListResult).clis.find((c) => c.cli === cli)?.login;

/** What the user reads when adding an account ended without one. */
export function failedText(reason: string, cli: string, t: T, detail?: string, email?: string): string {
  if (reason === "cancelled") return t("accounts.login.cancelled");
  if (reason === "timeout") return t("accounts.login.timeout");
  if (reason === "same_account") return t("accounts.login.same", { cli });
  if (reason === "other_account") return t("signIn.otherAccount", { account: email ?? t("err.VERIFY.account") });
  if (reason === "not_found") return t("accounts.login.notFound", { cli });
  return detail ? t("accounts.login.failedWhy", { cli, detail }) : t("accounts.login.failed", { cli });
}

/** Where an account just added stands. */
export function addedText(account: AccountView, check: AccountAnswer | undefined, ai: string, t: T): string {
  if (!check) return t("accounts.login.done", { label: account.label });
  if (check.state === "ok") return t(account.active ? "signIn.done.active" : "signIn.done", { label: account.label, ai });
  return `${t("accounts.login.done", { label: account.label })} ${noAnswer(check, ai, t)}`;
}
