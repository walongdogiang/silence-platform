import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { aiName } from "../ais";
import { useT, type T } from "../i18n";
import { outNow, resetLabel, type QuotaMap } from "../quotaState";
import { ringOf, type Ring, type UseMap } from "../quotaUse";
import type { CliId } from "../types";
import { UsageRing } from "./UsageRing";

function said(r: Ring, now: number, t: T): string {
  const what = r.pct !== undefined ? t("ring.used", { pct: r.pct }) : t(r.tone === "full" ? "ring.out" : "ring.unknown");
  return r.resetsAt !== undefined ? `${what} · ${t("ring.resets", { time: resetLabel(r.resetsAt, now) })}` : what;
}

/** For a list of AIs: empty while nothing is known, so that it does not read as 0%. `short`: only the number, 100% when it is out. */
export type Limit = { text: string; short: string; tone: Ring["tone"] };
export const limitOf = (r: Ring, now: number, t: T): Limit =>
  r.pct === undefined && !r.tone ? { text: "", short: "", tone: "" } : { text: said(r, now, t), short: `${drawn(r)}%`, tone: r.tone };

const tone = (r: Ring) => (r.tone ? ` ${r.tone}` : "");
/** All around when the AI is out, whether or not it gave a number. */
const drawn = (r: Ring) => (r.tone === "full" ? 100 : (r.pct ?? 0));

/** At the foot of the chat list: how much of its limit the open chat's AI has used, as it last said (T-372.15). A click lists every AI. */
export function QuotaRing(props: { cli: CliId; clis: ReadonlyArray<{ id: CliId; name: string }>; use: UseMap; quota: QuotaMap; now: number }) {
  const t = useT();
  const { use, quota, now } = props;
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const open = at !== null;
  useEffect(() => {
    if (!open) return;
    const close = () => setAt(null);
    const onDown = (e: MouseEvent) => {
      if (![button, pop].some((x) => x.current?.contains(e.target as Node))) close();
    };
    // Esc is for the list alone: it must not go on to deny an approval card.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const ring = (cli: CliId) => ringOf(use, cli, outNow(quota, cli, now), now);
  const mine = ring(props.cli);
  const label = `${aiName(props.cli)}: ${said(mine, now, t)}`;
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`quota-ring${tone(mine)}`}
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt(open ? null : { left: 8, bottom: window.innerHeight - r.top + 8 });
        }}
      >
        <UsageRing pct={drawn(mine)} size={18} />
        {mine.pct !== undefined ? <span>{mine.pct}%</span> : null}
      </button>
      {at
        ? createPortal(
            <div ref={pop} className="quota-pop" role="dialog" aria-label={t("ring.title")} style={at}>
              <strong>{t("ring.title")}</strong>
              {props.clis.map((c) => {
                const r = ring(c.id);
                return (
                  <div key={c.id} className="quota-pop-row">
                    <span className={`quota-ring${tone(r)}`}>
                      <UsageRing pct={drawn(r)} size={18} />
                    </span>
                    <span className="quota-pop-name">{c.name}</span>
                    <small>{said(r, now, t)}</small>
                  </div>
                );
              })}
              <p>{t("ring.note")}</p>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
