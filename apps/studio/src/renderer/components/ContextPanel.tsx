import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { contextPct, fmtTok, leftBeforeSummary, rowColor, rowLabel, rowPct, windowRows } from "../contextUsage";
import { useT } from "../i18n";
import type { CliId, ContextRow, ContextUsage } from "../types";

/**
 * Body of the Context Usage panel (T-343): one block per AI that took a turn, never a sum (what they share is
 * in each of them). The AI the next message goes to comes first and open.
 */
export function ContextPanel(props: { ais: ContextUsage[]; cli: CliId; clis: Array<{ id: CliId; name: string }> }) {
  const [open, setOpen] = useState<string>(props.cli);
  const mine = props.ais.find((a) => a.cli === props.cli) ?? { cli: props.cli, current: false, turn: 0, used: 0, window: 0, model: "", measured: false, rows: [] };
  const all = [mine, ...props.ais.filter((a) => a.cli !== props.cli && a.measured)];
  const nameOf = (cli: string) => props.clis.find((c) => c.id === cli)?.name ?? cli;
  return (
    <>
      {all.map((a) => (
        <AiContext key={a.cli} usage={a} name={nameOf(a.cli)} open={open === a.cli} onToggle={all.length > 1 ? () => setOpen((o) => (o === a.cli ? "" : a.cli)) : undefined} />
      ))}
    </>
  );
}

function AiContext({ usage: u, name, open, onToggle }: { usage: ContextUsage; name: string; open: boolean; onToggle?: () => void }) {
  const t = useT();
  const head = (
    <>
      {onToggle ? open ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : null}
      <b>{name}</b>
      {u.measured ? <span>{contextPct(u)}%</span> : null}
      {u.measured && !u.current ? <small>{t("ctx.turn", { n: u.turn })}</small> : null}
      <em>{u.measured ? t("ctx.tokens", { used: fmtTok(u.used), window: fmtTok(u.window) }) : t("ctx.none")}</em>
    </>
  );
  return (
    <section className="ctx-ai">
      {onToggle ? (
        <button type="button" className="ctx-ai-head" aria-expanded={open} onClick={onToggle}>
          {head}
        </button>
      ) : (
        <div className="ctx-ai-head">{head}</div>
      )}
      {open ? <AiBody usage={u} name={name} /> : null}
    </section>
  );
}

function AiBody({ usage: u, name }: { usage: ContextUsage; name: string }) {
  const t = useT();
  if (!u.measured) return <p className="ctx-sub">{t("ctx.noneNote", { ai: name })}</p>;
  const rows = windowRows(u);
  const used = rows.filter((r) => r.kind === "used");
  const later = u.rows.filter((r) => r.kind === "deferred" && r.tokens > 0);
  const left = leftBeforeSummary(u);
  const note = left !== undefined ? t("ctx.leftNote", { n: fmtTok(left), ai: name }) : t(rows.some((r) => r.approx) ? "ctx.approxNote" : "ctx.totalNote", { ai: name });
  const width = (n: number) => `${Math.min(100, (n / u.window) * 100)}%`;
  return (
    <div className="ctx-ai-body">
      <i className="ctx-report-bar">
        {used.length ? used.map((r) => <b key={r.id} style={{ width: width(r.tokens), background: rowColor(r) }} />) : <b style={{ width: width(u.used), background: "var(--text-muted)" }} />}
      </i>
      {rows.length ? (
        <ul className="ctx-report-list ctx-rows">
          {rows.map((r) => (
            <Row key={r.id} row={r} share={rowPct(r.tokens, u.window)} />
          ))}
        </ul>
      ) : null}
      {later.length ? (
        <>
          <p className="ctx-sub">{t("ctx.deferred")}</p>
          <ul className="ctx-report-list ctx-rows">
            {later.map((r) => (
              <Row key={r.id} row={r} share="—" />
            ))}
          </ul>
        </>
      ) : null}
      <p className="ctx-report-note">{note}</p>
    </div>
  );
}

function Row({ row: r, share }: { row: ContextRow; share: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const line = (
    <>
      <i style={{ background: rowColor(r) }} />
      <span>
        {rowLabel(r.id, t)}
        {r.items ? open ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : null}
      </span>
      <em>
        {r.approx ? "~" : ""}
        {fmtTok(r.tokens)}
      </em>
      <em>{share}</em>
    </>
  );
  if (!r.items) return <li><div className="ctx-row">{line}</div></li>;
  return (
    <li>
      <button type="button" className="ctx-row" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {line}
      </button>
      {open ? (
        <ul className="ctx-items">
          {r.items.map((i, n) => (
            <li key={`${n}:${i.name}`}>
              <span title={i.name}>{i.name}</span>
              <em>{fmtTok(i.tokens)}</em>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
