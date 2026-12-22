import { useCallback, useEffect, useRef, useState } from "react";
import { cliLabel } from "../../errorCopy";
import { useT, type T } from "../../i18n";
import type { AccountsListResult, AccountsLoginEvent, AccountView, CliAccounts, CliId } from "../../types";
import { SettingRow, Segmented } from "./SettingRow";

const TABS: CliId[] = ["claude", "codex", "agy"];
/** While chats use the CLI, look again this often so Use comes back by itself. */
const BUSY_POLL_MS = 3000;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What the user reads when adding an account ended without one. */
export function loginFailedText(reason: string, cli: string, t: T, detail?: string): string {
  if (reason === "cancelled") return t("accounts.login.cancelled");
  if (reason === "timeout") return t("accounts.login.timeout");
  if (reason === "not_found") return t("accounts.login.notFound", { cli });
  return detail ? t("accounts.login.failedWhy", { cli, detail }) : t("accounts.login.failed", { cli });
}

/** One saved account: name, email, and Use / Rename / Remove. */
function AccountRow(props: {
  account: AccountView;
  busy: number;
  /** Removing it now also moves Studio to the terminal's sign-in (agy). */
  leaves?: boolean;
  /** An action of this tab is running. */
  working: boolean;
  onUse: () => void;
  onRename: (label: string) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const { account: a } = props;
  const [name, setName] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const renameRef = useRef<HTMLButtonElement>(null);
  const wasNaming = useRef(false);

  useEffect(() => {
    if (name !== null) wasNaming.current = true;
    else if (wasNaming.current && !props.working) {
      wasNaming.current = false;
      renameRef.current?.focus();
    }
  }, [name, props.working]);

  useEffect(() => {
    if (!confirming) return;
    const tm = window.setTimeout(() => setConfirming(false), 4000);
    return () => window.clearTimeout(tm);
  }, [confirming]);

  if (name !== null) {
    const save = () => {
      const next = name.trim();
      setName(null);
      if (next && next !== a.label) props.onRename(next);
    };
    return (
      <SettingRow id={`account-${a.id}`} label={a.label} desc={a.email}>
        <input
          className="set-input"
          autoFocus
          maxLength={80}
          value={name}
          aria-label={t("accounts.rename.input", { label: a.label })}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            if (e.key !== "Escape") return;
            // Esc leaves the name box, not the whole Settings dialog.
            e.stopPropagation();
            setName(null);
          }}
        />
        <button type="button" className="btn-light" onClick={save}>{t("accounts.rename.save")}</button>
      </SettingRow>
    );
  }

  const desc = [a.email && a.email !== a.label ? a.email : "", a.broken ? t("accounts.broken") : ""].filter(Boolean).join(" · ");
  return (
    <SettingRow id={`account-${a.id}`} label={a.label} desc={desc || undefined} badge={a.active ? t("accounts.active") : undefined}>
      {a.active ? null : (
        <button
          type="button"
          className="btn-light"
          aria-label={t("accounts.use.label", { label: a.label })}
          disabled={props.working || props.busy > 0 || a.broken}
          onClick={props.onUse}
        >
          {t("accounts.use")}
        </button>
      )}
      <button ref={renameRef} type="button" className="btn-light" aria-label={t("accounts.rename.label", { label: a.label })} disabled={props.working} onClick={() => setName(a.label)}>
        {t("accounts.rename")}
      </button>
      <button
        type="button"
        className={`btn-light${confirming ? " danger" : ""}`}
        title={t("accounts.remove.title")}
        aria-label={confirming ? undefined : t("accounts.remove.label", { label: a.label })}
        disabled={props.working}
        onClick={() => {
          if (!confirming) return setConfirming(true);
          setConfirming(false);
          props.onRemove();
        }}
      >
        {confirming ? t(props.leaves ? "accounts.remove.confirmActive" : "accounts.remove.confirm") : t("accounts.remove")}
      </button>
    </SettingRow>
  );
}

