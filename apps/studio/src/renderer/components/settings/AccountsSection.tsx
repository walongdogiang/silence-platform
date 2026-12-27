import { Check, Pencil, Plus, Terminal, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { aiName, BUILT_IN_AIS } from "../../ais";
import { useT, type T } from "../../i18n";
import type { AccountsListResult, AccountsLoginEvent, AccountView, CliAccounts, CliId } from "../../types";
import { SettingRow, Segmented } from "./SettingRow";

const TABS: readonly CliId[] = BUILT_IN_AIS;
/** While chats use the CLI, look again this often so Use comes back by itself. */
const BUSY_POLL_MS = 3000;

const TAB_KEY = "silence.accounts.tab";

/** The tab used last. */
function loadTab(): CliId {
  try {
    const v = localStorage.getItem(TAB_KEY);
    return TABS.find((x) => x === v) ?? "codex";
  } catch {
    return "codex";
  }
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What the user reads when adding an account ended without one. */
export function loginFailedText(reason: string, cli: string, t: T, detail?: string): string {
  if (reason === "cancelled") return t("accounts.login.cancelled");
  if (reason === "timeout") return t("accounts.login.timeout");
  if (reason === "same_account") return t("accounts.login.same", { cli });
  if (reason === "not_found") return t("accounts.login.notFound", { cli });
  return detail ? t("accounts.login.failedWhy", { cli, detail }) : t("accounts.login.failed", { cli });
}

/** A sign-in in the list: a round mark, name and email, "In use", then its buttons. */
function AccountLine(props: { id: string; mark: ReactNode; label: string; desc?: string; active: boolean; /** Right after the name. */ nameAction?: ReactNode; children?: ReactNode }) {
  const t = useT();
  return (
    <div className={`set-row acct${props.active ? " active" : ""}`} data-setting={props.id}>
      <span className="acct-mark" aria-hidden="true">{props.mark}</span>
      <div className="set-row-text">
        <div className="set-row-label">
          {props.label}
          {props.nameAction}
          {props.active ? (
            <span className="acct-in-use">
              <Check size={12} strokeWidth={2.5} aria-hidden="true" />
              {t("accounts.active")}
            </span>
          ) : null}
        </div>
        {props.desc ? <div className="set-row-desc">{props.desc}</div> : null}
      </div>
      <div className="set-row-control">{props.children}</div>
    </div>
  );
}

/** One saved account: name, email, and Use / Rename / Remove. */
function AccountRow(props: {
  account: AccountView;
  busy: number;
  /** Removing it now also moves Studio to the terminal's sign-in (agy). */
  leaves?: boolean;
  /** Claude: its sign-in lives in a folder that goes with the account. */
  ownFolder?: boolean;
  /** An action of this tab is running; `switching`: it is the switch to this account. */
  working: boolean;
  switching: boolean;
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
  const removeRef = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);

  useEffect(() => {
    if (name !== null) wasNaming.current = true;
    else if (wasNaming.current && !props.working) {
      wasNaming.current = false;
      renameRef.current?.focus();
    }
  }, [name, props.working]);

  // Back to the button that asked, or Esc would no longer reach the dialog.
  useEffect(() => {
    if (wasAsking.current && !confirming) removeRef.current?.focus();
    wasAsking.current = confirming;
  }, [confirming]);

  const mark = (a.label.trim()[0] ?? "?").toUpperCase();
  if (name !== null) {
    const save = () => {
      const next = name.trim();
      setName(null);
      if (next && next !== a.label) props.onRename(next);
    };
    // In place of the name, so the eyes stay on it; the row's other buttons wait until this is done.
    return (
      <div className={`set-row acct naming${a.active ? " active" : ""}`} data-setting={`account-${a.id}`}>
        <span className="acct-mark" aria-hidden="true">{mark}</span>
        <div className="set-row-text acct-name-box">
          <input
            className="set-input acct-name-input"
            autoFocus
            maxLength={80}
            value={name}
            placeholder={a.email}
            aria-label={t("accounts.rename.input", { label: a.label })}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && name.trim()) save();
              if (e.key !== "Escape") return;
              // Esc leaves the name box, not the whole Settings dialog.
              e.stopPropagation();
              setName(null);
            }}
          />
          <div className="acct-actions">
            <button type="button" className="btn-light" onClick={() => setName(null)}>{t("common.cancel")}</button>
            <button type="button" className="btn-strong" disabled={!name.trim()} onClick={save}>{t("accounts.rename")}</button>
          </div>
        </div>
      </div>
    );
  }
  if (confirming) {
    const stay = () => setConfirming(false);
    return (
      <div
        className="set-row acct naming"
        data-setting={`account-${a.id}`}
        role="group"
        aria-label={t("accounts.remove.ask", { label: a.label })}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          stay();
        }}
      >
        <span className="acct-mark" aria-hidden="true">{mark}</span>
        <div className="set-row-text">
          <div className="set-row-label">{t("accounts.remove.ask", { label: a.label })}</div>
          <div className="set-row-desc">{t(props.ownFolder ? (props.leaves ? "accounts.remove.whyActive.claude" : "accounts.remove.why.claude") : props.leaves ? "accounts.remove.whyActive" : "accounts.remove.why")}</div>
          <div className="acct-actions">
            <button type="button" className="btn-light" autoFocus onClick={stay}>{t("common.cancel")}</button>
            <button
              type="button"
              className="btn-light danger"
              onClick={() => {
                stay();
                props.onRemove();
              }}
            >
              {t("accounts.remove")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const desc = [a.email && a.email !== a.label ? a.email : "", a.broken ? t("accounts.broken") : ""].filter(Boolean).join(" · ");
  return (
    <AccountLine id={`account-${a.id}`} mark={mark} label={a.label} desc={desc} active={a.active} nameAction={
      <button
        ref={renameRef}
        type="button"
        className="btn-quiet acct-rename"
        title={t("accounts.rename")}
        aria-label={t("accounts.rename.label", { label: a.label })}
        disabled={props.working}
        onClick={() => setName(a.label)}
      >
        <Pencil size={13} aria-hidden="true" />
      </button>
    }>
      {a.active ? null : (
        <button
          type="button"
          className="btn-strong"
          aria-label={t("accounts.use.label", { label: a.label })}
          disabled={props.working || props.busy > 0 || a.broken}
          onClick={props.onUse}
        >
          {t(props.switching ? "accounts.using" : "accounts.use")}
        </button>
      )}
      <button
        ref={removeRef}
        type="button"
        className="btn-quiet danger"
        title={t("accounts.remove")}
        aria-label={t("accounts.remove.label", { label: a.label })}
        disabled={props.working}
        onClick={() => setConfirming(true)}
      >
        <Trash2 size={15} aria-hidden="true" />
      </button>
    </AccountLine>
  );
}

