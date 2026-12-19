import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, FileCode2, FilePen, FilePlus2, Globe, Info, MessageSquare, Plug, SquareTerminal, Wrench, type LucideIcon } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { diffHunks, summarizeDiff } from "../diffSummary";
import { useRiskText, useT, type T } from "../i18n";
import type { Perm } from "../models";
import {
  alwaysAllowText,
  permEscalation,
  permHosts,
  permKeyAction,
  permLayout,
  permMarks,
  scopeHint,
  scopeLabels,
  tierBadge,
  type PermMark,
  type PermScope,
} from "../permissionUi";
import { languageFor, useTokens, type Tok } from "../syntax";
import type { FilePreview, PermAnswer, RiskLevel } from "../types";
import { DiffTable, TokenLine } from "./CodeView";
import { DiffStat, splitPath } from "./DiffCard";

/**
 * Permission card docked above the composer (docs/frontend/chat.md "Card xin quyền"). TS core cards
 * (`risk.level`): full card (B) or one line (C, `permLayout`), dangerous pieces marked (`permMarks`).
 * Rust Engine cards keep the old layout (tier badge, escalation, hosts, session/workspace scopes).
 */
export function PermissionCard(props: {
  perm: Perm;
  busy: boolean;
  error: boolean;
  /** TS core card. */
  onAnswer: (a: PermAnswer) => void;
  /** TS core card: "Deny with a note" (the composer takes the note). Absent = no such button. */
  onDenyNote?: () => void;
  /** Rust Engine card. */
  onAllow: (scope: PermScope) => void;
  onDeny: () => void;
  /** Start with details open (tests, previews). Default: folded. */
  detailsOpen?: boolean;
}) {
  return props.perm.risk?.level ? <CoreCard {...props} level={props.perm.risk.level} /> : <EngineCard {...props} />;
}

const command = (perm: Perm) => (perm.input as { command?: unknown } | null | undefined)?.command;

/** Lines a command shows before "Show all". */
export const CMD_LINES = 6;

/**
 * Real call text: the command, or the tool input as JSON. Approval is based on this, never on model
 * text. Long commands show `CMD_LINES` lines, then "Show all" (nothing is hidden for good).
 */
function CallText(props: { perm: Perm; markTitle?: (m: PermMark) => string }) {
  const t = useT();
  const c = command(props.perm);
  const isCmd = typeof c === "string";
  const text = isCmd ? c : JSON.stringify(props.perm.input, null, 2);
  const lang = !isCmd ? "json" : /powershell|pwsh/i.test(props.perm.name) ? "powershell" : "shell";
  const tokens = useTokens(text, lang);
  const lines = text.split("\n");
  const marks = isCmd && props.markTitle ? permMarks(text, props.perm.risk) : [];
  const starts: number[] = [];
  lines.reduce((pos, l) => {
    starts.push(pos);
    return pos + l.length + 1;
  }, 0);
  const [all, setAll] = useState(false);
  const long = isCmd && (lines.length > CMD_LINES || text.length > CMD_LINES * 90);
  return (
    <>
      <pre className={`${isCmd ? "perm-cmd" : "perm-input"}${long && !all ? " clamped" : ""}`}>
        <code>
          {isCmd ? <span className="perm-prompt">$ </span> : null}
          {lines.map((l, i) => (
            <Fragment key={i}>
              <MarkedLine text={l} tokens={tokens?.[i]} marks={lineMarks(marks, starts[i]!, l.length)} markTitle={props.markTitle ?? (() => "")} />
              {i < lines.length - 1 ? "\n" : null}
            </Fragment>
          ))}
        </code>
      </pre>
      {long && !all ? (
        <button type="button" className="perm-more-lines" onClick={() => setAll(true)}>
          {t("perm.showAll", { n: lines.length })}
        </button>
      ) : null}
    </>
  );
}