/** One CLI's tab, drawn from `accounts.list`. */
export function AccountsView(props: {
  available: boolean;
  state: CliAccounts;
  working: boolean;
  copied?: boolean;
  onUse: (id: string) => void;
  onRename: (id: string, label: string) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
  onCancelAdd: () => void;
  onCopy: (url: string) => void;
}) {
  const t = useT();
  const { state: s } = props;
  const cli = cliLabel(s.cli);
  if (!s.supported) return <p className="set-empty">{t("accounts.unsupported", { cli, reason: s.reason ?? "" })}</p>;
  if (!props.available) return <p className="set-empty">{t("accounts.unavailable")}</p>;
  return (
    <>
      {s.shared ? (
        <SettingRow id="account-shared" label={t("accounts.sharedRow", { cli })} desc={t("accounts.sharedRow.desc", { cli })} badge={s.shared.active ? t("accounts.active") : undefined}>
          {s.shared.active ? null : (
            <button type="button" className="btn-light" aria-label={t("accounts.use.label", { label: t("accounts.sharedRow", { cli }) })} disabled={props.working || s.busy > 0} onClick={() => props.onUse("shared")}>
              {t("accounts.use")}
            </button>
          )}
        </SettingRow>
      ) : null}
      {s.accounts.length === 0 && !s.unsaved && !s.shared ? <p className="set-empty">{t("accounts.empty", { cli })}</p> : null}
      {s.accounts.map((a) => (
        <AccountRow
          key={a.id}
          account={a}
          busy={s.busy}
          leaves={Boolean(s.shared) && a.active}
          working={props.working}
          onUse={() => props.onUse(a.id)}
          onRename={(label) => props.onRename(a.id, label)}
          onRemove={() => props.onRemove(a.id)}
        />
      ))}
      {s.unsaved ? (
        <SettingRow id="account-unsaved" label={s.unsaved.email ?? t("accounts.unsaved")} desc={t("accounts.unsaved.desc")} badge={t("accounts.active")} />
      ) : null}
      {s.busy > 0 && (s.accounts.some((a) => !a.active) || s.shared?.active === false) ? <p className="set-row-desc">{t("accounts.busy", { n: s.busy, cli })}</p> : null}
      {s.login ? (
        <SettingRow id="accounts-add" wide label={t("accounts.login.title", { cli })} desc={t("accounts.login.desc")}>
          <div className="phone-code">
            {s.login.url ? <code className="phone-link">{s.login.url}</code> : <p className="set-row-desc">{t("accounts.login.starting")}</p>}
            <div className="phone-code-actions">
              {s.login.url ? (
                <button type="button" className="btn-light" onClick={() => props.onCopy(s.login!.url!)}>
                  {props.copied ? t("phone.copied") : t("phone.copyLink")}
                </button>
              ) : null}
              <button type="button" className="btn-light" onClick={props.onCancelAdd}>{t("common.cancel")}</button>
            </div>
          </div>
        </SettingRow>
      ) : (
        <SettingRow id="accounts-add" label={t("accounts.add")} desc={t("accounts.add.desc", { cli })}>
          <button type="button" className="btn-light" disabled={props.working} onClick={props.onAdd}>{t("accounts.add.button")}</button>
        </SettingRow>
      )}
      <p className="set-row-desc">{t(s.shared ? "accounts.own" : "accounts.shared", { cli })}</p>
    </>
  );
}