/** One CLI's tab, drawn from `accounts.list`. */
export function AccountsView(props: {
  available: boolean;
  state: CliAccounts;
  working: boolean;
  /** Id being switched to (`"shared"` = the terminal's sign-in). */
  switchingTo?: string | null;
  copied?: boolean;
  /** How the last action ended; right under the list it is about. */
  notice?: ReactNode;
  onUse: (id: string) => void;
  onRename: (id: string, label: string) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
  onCancelAdd: () => void;
  onCopy: (url: string) => void;
}) {
  const t = useT();
  const { state: s } = props;
  const cli = aiName(s.cli);
  const claude = s.cli === "claude";
  if (!s.supported) return <p className="set-empty">{t("accounts.unsupported", { cli, reason: s.reason ?? "" })}</p>;
  if (!props.available) return <p className="set-empty">{t("accounts.unavailable")}</p>;
  return (
    <>
      {s.shared ? (
        <AccountLine id="account-shared" mark={<Terminal size={15} />} label={t("accounts.sharedRow", { cli })} desc={s.shared.email ? t("accounts.sharedRow.who", { email: s.shared.email }) : t(s.shared.signedOut ? (claude ? "accounts.sharedRow.out.claude" : "accounts.sharedRow.out") : "accounts.sharedRow.desc", { cli })} active={s.shared.active}>
          {s.shared.active ? null : (
            <button type="button" className="btn-strong" aria-label={t("accounts.use.label", { label: t("accounts.sharedRow", { cli }) })} disabled={props.working || s.busy > 0} onClick={() => props.onUse("shared")}>
              {t(props.switchingTo === "shared" ? "accounts.using" : "accounts.use")}
            </button>
          )}
        </AccountLine>
      ) : null}
      {s.accounts.length === 0 && !s.unsaved && !s.shared ? <p className="set-empty">{t("accounts.empty", { cli })}</p> : null}
      {s.accounts.map((a) => (
        <AccountRow
          key={a.id}
          account={a}
          busy={s.busy}
          leaves={Boolean(s.shared) && a.active}
          ownFolder={claude}
          working={props.working}
          switching={props.switchingTo === a.id}
          onUse={() => props.onUse(a.id)}
          onRename={(label) => props.onRename(a.id, label)}
          onRemove={() => props.onRemove(a.id)}
        />
      ))}
      {s.unsaved ? (
        <AccountLine id="account-unsaved" mark={(s.unsaved.email?.[0] ?? "?").toUpperCase()} label={s.unsaved.email ?? t("accounts.unsaved")} desc={t("accounts.unsaved.desc")} active />
      ) : null}
      {s.busy > 0 && (s.accounts.some((a) => !a.active) || s.shared?.active === false) ? <p className="set-row-desc">{t("accounts.busy", { n: s.busy, cli })}</p> : null}
      {props.notice}
      {s.login ? (
        <SettingRow id="accounts-add" wide label={t("accounts.login.title", { cli })} desc={t("accounts.login.desc")}>
          <div className="phone-code">
            {s.login.url ? <code className="phone-link">{s.login.url}</code> : <p className="set-row-desc">{t("accounts.login.starting")}</p>}
            <div className="acct-actions">
              <button type="button" className="btn-light" onClick={props.onCancelAdd}>{t("common.cancel")}</button>
              {s.login.url ? (
                <button type="button" className="btn-strong" onClick={() => props.onCopy(s.login!.url!)}>
                  {props.copied ? t("accounts.login.copied") : t("accounts.login.copyLink")}
                </button>
              ) : null}
            </div>
          </div>
        </SettingRow>
      ) : (
        <SettingRow id="accounts-add" label={t("accounts.add")} desc={t(claude ? "accounts.add.desc.claude" : "accounts.add.desc", { cli })}>
          <button type="button" className="btn-light" disabled={props.working} onClick={props.onAdd}>
            <Plus size={15} aria-hidden="true" />
            {t("accounts.add.button")}
          </button>
        </SettingRow>
      )}
      <p className="set-row-desc">{t(claude ? "accounts.own.claude" : s.shared ? "accounts.own" : "accounts.shared", { cli })}</p>
    </>
  );
}

