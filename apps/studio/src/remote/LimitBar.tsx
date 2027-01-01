// A chat that stopped at its AI's usage limit (T-415.1): when it goes on, and the buttons that go on with another AI (T-415.5).
import { useEffect, useState } from "react";
import { getAis } from "../renderer/ais";
import { waitText, worthTrying } from "../renderer/limitText";
import { resetLabel } from "../renderer/quotaState";
import { switchOrder, type SwitchTo } from "../renderer/switchOrder";
import type { AiLimits, LimitWait } from "../renderer/types";
import type { RemoteClient } from "./client";
import { studioT, t } from "./i18n";
import { Dot } from "./marks";

/** The core does not tell a phone when the numbers change. */
const ASK_MS = 30_000;

const label = (a: SwitchTo, now: number): string => {
  const note = a.left !== undefined ? t("quota.left", { pct: a.left }) : a.out ? (a.out.resetsAt !== undefined ? t("quota.alsoOutReset", { time: resetLabel(a.out.resetsAt, now, t("locale")) }) : t("quota.alsoOut")) : "";
  return `${t("limit.with", { cli: a.name })}${note ? ` · ${note}` : ""}`;
};

/** `next`: the AI the chat's next message goes to. `mayGo`: a message would go out at once. `off`: not right now. */
export function LimitBar(p: { client: RemoteClient; on: boolean; wait: LimitWait; next: string; mayWrite: boolean; mayGo: boolean; off: boolean; gone: boolean; onAgain: () => void; onSwitch: (cli: string, name: string) => void; onCancel: () => void }) {
  const { client, on, wait } = p;
  const [limits, setLimits] = useState<AiLimits>({});
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    let here = true;
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      setNow(Date.now());
      // An older core has no numbers: the buttons are there without them.
      client.call<{ limits?: AiLimits }>("ai.limits").then((r) => here && setLimits(r.limits ?? {}), () => undefined);
    };
    ask();
    const timer = setInterval(ask, ASK_MS);
    document.addEventListener("visibilitychange", ask);
    return () => {
      here = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [client, on]);

  const open = worthTrying(wait, now);
  const others = p.mayWrite && p.mayGo && wait.off !== "bypass" ? switchOrder(getAis().ais, p.next, limits, now) : [];
  const again = p.mayWrite ? (
    <button key="again" className={open ? "primary" : undefined} disabled={p.off || p.gone} onClick={p.onAgain}>
      {t("limit.again")}
    </button>
  ) : null;
  return (
    <div className="cut" role="status">
      <Dot kind="stopped" />
      <p>{waitText(wait, now, studioT, t("locale"))}</p>
      {open && again}
      {others.map((a, i) => (
        <button key={a.id} className={!open && i === 0 && !a.out ? "primary" : undefined} disabled={p.off} onClick={() => p.onSwitch(a.id, a.name)}>
          {label(a, now)}
        </button>
      ))}
      {!open && again}
      {wait.at !== undefined && (
        <button disabled={!on} onClick={p.onCancel}>
          {t("limit.cancel")}
        </button>
      )}
    </div>
  );
}