/** Settings → Accounts (T-227.2): the saved logins of each CLI, in three tabs. Tokens never reach here. */
export function AccountsSection(props: { onSwitched: (cli: CliId) => void }) {
  const t = useT();
  const [cli, setCli] = useState<CliId>("codex");
  const [list, setList] = useState<AccountsListResult | null>(null);
  const [loadError, setLoadError] = useState("");
  /** Last result per tab, so one CLI's message never shows under another. */
  const [msg, setMsg] = useState<{ cli: CliId; text: string; bad: boolean } | null>(null);
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState(false);
  const live = useRef(true);
  /** Newest list request or login event: an older answer that arrives late is dropped. */
  const seq = useRef(0);
  // `useT` gives a new function on each render: a ref keeps the event listener subscribed once.
  const tRef = useRef(t);
  tRef.current = t;

  const load = useCallback(async () => {
    const n = ++seq.current;
    const fresh = () => live.current && n === seq.current;
    try {
      const r = (await window.silence.rpc("accounts.list")) as AccountsListResult;
      if (!fresh()) return;
      setList(r);
      setLoadError("");
    } catch (e) {
      if (fresh()) setLoadError(errText(e));
    }
  }, []);

  useEffect(() => {
    live.current = true;
    void load();
    const off = window.silence?.onEvent((payload) => {
      const ev = (payload as { accounts_login?: AccountsLoginEvent }).accounts_login;
      if (!ev) return;
      const t = tRef.current;
      seq.current++;
      setCopied(false);
      if (ev.status === "done") setMsg({ cli: ev.cli, text: t("accounts.login.done", { label: ev.account.label }), bad: false });
      if (ev.status === "failed") setMsg({ cli: ev.cli, text: loginFailedText(ev.reason, cliLabel(ev.cli), t, ev.detail), bad: ev.reason !== "cancelled" });
      // The event is the truth about this login: the core may still list it for a moment after it ended.
      setList((l) =>
        l && {
          ...l,
          clis: l.clis.map((c) => {
            if (c.cli !== ev.cli) return c;
            const { login: _ended, ...rest } = c;
            return ev.status === "url" ? { ...rest, login: { login_id: ev.login_id, url: ev.url } } : rest;
          }),
        },
      );
      window.setTimeout(() => void load(), 50);
    });
    return () => {
      live.current = false;
      off?.();
    };
  }, [load]);

  // A button that goes away or locks once pressed drops the focus out of the dialog, and Esc / Tab with it.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = document.activeElement;
    if (!el || el === document.body || el.matches(":disabled")) rootRef.current?.focus({ preventScroll: true });
  });

  const state = list?.clis.find((c) => c.cli === cli);
  const busy = state?.busy ?? 0;
  useEffect(() => {
    if (busy === 0) return;
    const id = window.setInterval(() => void load(), BUSY_POLL_MS);
    return () => window.clearInterval(id);
  }, [busy, load]);

  async function act(method: string, params: Record<string, unknown>, after?: () => void) {
    setWorking(true);
    setMsg(null);
    try {
      await window.silence.rpc(method, { cli, ...params });
      after?.();
    } catch (e) {
      setMsg({ cli, text: errText(e), bad: true });
    }
    await load();
    setWorking(false);
  }

  return (
    <div ref={rootRef} className="accounts" tabIndex={-1}>
      <SettingRow id="accounts" label={t("accounts.saved")} desc={t("accounts.saved.desc")}>
        <Segmented
          value={cli}
          label={t("accounts.saved")}
          options={TABS.map((id) => ({ id, label: cliLabel(id) }))}
          onChange={setCli}
        />
      </SettingRow>
      {state && list ? (
        <AccountsView
          key={cli}
          available={list.available}
          state={state}
          working={working}
          copied={copied}
          onUse={(id) => void act("accounts.switch", { id }, () => props.onSwitched(cli))}
          onRename={(id, label) => void act("accounts.rename", { id, label })}
          onRemove={(id) => {
            const leaves = Boolean(state.shared) && state.accounts.some((a) => a.id === id && a.active);
            void act("accounts.remove", { id }, () => leaves && props.onSwitched(cli));
          }}
          onAdd={() => void act("accounts.add", {})}
          onCancelAdd={() => void act("accounts.add_cancel", {})}
          onCopy={(url) => void navigator.clipboard.writeText(url).then(() => setCopied(true)).catch(() => setCopied(false))}
        />
      ) : loadError ? null : (
        <p className="set-empty">{t("phone.status.loading")}</p>
      )}
      {msg?.cli === cli ? (
        <p className={`set-row-desc${msg.bad ? " accounts-error" : ""}`} role={msg.bad ? "alert" : "status"}>{msg.text}</p>
      ) : null}
      {loadError ? <p className="set-row-desc accounts-error" role="alert">{loadError}</p> : null}
    </div>
  );
}