/** Settings → Accounts (T-227.2): the saved logins of each CLI, in three tabs. Tokens never reach here. */
export function AccountsSection(props: { onSwitched: (cli: CliId) => void }) {
  const t = useT();
  const [cli, setCliState] = useState<CliId>(loadTab);
  const setCli = (v: CliId) => {
    setCliState(v);
    try {
      localStorage.setItem(TAB_KEY, v);
    } catch {
      /* storage blocked: opens on Codex next time */
    }
  };
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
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
      if (ev.status === "failed") setMsg({ cli: ev.cli, text: loginFailedText(ev.reason, aiName(ev.cli), t, ev.detail), bad: ev.reason !== "cancelled" });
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
    setSwitchingTo(null);
  }

  return (
    <div ref={rootRef} className="accounts" tabIndex={-1}>
      <SettingRow id="accounts" label={t("accounts.saved")} desc={t("accounts.saved.desc")}>
        <Segmented
          value={cli}
          label={t("accounts.saved")}
          options={TABS.map((id) => ({ id, label: aiName(id) }))}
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
          switchingTo={switchingTo}
          notice={msg?.cli === cli ? <p className={`set-row-desc set-notice${msg.bad ? " accounts-error" : ""}`} role={msg.bad ? "alert" : "status"}>{msg.text}</p> : null}
          onUse={(id) => {
            setSwitchingTo(id);
            void act("accounts.switch", { id }, () => props.onSwitched(cli));
          }}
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
        <p className="set-empty">{t("accounts.loading")}</p>
      )}
      {loadError ? <p className="set-row-desc accounts-error" role="alert">{loadError}</p> : null}
    </div>
  );
}