/** Marks of one line, moved to the line's own offsets (a mark may span lines). */
function lineMarks(marks: PermMark[], start: number, length: number): PermMark[] {
  return marks
    .filter((m) => m.end > start && m.start < start + length)
    .map((m) => ({ ...m, start: Math.max(0, m.start - start), end: Math.min(length, m.end - start) }));
}

/** A line of the command with syntax colours, cut at mark edges; marked pieces sit in `<mark>`. */
function MarkedLine(props: { text: string; tokens?: Tok[] | null; marks: PermMark[]; markTitle: (m: PermMark) => string }) {
  if (!props.marks.length) return <TokenLine text={props.text} tokens={props.tokens} />;
  const toks = props.tokens ?? [{ text: props.text, cls: "" }];
  const out: ReactNode[] = [];
  let pos = 0;
  toks.forEach((tok, i) => {
    const s = pos;
    const e = pos + tok.text.length;
    pos = e;
    if (!tok.text) return;
    const cuts = [s, e, ...props.marks.flatMap((m) => [m.start, m.end]).filter((x) => x > s && x < e)].sort((a, b) => a - b);
    const parts: ReactNode[] = [];
    for (let k = 0; k < cuts.length - 1; k++) {
      const a = cuts[k]!;
      const b = cuts[k + 1]!;
      if (a === b) continue;
      const piece = tok.text.slice(a - s, b - s);
      const m = props.marks.find((x) => x.start <= a && b <= x.end);
      parts.push(
        m ? (
          <mark key={k} className={`perm-mark perm-mark-${m.level}`} title={props.markTitle(m) || undefined}>
            {piece}
          </mark>
        ) : (
          piece
        ),
      );
    }
    out.push(
      <span key={i} className={tok.cls || undefined}>
        {parts}
      </span>,
    );
  });
  return <>{out}</>;
}

/**
 * The card takes focus when it shows (not the Allow button, so a stray Enter in flight does nothing
 * twice). Esc denies while focus is on the card or nowhere in particular, never while typing elsewhere.
 */
function useCardFocus(cardRef: RefObject<HTMLDivElement>, id: string, busy: boolean, onEscape: () => void) {
  const esc = useRef(onEscape);
  esc.current = onEscape;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useEffect(() => {
    cardRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || busyRef.current) return;
      const at = document.activeElement;
      if (at && at !== document.body && !cardRef.current?.contains(at)) return;
      e.preventDefault();
      esc.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [id, cardRef]);
}

/** Target of a key on the card: typing somewhere, or a focused button that handles its own Enter. */
function keyTarget(e: React.KeyboardEvent) {
  const el = e.target as HTMLElement;
  return {
    inText: Boolean(el.closest("input, textarea, [contenteditable='true']")),
    onButton: el instanceof HTMLButtonElement,
    mods: e.altKey || e.ctrlKey || e.metaKey,
  };
}

/** Split Allow button: the label allows once, ▾ opens the scope menu (left-aligned, opens upward). */
function AllowSplit(props: {
  label: string;
  enterHint: boolean;
  busy: boolean;
  onOnce: () => void;
  menu: ReactNode | null;
  open: boolean;
  setOpen: (f: (v: boolean) => boolean) => void;
}) {
  const t = useT();
  return (
    <div className="perm-split">
      <button type="button" className="perm-btn perm-allow" disabled={props.busy} onClick={props.onOnce}>
        {props.label}
        {props.enterHint ? <kbd>Enter</kbd> : null}
      </button>
      {props.menu ? (
        <button
          type="button"
          className="perm-btn perm-allow perm-caret"
          disabled={props.busy}
          aria-label={t("perm.scopeMenu")}
          aria-haspopup="menu"
          aria-expanded={props.open}
          onClick={() => props.setOpen((v) => !v)}
        >
          <ChevronDown size={14} />
        </button>
      ) : null}
      {props.open && props.menu ? (
        <div className="perm-scope-menu" role="menu">
          {props.menu}
        </div>
      ) : null}
    </div>
  );
}

