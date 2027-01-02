import { Check, Pencil, Plus, Trash2, User } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { aiName, BUILT_IN_AIS } from "../../ais";
import { useT, type T } from "../../i18n";
import type { AccountsListResult, AccountsLoginEvent, AccountView, CliAccounts, CliId } from "../../types";
import { addedText, blockedText, browserText, failedText, loginAfter, Ready, type SignInBlocked, SignInSteps } from "../SignInSteps";
import { SettingRow } from "./SettingRow";
import { Ask } from "./ToolServer";

/** While chats use the CLI, look again this often so Use comes back by itself. */
const BUSY_POLL_MS = 3000;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A sign-in in the list: a round mark, name and email, "In use", then its buttons. */
function AccountLine(props: { id: string; mark: ReactNode; label: string; desc?: string; active: boolean; /** Google wants it verified (T-417). */ verify?: boolean; /** Right after the name. */ nameAction?: ReactNode; children?: ReactNode }) {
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
          {props.verify ? <span className="acct-verify">{t("verify.needed")}</span> : null}
        </div>
        {props.desc ? <div className="set-row-desc">{props.desc}</div> : null}
      </div>
      <div className="set-row-control">{props.children}</div>
    </div>
  );
}

/** One saved account: name, email, and Use / Rename / Remove. */
/** AIs whose added accounts each have a folder of their own, in which the AI signed in by itself. */
const OWN: Partial<Record<string, { why: "accounts.remove.why.claude" | "accounts.remove.why.codex"; signedOut: "accounts.signedOut.claude" | "accounts.signedOut.codex"; login: "accounts.login.desc.claude" | "accounts.login.desc.codex" }>> = {
  claude: { why: "accounts.remove.why.claude", signedOut: "accounts.signedOut.claude", login: "accounts.login.desc.claude" },
  codex: { why: "accounts.remove.why.codex", signedOut: "accounts.signedOut.codex", login: "accounts.login.desc.codex" },
};

