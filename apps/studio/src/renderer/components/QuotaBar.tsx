import { Gauge, X } from "lucide-react";
import { aiName } from "../ais";
import { useT } from "../i18n";
import { outText, waitText, worthTrying } from "../limitText";
import { outNow, resetLabel, type QuotaMap } from "../quotaState";
import type { AccountView, CliAccounts, CliId, LimitWait } from "../types";
import type { T } from "../i18n";

/** Buttons for other accounts in the bar; the rest are in Settings → Accounts. */
const MAX_ACCOUNTS = 3;

/** The accounts the bar offers: every other one that can be used, the terminal's sign-in last (agy, Claude). */
export function otherAccounts(c: CliAccounts, t: T): AccountView[] {
  const saved = c.accounts.filter((a) => !a.active && !a.broken);
  if (!c.shared || c.shared.active || c.shared.signedOut) return saved;
  const { email } = c.shared;
  // Before the cut at `MAX_ACCOUNTS`: it is the way back.
  return [...saved.slice(0, MAX_ACCOUNTS - 1), { id: "shared", label: email ?? t("quota.terminalAccount"), ...(email ? { email } : {}), active: false }];
}

/**
 * Above the message box when the chat's AI is out of quota (T-103.7, ADR 0007 Decision 8): when it resets,
 * and a button per other AI. A button only switches the chat's AI; the user sends again. An AI that is out
 * too keeps its button (agy gives no reset time, a locked button could stay locked).
 * Saved accounts of the same AI come first (T-227.2): one click swaps the login, the chat goes on.
 * A chat whose turn stopped there (`wait`, T-415.1) says when it goes on by itself, and can be told to go on now, on whichever AI is picked.
 */
export function QuotaBar(props: {
  cli: CliId;
  clis: ReadonlyArray<{ id: CliId; name: string }>;
  quota: QuotaMap;
  now: number;
  onSwitch: (cli: CliId) => void;
  onDismiss: () => void;
  /** The user closed the bar; it stays for a chat that waits. */
  hidden?: boolean;
  wait?: LimitWait;
  onContinue?: () => void;
  onCancel?: () => void;
  /** Other saved accounts of this AI that can be used. */
  accounts?: AccountView[];
  onUseAccount?: (id: string) => void;
  switching?: boolean;
  /** Why the last account switch was refused. */
  error?: string;
}) {
  const t = useT();
  const { wait, now } = props;
  const out = outNow(props.quota, props.cli, now);
  if (!wait && (!out || props.hidden)) return null;
  return (
    <div className="quota-bar" role="status">
      <Gauge size={14} aria-hidden />
      <span className="quota-bar-text">
        {wait ? waitText(wait, now, t) : outText(props.cli, out?.resetsAt, now, t)}
        {props.switching ? <span className="muted"> · {t("quota.switching")}</span> : props.error ? <span role="alert"> · {props.error}</span> : null}
      </span>
      <span className="quota-bar-actions">
        {wait ? (
          <button type="button" className={wait.cli !== props.cli || worthTrying(wait, now) ? "perm-btn perm-allow sm" : "ghost"} title={t("limit.tip")} disabled={props.switching} onClick={props.onContinue}>
            {wait.cli === props.cli ? t("limit.again") : t("limit.with", { cli: aiName(props.cli) })}
          </button>
        ) : null}
        {wait?.at !== undefined ? (
          <button type="button" className="ghost" title={t("limit.cancelTip")} onClick={props.onCancel}>
            {t("limit.cancel")}
          </button>
        ) : null}
        {(props.accounts ?? []).slice(0, MAX_ACCOUNTS).map((a) => (
          <button key={a.id} type="button" className="ghost" title={a.email} disabled={props.switching} onClick={() => props.onUseAccount?.(a.id)}>
            {t("quota.useAccount", { label: a.label })}
          </button>
        ))}
        {props.clis
          .filter((c) => c.id !== props.cli)
          .map((c) => {
            const other = outNow(props.quota, c.id, props.now);
            const note = other ? (other.resetsAt !== undefined ? t("quota.alsoOutReset", { time: resetLabel(other.resetsAt, props.now) }) : t("quota.alsoOut")) : "";
            return (
              <button key={c.id} type="button" className="ghost" onClick={() => props.onSwitch(c.id)}>
                {t("quota.switch", { cli: c.name })}
                {note ? <span className="muted"> ({note})</span> : null}
              </button>
            );
          })}
        {wait ? null : (
          <button type="button" className="ghost icon" aria-label={t("quota.dismiss")} title={t("quota.dismiss")} onClick={props.onDismiss}>
            <X size={12} />
          </button>
        )}
      </span>
    </div>
  );
}