/** One-line command for the compact card, with the same marks as the full card. */
function CompactCmd(props: { perm: Perm; markTitle: (m: PermMark) => string }) {
  const cmd = String(command(props.perm) ?? "");
  const marks = permMarks(cmd, props.perm.risk);
  return (
    <code className="perm-cmd1" title={cmd}>
      {marks.length ? <MarkedLine text={cmd} marks={marks} markTitle={props.markTitle} /> : cmd}
    </code>
  );
}

/** First-level parameters of an MCP call; none (e.g. a Codex app's `list_pets`) = no parameter box on the card. */
function paramRows(input: unknown): [string, unknown][] {
  return input && typeof input === "object" && !Array.isArray(input) ? Object.entries(input as Record<string, unknown>) : [];
}

/** MCP / other tools: first-level parameters as key → value, one line each. */
function ParamTable(props: { input: unknown }) {
  const rows = paramRows(props.input);
  return (
    <dl className="perm-kv">
      {rows.map(([k, v]) => (
        <Fragment key={k}>
          <dt>{k}</dt>
          <dd title={typeof v === "string" ? v : JSON.stringify(v)}>{typeof v === "string" ? v : JSON.stringify(v)}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** Icon of the card head by what the call does. */
function headIcon(perm: Perm): LucideIcon {
  if (perm.preview) return perm.preview.before === "" ? FilePlus2 : FilePen;
  if (typeof command(perm) === "string") return SquareTerminal;
  if (typeof (perm.input as { url?: unknown } | null | undefined)?.url === "string") return Globe;
  if (perm.name.startsWith("mcp__")) return Plug;
  return Wrench;
}

const PREVIEW_ROWS = 12;

/** What a write/edit would change: file name + diff (a new file is all additions). */
export function PermPreview(props: { preview: FilePreview }) {
  const t = useT();
  const { path, before, after } = props.preview;
  const [all, setAll] = useState(false);
  const sum = useMemo(() => summarizeDiff(before, after), [before, after]);
  const hunks = useMemo(() => diffHunks(before, after), [before, after]);
  const total = hunks.reduce((n, h) => n + h.rows.length, 0);
  let budget = all ? Infinity : PREVIEW_ROWS;
  const shown = hunks
    .map((h) => {
      const rows = h.rows.slice(0, Math.max(0, budget));
      budget -= rows.length;
      return { ...h, rows };
    })
    .filter((h) => h.rows.length > 0);
  const { dir, name } = splitPath(path);
  return (
    <section className="perm-preview" aria-label={path}>
      <header className="perm-preview-head">
        <span className="diff-card-file">
          <FileCode2 size={15} aria-hidden />
          <span className="diff-path">
            {dir && <span className="dir">{dir}</span>}
            <span className="name">{name}</span>
          </span>
        </span>
        {before === "" ? <span className="perm-new">{t("perm.previewNew")}</span> : null}
        <DiffStat added={sum.added} removed={sum.removed} />
      </header>
      <div className="diff-card-body">
        <DiffTable hunks={shown} lang={languageFor(path)} />
        {total > PREVIEW_ROWS ? (
          <button type="button" className="diff-more" onClick={() => setAll((v) => !v)}>
            {all ? t("diff.collapse") : t("diff.showMore", { n: total - PREVIEW_ROWS })}
          </button>
        ) : null}
      </div>
    </section>
  );
}

/** Plain question for the card head: "Allow creating hello.py?", "Allow running this command?". */
export function permHead(perm: Perm, t: T): string {
  const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
  if (perm.preview) {
    const name = base(perm.preview.path);
    return perm.preview.before === "" ? t("perm.title.create", { name }) : t("perm.title.edit", { name });
  }
  if (typeof command(perm) === "string") return t("perm.title.shell");
  const url = (perm.input as { url?: unknown } | null | undefined)?.url;
  if (typeof url === "string") {
    try {
      return t("perm.title.fetch", { host: new URL(url).hostname });
    } catch {
      /* not a URL: fall through */
    }
  }
  const mcp = perm.name.match(/^mcp__(.+?)__(.+)$/);
  if (mcp) return t("perm.title.mcp", { tool: mcp[2]!, server: mcp[1]! });
  return t("perm.title.tool", { tool: perm.name });
}

function SendError(props: { show: boolean }) {
  const t = useT();
  return props.show ? (
    <p className="perm-error" role="alert">
      <strong>{t("perm.sendFailed")}</strong> {t("perm.sendFailedHint")}
    </p>
  ) : null;
}

export function levelLabel(level: RiskLevel, t: T): string {
  return t(level === "hard_block" ? "perm.level.hardBlock" : level === "danger" ? "perm.level.danger" : level === "caution" ? "perm.level.caution" : "perm.level.safe");
}

/** Seconds left before a Bypass countdown refuses on its own. */
function useCountdown(seconds: number | undefined): number | null {
  const [left, setLeft] = useState(seconds ?? null);
  useEffect(() => {
    if (!seconds) return;
    const end = Date.now() + seconds * 1000;
    setLeft(seconds);
    const id = window.setInterval(() => setLeft(Math.max(0, Math.ceil((end - Date.now()) / 1000))), 250);
    return () => window.clearInterval(id);
  }, [seconds]);
  return seconds ? left : null;
}

function CoreCard(props: {
  perm: Perm;
  level: RiskLevel;
  busy: boolean;
  error: boolean;
  onAnswer: (a: PermAnswer) => void;
  onDenyNote?: () => void;
  detailsOpen?: boolean;
}) {
  const t = useT();
  const text = useRiskText();
  const risk = props.perm.risk!;
  const left = useCountdown(risk.countdown_s);
  const codes = risk.codes ?? risk.reasons.map((r) => r.code);
  // Reasons worth reading: the shown ones from the core that have words (a bare code is never shown).
  const shown = (risk.reasons.length ? risk.reasons.map((r) => r.code) : codes)
    .filter((c, i, a) => a.indexOf(c) === i)
    .filter((c) => Boolean(text(c) || risk.reasons.some((x) => x.code === c)));
  const reason = (c: string) => {
    const r = text(c);
    const fb = risk.reasons.find((x) => x.code === c);
    return { title: r?.title ?? fb?.title ?? c, detail: r?.detail ?? fb?.detail ?? "", safer: r?.safer };
  };
  const first = shown[0] ? reason(shown[0]) : null;
  const red = props.level === "danger" || props.level === "hard_block";
  const isMcp = props.perm.name.startsWith("mcp__") && typeof command(props.perm) !== "string" && !props.perm.preview;
  const [expanded, setExpanded] = useState(false);
  const compact = !expanded && permLayout(props.perm) === "compact";
  const [reasonsOpen, setReasonsOpen] = useState(Boolean(props.detailsOpen));
  const [json, setJson] = useState(false);
  const [menu, setMenu] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const Icon = headIcon(props.perm);
  const title = props.perm.preview ? permHead(props.perm, t) : (first?.title ?? permHead(props.perm, t));
  const tool = risk.source && risk.source !== "agent" ? `${props.perm.name} · ${t(`perm.source.${risk.source}`)}` : props.perm.name;
  const more = shown.slice(1);
  const safer = shown.map((c) => reason(c).safer).filter((x): x is string => Boolean(x));
  const markTitle = (m: PermMark) => m.codes.map((c) => reason(c).title).join(" · ");

  useEffect(() => setMenu(false), [props.perm.request_id]);
  useCardFocus(cardRef, props.perm.request_id, props.busy, () => props.onAnswer("deny"));

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") return; // useCardFocus denies
    const a = permKeyAction(e.key, { level: props.level, hasRule: Boolean(risk.allow_rule), busy: props.busy, ...keyTarget(e) });
    if (!a) return;
    e.preventDefault();
    props.onAnswer(a);
  };

  const allow = (
    <AllowSplit
      label={t("perm.allowOnce")}
      enterHint={!red && !compact}
      busy={props.busy}
      onOnce={() => props.onAnswer("allow_once")}
      open={menu}
      setOpen={setMenu}
      menu={
        risk.allow_rule ? (
          <>
            <button type="button" role="menuitem" onClick={() => props.onAnswer("allow_once")}>
              {t("perm.scope.once")}
              <kbd>1</kbd>
            </button>
            <button type="button" role="menuitem" title={risk.allow_rule} onClick={() => props.onAnswer("allow_always")}>
              {alwaysAllowText(risk.allow_rule, t)}
              <kbd>2</kbd>
            </button>
            <p className="perm-scope-hint">{scopeHint(risk, t)}</p>
          </>
        ) : null
      }
    />
  );

  if (compact) {
    return (
      <div
        ref={cardRef}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className={`perm-card perm-compact perm-level-${props.level}`}
        role="alertdialog"
        aria-label={t("perm.cardLabel")}
      >
        <Icon size={15} className="perm-icon" aria-hidden />
        <CompactCmd perm={props.perm} markTitle={markTitle} />
        {first ? <span className="perm-why1">{first.title}</span> : null}
        {allow}
        <button type="button" className="perm-btn perm-ghost" disabled={props.busy} title="Esc" onClick={() => props.onAnswer("deny")}>
          {t("perm.deny")}
        </button>
        <button type="button" className="perm-btn perm-ghost perm-icon-btn" aria-label={t("perm.expand")} title={t("perm.expand")} onClick={() => setExpanded(true)}>
          <ChevronUp size={15} />
        </button>
      </div>
    );
  }

  return (
    <div
      ref={cardRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className={`perm-card perm-level-${props.level}`}
      role="alertdialog"
      aria-label={t("perm.cardLabel")}
    >
      <header className="perm-head">
        <Icon size={15} className="perm-icon" aria-hidden />
        <h4>{title}</h4>
        <span className={`perm-risk perm-risk-${props.level}`}>{levelLabel(props.level, t)}</span>
        <span className="perm-tool">{tool}</span>
      </header>
      <div className="perm-main">
        {left !== null ? (
          <p className="perm-countdown" role="timer">
            {t("perm.countdown", { n: left })}
          </p>
        ) : null}
        {isMcp && !json && !paramRows(props.perm.input).length ? null : (
          <div className="perm-body">
            {props.perm.preview ? (
              <PermPreview preview={props.perm.preview} />
            ) : isMcp && !json ? (
              <ParamTable input={props.perm.input} />
            ) : (
              <CallText perm={props.perm} markTitle={markTitle} />
            )}
          </div>
        )}
        {first ? (
          <div className="perm-why">
            <Info size={14} aria-hidden />
            <span>
              {first.detail || first.title}
              {more.length || safer.length ? (
                <>
                  {" "}
                  <button type="button" className="perm-more" aria-expanded={reasonsOpen} onClick={() => setReasonsOpen((v) => !v)}>
                    {more.length ? t("perm.moreReasons", { n: more.length }) : t("perm.saferLink")}
                  </button>
                </>
              ) : null}
            </span>
          </div>
        ) : null}
        {reasonsOpen ? (
          <ul className="perm-reasons">
            {more.map((c) => {
              const r = reason(c);
              return (
                <li key={c} title={c}>
                  <strong>{r.title}.</strong> {r.detail}
                </li>
              );
            })}
            {safer.map((x) => (
              <li key={x} className="perm-safer">
                {x}
              </li>
            ))}
          </ul>
        ) : null}
        {/* TAINTED_CONTEXT already says it in the reason line (T-162): no second copy. */}
        {risk.tainted && !codes.includes("TAINTED_CONTEXT") ? <p className="perm-tainted">{t("perm.tainted")}</p> : null}
        <SendError show={props.error} />
      </div>
      <footer className="perm-foot">
        {allow}
        <button type="button" className="perm-btn perm-deny" disabled={props.busy} onClick={() => props.onAnswer("deny")}>
          {t("perm.deny")}
          <kbd>Esc</kbd>
        </button>
        {props.onDenyNote ? (
          <button type="button" className="perm-btn perm-ghost" disabled={props.busy} onClick={props.onDenyNote}>
            <MessageSquare size={14} aria-hidden />
            {t("perm.denyNote")}
          </button>
        ) : null}
        <span className="perm-spacer" />
        {isMcp ? (
          <button type="button" className="perm-btn perm-ghost" onClick={() => setJson((v) => !v)}>
            {json ? t("perm.table") : "JSON"}
          </button>
        ) : null}
      </footer>
    </div>
  );
}

function EngineCard(props: { perm: Perm; busy: boolean; error: boolean; onAllow: (scope: PermScope) => void; onDeny: () => void }) {
  const t = useT();
  const scopes = scopeLabels(props.perm, t);
  const permEsc = permEscalation(props.perm);
  const permHostList = permHosts(props.perm);
  return (
    <div className="banner warn perm-card" role="alertdialog" aria-label={permEsc ? t("perm.esc.label") : t("perm.cardLabel")}>
      <h4>
        <span className={`perm-tier ${tierBadge(permEsc ? "block" : props.perm.risk?.tier, t).cls}`}>
          {tierBadge(permEsc ? "block" : props.perm.risk?.tier, t).label}
        </span>
        {permEsc
          ? t("perm.esc.title", { count: permEsc.count })
          : props.perm.risk?.reasons[0]?.title
            ? t("perm.askWithReason", { reason: props.perm.risk.reasons[0].title, tool: props.perm.name })
            : t("perm.ask", { tool: props.perm.name })}
      </h4>
      {permEsc ? <p className="perm-esc-desc">{permEsc.stop_only ? t("perm.esc.stopOnly") : t("perm.esc.desc")}</p> : null}
      <CallText perm={props.perm} />
      {permEsc && permEsc.blocked.length ? (
        <>
          <p className="perm-hosts-label">{t("perm.esc.blocked")}</p>
          <ul className="perm-reasons">
            {permEsc.blocked.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </>
      ) : null}
      {permHostList.length ? (
        <>
          <p className="perm-hosts-label">{t("perm.hostsLabel")}</p>
          <ul className="perm-hosts">
            {permHostList.map((h) => (
              <li key={h}>
                <code>{h}</code>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {props.perm.risk?.reasons.length && !permEsc ? (
        <ul className="perm-reasons">
          {props.perm.risk.reasons.map((r) => (
            <li key={r.code} title={r.code}>
              <strong>{r.title}.</strong> {r.detail}
            </li>
          ))}
        </ul>
      ) : null}
      <SendError show={props.error} />
      <div className="row perm-actions">
        {permEsc?.stop_only ? null : (
          <button type="button" className="perm-btn perm-allow" disabled={props.busy} onClick={() => props.onAllow("once")}>
            {permEsc ? t("perm.esc.run") : t("perm.allowOnce")}
          </button>
        )}
        {scopes ? (
          <>
            <button type="button" className="perm-btn perm-ghost" disabled={props.busy} title={t("perm.sessionTip")} onClick={() => props.onAllow("session")}>
              {scopes.session}
            </button>
            <button type="button" className="perm-btn perm-ghost" disabled={props.busy} title={t("perm.workspaceTip")} onClick={() => props.onAllow("workspace")}>
              {scopes.workspace}
            </button>
          </>
        ) : null}
        <button type="button" className={permEsc?.stop_only ? "perm-btn perm-allow" : "perm-btn perm-ghost"} disabled={props.busy} onClick={props.onDeny}>
          {permEsc ? t("perm.esc.stop") : t("perm.deny")}
        </button>
      </div>
    </div>
  );
}