function AccountRow(props: {
  account: AccountView;
  busy: number;
  verify?: boolean;
  /** What Studio runs on once this one, in use now, is removed (Claude, agy). */
  back?: string;
  /** What goes with the account; none = Studio's saved copy only. */
  why?: "accounts.remove.why.claude" | "accounts.remove.why.codex";
  /** An action of this page is running; `switching`: it is the switch to this account. */
  working: boolean;
  switching: boolean;
  /** A sign-in of this AI is open: the core removes no account before it is over. */
  signingIn: boolean;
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
          <div className="set-row-desc">{[t(props.why ?? "accounts.remove.why"), props.back ?? ""].filter(Boolean).join(" ")}</div>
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

  const desc = [a.email && a.email !== a.label ? a.email : "", a.broken ? t("accounts.broken") : "", props.verify ? t("verify.account.saved") : ""].filter(Boolean).join(" · ");
  return (
    <AccountLine id={`account-${a.id}`} mark={mark} label={a.label} desc={desc} active={a.active} verify={props.verify} nameAction={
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
        title={t(props.signingIn ? "signIn.noRemove" : "accounts.remove")}
        aria-label={t("accounts.remove.label", { label: a.label })}
        disabled={props.working || props.signingIn}
        onClick={() => setConfirming(true)}
      >
        <Trash2 size={15} aria-hidden="true" />
      </button>
    </AccountLine>
  );
}

/**
 * One AI on the page: its name and its accounts, the one in use marked. How a sign-in is kept is not told;
 * a text shows only when there is something to know before a click, or to do (T-378).
 */
export function AccountsView(props: {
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
  /** Opens the page to verify the account at; goes on after it (T-421). */
  onVerify: () => void;
  onContinue: () => void;
}) {
  const t = useT();
  const { state: s } = props;
  const cli = aiName(s.cli);
  const head = `accounts-${s.cli}`;
  // The terminal's own sign-in is an account like the others: this row is the way back to it.
  // Signed out it has a row only while Studio runs on it (as in the quota bar, `otherAccounts`).
  const main = s.shared && (s.shared.active || !s.shared.signedOut) ? s.shared : undefined;
  const mainEmail = main?.email;
  const mainLabel = main?.signedOut ? t("accounts.signedOut") : (mainEmail ?? t("accounts.terminal"));
  const twice = mainEmail !== undefined && s.accounts.some((a) => a.email?.toLowerCase() === mainEmail.toLowerCase());
  const verify = (active: boolean) => active && s.needsVerify === true;
  const mainVerify = verify(main?.active === true && !main.signedOut);
  const mainDesc = mainVerify ? t("verify.account") : main?.signedOut ? t(OWN[s.cli]?.signedOut ?? "accounts.signedOut.agy") : twice ? t("accounts.terminal.same") : "";
  const canSwitch = s.accounts.some((a) => !a.active) || main?.active === false;
  if (!s.supported)
    return (
      <section className="acct-group" aria-labelledby={head}>
        <div className="acct-head"><h3 id={head}>{cli}</h3></div>
        <p className="set-empty">{t("accounts.unsupported", { cli, reason: s.reason ?? "" })}</p>
      </section>
    );
  return (
    <section className="acct-group" aria-labelledby={head}>
      <div className="acct-head">
        <h3 id={head}>{cli}</h3>
        {s.login ? null : (
          <button type="button" className="btn-light" aria-label={t("accounts.add.label", { cli })} disabled={props.working} onClick={props.onAdd}>
            <Plus size={15} aria-hidden="true" />
            {t("accounts.add.button")}
          </button>
        )}
      </div>
      {main ? (
        <AccountLine id={`account-shared-${s.cli}`} mark={mainEmail ? mainEmail[0]!.toUpperCase() : <User size={15} />} label={mainLabel} desc={mainDesc} active={main.active && !main.signedOut} verify={mainVerify}>
          {main.active ? null : (
            <button type="button" className="btn-strong" aria-label={t("accounts.use.label", { label: twice ? `${mainLabel} (${t("accounts.terminal.same")})` : mainLabel })} disabled={props.working || s.busy > 0} onClick={() => props.onUse("shared")}>
              {t(props.switchingTo === "shared" ? "accounts.using" : "accounts.use")}
            </button>
          )}
        </AccountLine>
      ) : null}
      {s.accounts.length === 0 && !s.unsaved && !main ? <p className="set-empty">{t("accounts.empty", { cli })}</p> : null}
      {s.accounts.map((a) => (
        <AccountRow
          key={a.id}
          account={a}
          busy={s.busy}
          verify={verify(a.active)}
          back={s.shared && a.active ? (s.shared.signedOut ? t("accounts.remove.backOut", { cli }) : t("accounts.remove.back", { label: s.shared.email ?? t("accounts.terminal") })) : undefined}
          why={OWN[s.cli]?.why}
          working={props.working}
          switching={props.switchingTo === a.id}
          signingIn={s.login !== undefined}
          onUse={() => props.onUse(a.id)}
          onRename={(label) => props.onRename(a.id, label)}
          onRemove={() => props.onRemove(a.id)}
        />
      ))}
      {s.unsaved ? (
        <AccountLine id={`account-unsaved-${s.cli}`} mark={(s.unsaved.email?.[0] ?? "?").toUpperCase()} label={s.unsaved.email ?? t("accounts.unsaved")} active />
      ) : null}
      {s.accounts.length > 0 && !s.unsaved && !main?.active && !s.accounts.some((a) => a.active) ? <p className="set-row-desc">{t("accounts.none")}</p> : null}
      {canSwitch && s.busy > 0 ? <p className="set-row-desc">{t("accounts.busy", { n: s.busy, cli })}</p> : null}
      {props.notice}
      {s.login && (s.login.verify || s.login.checking) ? (
        <SettingRow id={`accounts-add-${s.cli}`} wide label={t("accounts.login.title", { cli })}>
          <SignInSteps login={s.login} ai={cli} busy={props.working} onOpen={props.onVerify} onContinue={props.onContinue} onCancel={props.onCancelAdd} />
        </SettingRow>
      ) : s.login ? (
        <SettingRow id={`accounts-add-${s.cli}`} wide label={t("accounts.login.title", { cli })} desc={[browserText(s.login, t) || t("accounts.login.desc"), OWN[s.cli] ? t(OWN[s.cli]!.login) : ""].filter(Boolean).join(" ")}>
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
      ) : null}
    </section>
  );
}

type Notice = { text: string; bad: boolean; /** The AI answered on the account just added. */ ready?: boolean };

/** The key of the saved accounts cannot be opened (T-437.1): what starting over costs is told before it is done. */
export function LockedAccounts(props: { working: boolean; error?: string; onReset: () => void; /** Asked already, for a test. */ asked?: boolean }) {
  const t = useT();
  const [asking, setAsking] = useState(props.asked ?? false);
  return (
    <>
      <p className="tool-note">{t("accounts.unavailable")}</p>
      {asking ? (
        <Ask ask={t("accounts.reset.ask")} why={t("accounts.reset.why")} yes={t("accounts.reset")} busy={props.working} onYes={props.onReset} onNo={() => setAsking(false)} />
      ) : (
        <button type="button" className="btn-light" onClick={() => setAsking(true)}>{t("accounts.reset")}</button>
      )}
      {props.error ? <p className="set-row-desc accounts-error" role="alert">{props.error}</p> : null}
    </>
  );
}

/** Every AI in its place. What is going on is kept with its AI: ids such as `"shared"` are not of one AI only. */
export function AccountsPage(props: {
  list: AccountsListResult;
  working: boolean;
  switchingTo: { cli: CliId; id: string } | null;
  copied: CliId | null;
  notices: Partial<Record<CliId, Notice>>;
  blocked?: SignInBlocked;
  onSwitched: (cli: CliId) => void;
  onCopy: (cli: CliId, url: string) => void;
  act: (cli: CliId, method: string, params: Record<string, unknown>, after?: () => void) => void;
  onReset: () => void;
  /** Why starting over did not work. */
  resetError?: string;
}) {
  const t = useT();
  const { list, act } = props;
  if (!list.available && list.clis.some((c) => c.supported)) return <LockedAccounts working={props.working} error={props.resetError} onReset={props.onReset} />;
  return BUILT_IN_AIS.map((cli) => {
    const state = list.clis.find((c) => c.cli === cli);
    if (!state) return null;
    const why = props.blocked?.cli === cli ? blockedText(props.blocked, state.login, t) : "";
    const notice = props.notices[cli] ?? (why ? { text: why, bad: true } : undefined);
    return (
      <AccountsView
        key={cli}
        state={state}
        working={props.working}
        copied={props.copied === cli}
        switchingTo={props.switchingTo?.cli === cli ? props.switchingTo.id : null}
        notice={notice ? <p className={`set-row-desc set-notice${notice.bad ? " accounts-error" : ""}`} role={notice.bad ? "alert" : "status"}>{notice.ready ? <Ready>{notice.text}</Ready> : notice.text}</p> : null}
        onUse={(id) => act(cli, "accounts.switch", { id }, () => props.onSwitched(cli))}
        onRename={(id, label) => act(cli, "accounts.rename", { id, label })}
        onRemove={(id) => {
          const leaves = Boolean(state.shared) && state.accounts.some((a) => a.id === id && a.active);
          act(cli, "accounts.remove", { id }, () => leaves && props.onSwitched(cli));
        }}
        onAdd={() => act(cli, "accounts.add", {})}
        onCancelAdd={() => act(cli, "accounts.add_cancel", { login_id: state.login?.login_id })}
        onCopy={(url) => props.onCopy(cli, url)}
        onVerify={() => act(cli, "accounts.verify_open", { login_id: state.login?.login_id })}
        onContinue={() => act(cli, "accounts.verify_continue", { login_id: state.login?.login_id })}
      />
    );
  });
}

/** Settings → Accounts (T-227.2, T-378): every AI on one page, and the account it runs on. Tokens never reach here. */
export function AccountsSection(props: { /** A chat asked for a sign-in that did not begin. */ blocked?: SignInBlocked; onSwitched: (cli: CliId) => void }) {
  const t = useT();
  const [switchingTo, setSwitchingTo] = useState<{ cli: CliId; id: string } | null>(null);
  const [list, setList] = useState<AccountsListResult | null>(null);
  const [loadError, setLoadError] = useState("");
  /** The last result of each AI. */
  const [notices, setNotices] = useState<Partial<Record<CliId, Notice>>>({});
  /** Actions running: a sign-in of one AI can be cancelled while another AI switches. */
  const [running, setRunning] = useState(0);
  const working = running > 0;
  /** The AI whose sign-in link was copied. */
  const [copied, setCopied] = useState<CliId | null>(null);
  const live = useRef(true);
  /** Newest list request or login event: an older answer that arrives late is dropped. */
  const seq = useRef(0);
  // `useT` gives a new function on each render: a ref keeps the event listener subscribed once.
  const tRef = useRef(t);
  tRef.current = t;

  const note = useCallback((cli: CliId, n?: Notice) => setNotices((all) => ({ ...all, [cli]: n })), []);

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
      // An account may need to be verified, or no longer.
      if ((payload as { ais?: unknown }).ais) void load();
      const ev = (payload as { accounts_login?: AccountsLoginEvent }).accounts_login;
      if (!ev) return;
      const t = tRef.current;
      seq.current++;
      setCopied((c) => (c === ev.cli ? null : c));
      if (ev.status === "done") note(ev.cli, { text: addedText(ev.account, ev.check, aiName(ev.cli), t), bad: ev.check?.state === "refused", ready: ev.check?.state === "ok" });
      if (ev.status === "failed") note(ev.cli, { text: failedText(ev.reason, aiName(ev.cli), t, ev.detail), bad: ev.reason !== "cancelled" });
      // The event is the truth about this login: the core may still list it for a moment after it ended.
      setList((l) =>
        l && {
          ...l,
          clis: l.clis.map((c) => {
            if (c.cli !== ev.cli) return c;
            const { login: _was, ...rest } = c;
            const login = loginAfter(_was, ev);
            return login ? { ...rest, login } : rest;
          }),
        },
      );
      window.setTimeout(() => void load(), 50);
    });
    return () => {
      live.current = false;
      off?.();
    };
  }, [load, note]);

  // A button that goes away or locks once pressed drops the focus out of the dialog, and Esc / Tab with it.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = document.activeElement;
    if (!el || el === document.body || el.matches(":disabled")) rootRef.current?.focus({ preventScroll: true });
  });

  const busy = list?.clis.some((c) => c.busy > 0) ?? false;
  useEffect(() => {
    // An answer from before a switch would show the old account once more.
    if (!busy || working) return;
    const id = window.setInterval(() => void load(), BUSY_POLL_MS);
    return () => window.clearInterval(id);
  }, [busy, working, load]);

  async function act(cli: CliId, method: string, params: Record<string, unknown>, after?: () => void) {
    const mine = method === "accounts.switch" ? { cli, id: String(params.id) } : null;
    setRunning((n) => n + 1);
    if (mine) setSwitchingTo(mine);
    note(cli);
    try {
      await window.silence.rpc(method, { cli, ...params });
      after?.();
    } catch (e) {
      note(cli, { text: errText(e), bad: true });
    }
    await load();
    setRunning((n) => n - 1);
    if (mine) setSwitchingTo((now) => (now === mine ? null : now));
  }

  const [resetError, setResetError] = useState("");
  async function reset() {
    setRunning((n) => n + 1);
    setResetError("");
    await window.silence.rpc("accounts.reset_key").catch((e: unknown) => setResetError(errText(e)));
    await load();
    setRunning((n) => n - 1);
  }

  return (
    <div ref={rootRef} className="accounts" tabIndex={-1}>
      <p className="set-row-desc" data-setting="accounts">{t("accounts.saved.desc")}</p>
      {list ? (
        <AccountsPage
          list={list}
          working={working}
          switchingTo={switchingTo}
          copied={copied}
          notices={notices}
          blocked={props.blocked}
          onSwitched={props.onSwitched}
          onCopy={(cli, url) => void navigator.clipboard.writeText(url).then(() => setCopied(cli)).catch(() => setCopied(null))}
          act={(...a) => void act(...a)}
          onReset={() => void reset()}
          resetError={resetError}
        />
      ) : null}
      {!list && !loadError ? <p className="set-empty">{t("accounts.loading")}</p> : null}
      {loadError ? <p className="set-row-desc accounts-error" role="alert">{loadError}</p> : null}
    </div>
  );
}
