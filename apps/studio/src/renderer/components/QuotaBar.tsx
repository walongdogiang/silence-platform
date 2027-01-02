import { Gauge, X } from "lucide-react";
import { aiName } from "../ais";
import { useT } from "../i18n";
import { outText, waitText, worthTrying } from "../limitText";
import { outNow, resetLabel } from "../quotaState";
import { readLimits, switchOrder } from "../switchOrder";
import type { AccountView, AiInfo, AiLimits, CliAccounts, CliId, LimitWait } from "../types";
import type { T } from "../i18n";

/** Buttons for other accounts in the bar; the rest are in Settings → Accounts. */
export const MAX_ACCOUNTS = 3;

/** The accounts the bar offers: every other one that can be used, the terminal's sign-in last. Never the one in use under its other name: it has the same limits (T-437.1; the core: `Accounts.others`). */
export function otherAccounts(c: CliAccounts, t: T): AccountView[] {
  const twin = c.accounts.find((a) => a.id === c.shared?.same);
  const saved = c.accounts.filter((a) => !a.active && !a.broken && !(c.shared?.active && a === twin));
  if (!c.shared || c.shared.active || c.shared.signedOut || (twin && (twin.active || !twin.broken))) return saved;
  const { email } = c.shared;
  // Before the cut at `MAX_ACCOUNTS`: it is the way back.
  return [...saved.slice(0, MAX_ACCOUNTS - 1), { id: "shared", label: email ?? t("quota.terminalAccount"), ...(email ? { email } : {}), active: false }];
}

/**
 * Above the message box when the chat's AI is out of quota (T-103.7, ADR 0007 Decision 8): when it resets,
 * and a button per other AI, the one with the most left first (T-415.2). In a chat whose turn stopped there a button also goes on with
 * the work; else it only switches the chat's AI. An AI that is out too keeps its button: what is known of it can be wrong.
 * Saved accounts of the same AI come first (T-227.2): one click swaps the login, the chat goes on.
 * A chat whose turn stopped there (`wait`, T-415.1) says when it goes on by itself, and can be told to go on now, on whichever AI is picked.
 */
export function QuotaBar(props: {
  cli: CliId;
  clis: readonly AiInfo[];
  limits: AiLimits;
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
  const out = outNow(readLimits(props.limits).quota, props.cli, now);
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
        {switchOrder(props.clis, props.cli, props.limits, now).map((c) => {
          const note = c.out ? (c.out.resetsAt !== undefined ? t("quota.alsoOutReset", { time: resetLabel(c.out.resetsAt, now) }) : t("quota.alsoOut")) : "";
          return (
            <button key={c.id} type="button" className="ghost" title={wait ? t("quota.goOnTip", { cli: c.name }) : undefined} disabled={props.switching} onClick={() => props.onSwitch(c.id)}>
              {t(wait ? "limit.with" : "quota.switch", { cli: c.name })}
              {c.left !== undefined ? ` · ${t("quota.left", { pct: c.left })}` : null}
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
