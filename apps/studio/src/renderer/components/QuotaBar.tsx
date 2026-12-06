import { Gauge, X } from "lucide-react";
import { cliLabel } from "../errorCopy";
import { useT } from "../i18n";
import { outNow, resetLabel, type QuotaMap } from "../quotaState";
import type { CliId } from "../types";

/**
 * Above the message box when the chat's AI is out of quota (T-103.7, ADR 0007 Decision 8): when it resets,
 * and a button per other AI. A button only switches the chat's AI; the user sends again. An AI that is out
 * too keeps its button (agy gives no reset time, a locked button could stay locked).
 */
export function QuotaBar(props: {
  cli: CliId;
  clis: ReadonlyArray<{ id: CliId; name: string }>;
  quota: QuotaMap;
  now: number;
  onSwitch: (cli: CliId) => void;
  onDismiss: () => void;
}) {
  const t = useT();
  const out = outNow(props.quota, props.cli, props.now);
  if (!out) return null;
  const name = cliLabel(props.cli);
  return (
    <div className="quota-bar" role="status">
      <Gauge size={14} strokeWidth={1.75} aria-hidden />
      <span className="quota-bar-text">
        {out.resetsAt !== undefined ? t("quota.outReset", { cli: name, time: resetLabel(out.resetsAt, props.now) }) : t("quota.out", { cli: name })}
      </span>
      <span className="quota-bar-actions">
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
        <button type="button" className="ghost icon" aria-label={t("quota.dismiss")} title={t("quota.dismiss")} onClick={props.onDismiss}>
          <X size={12} strokeWidth={1.75} />
        </button>
      </span>
    </div>
  );
}
