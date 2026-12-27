import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, FileCode2, FilePen, FilePlus2, Globe, Info, KeyRound, MessageSquare, Plug, ShieldQuestion, SquareTerminal, Wrench, type LucideIcon } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { dialogOpen, focusWhenFree } from "../cardFocus";
import { countRows, diffRows, hunksOf } from "../diffSummary";
import { useRiskText, useT, type T } from "../i18n";
import type { Perm } from "../models";
import {
  alwaysAllowText,
  permKeyAction,
  permLayout,
  permMarks,
  ruleWhy,
  scopeHint,
  type PermMark,
} from "../permissionUi";
import { languageFor, useTokens } from "../syntax";
import { vscodeTarget } from "../vscodeTarget";
import type { FilePreview, PermAnswer, PermissionRisk, PermissionRule, RiskLevel } from "../types";
import { DiffTable, TokenLine, type LineMark } from "./CodeView";
import { DiffStat, splitPath } from "./DiffCard";
import { VsCodeButton } from "./VsCodeButton";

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
              <TokenLine text={l} tokens={tokens?.[i]} marks={lineMarks(marks, starts[i]!, l.length, props.markTitle ?? (() => ""))} />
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
function lineMarks(marks: PermMark[], start: number, length: number, title: (m: PermMark) => string): LineMark[] {
  return marks
    .filter((m) => m.end > start && m.start < start + length)
    .map((m) => ({ start: Math.max(0, m.start - start), end: Math.min(length, m.end - start), className: `perm-mark perm-mark-${m.level}`, title: title(m) || undefined }));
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
    const giveUp = focusWhenFree(() => cardRef.current?.focus({ preventScroll: true }));
    const onKey = (e: KeyboardEvent) => {
      // `repeat`: held down since it closed a dialog, not meant for the card that has the focus now.
      if (e.key !== "Escape" || e.defaultPrevented || e.repeat || busyRef.current || dialogOpen()) return;
      const at = document.activeElement;
      if (at && at !== document.body && !cardRef.current?.contains(at)) return;
      // Nobody denies a card they cannot see (the pane fills the window, T-372.1).
      if (!cardRef.current?.getClientRects().length) return;
      e.preventDefault();
      esc.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      giveUp();
      document.removeEventListener("keydown", onKey);
    };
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
          title={t("perm.scopeMenu")}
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
      <TokenLine text={cmd} marks={lineMarks(marks, 0, cmd.length, props.markTitle)} />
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
  const rows = useMemo(() => diffRows(before, after), [before, after]);
  const sum = countRows(rows);
  const hunks = useMemo(() => hunksOf(rows), [rows]);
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
        <DiffTable hunks={shown} rows={rows} lang={languageFor(path)} />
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

/** Where the call holds what looks like a key (T-379.2). The place is the AI's own text; the core lets only plain names through. */
function SecretPlaces(props: { places: NonNullable<PermissionRisk["secret_args"]> }) {
  const t = useT();
  const unread = props.places.some((p) => p.kind === "too long to check");
  const places = props.places.filter((p) => p.kind !== "too long to check");
  return (
    <div className="perm-why">
      <KeyRound size={14} aria-hidden />
      <span>
        {places.length ? `${t("perm.secretAt")} ` : null}
        {places.map((p, i) => (
          <Fragment key={p.arg}>
            {i ? ", " : null}
            {p.arg === "?" ? null : <code className="perm-rule">{p.arg}</code>}
            {p.arg === "?" ? p.kind : ` (${p.kind})`}
          </Fragment>
        ))}
        {places.length && unread ? ". " : null}
        {unread ? t("perm.secretUnread") : null}
      </span>
    </div>
  );
}

/** Which rule asks (T-297). A repo may have written its text: quoted whole as code, hidden characters boxed, no tooltip (it would not box them). */
function RuleWhy(props: { rule: PermissionRule }) {
  const t = useT();
  const [before, after] = ruleWhy(props.rule, t);
  return (
    <div className="perm-why">
      <ShieldQuestion size={14} aria-hidden />
      <span>
        {before}
        <code className="perm-rule">
          <TokenLine text={props.rule.text} />
        </code>
        {after}
      </span>
    </div>
  );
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

/**
 * Permission card docked above the composer (docs/frontend/chat.md "Card xin quyền"): full card (B) or one
 * line (C, `permLayout`), dangerous pieces marked (`permMarks`). The core always sends `risk.level`; a card
 * without it is drawn as dangerous, so it can still be answered.
 */
export function PermissionCard(props: {
  perm: Perm;
  busy: boolean;
  error: boolean;
  onAnswer: (a: PermAnswer) => void;
  /** "Deny with a note" (the composer takes the note). Absent = no such button. */
  onDenyNote?: () => void;
  /** Folders the edited file may be in, the chat's own first (`vscodeTarget`). None = no "Open in VS Code". */
  roots?: (string | undefined)[];
  /** Start with details open (tests, previews). Default: folded. */
  detailsOpen?: boolean;
}) {
  const t = useT();
  const text = useRiskText();
  const risk: PermissionRisk = props.perm.risk ?? { tier: "block", reasons: [] };
  const level: RiskLevel = risk.level ?? "danger";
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
  const red = level === "danger" || level === "hard_block";
  const isMcp = props.perm.name.startsWith("mcp__") && typeof command(props.perm) !== "string" && !props.perm.preview;
  const [expanded, setExpanded] = useState(false);
  const compact = !expanded && permLayout(props.perm) === "compact";
  const [reasonsOpen, setReasonsOpen] = useState(Boolean(props.detailsOpen));
  const [json, setJson] = useState(false);
  const [menu, setMenu] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const Icon = headIcon(props.perm);
  const target = props.perm.edit_path ? vscodeTarget(props.perm.edit_path, props.roots ?? []) : null;
  // A green risk is not worth the heading when a rule asks (T-297). A yellow or red one keeps it and the first reason: a repo's rule must not push it down.
  const ruleFirst = Boolean(risk.rule) && (risk.tier === "auto" || risk.tier === "logged");
  const title = props.perm.preview || ruleFirst ? permHead(props.perm, t) : (first?.title ?? permHead(props.perm, t));
  const tool = risk.source && risk.source !== "agent" ? `${props.perm.name} · ${t(`perm.source.${risk.source}`)}` : props.perm.name;
  const more = shown.slice(1);
  const safer = shown.map((c) => reason(c).safer).filter((x): x is string => Boolean(x));
  const markTitle = (m: PermMark) => m.codes.map((c) => reason(c).title).join(" · ");

  useEffect(() => setMenu(false), [props.perm.request_id]);
  useCardFocus(cardRef, props.perm.request_id, props.busy, () => props.onAnswer("deny"));

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" || e.repeat) return; // useCardFocus denies
    const a = permKeyAction(e.key, { level, hasRule: Boolean(risk.allow_rule), busy: props.busy, ...keyTarget(e) });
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
        className={`perm-card perm-compact perm-level-${level}`}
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
      className={`perm-card perm-level-${level}`}
      role="alertdialog"
      aria-label={t("perm.cardLabel")}
    >
      <header className="perm-head">
        <Icon size={15} className="perm-icon" aria-hidden />
        <h4>{title}</h4>
        <span className={`perm-risk perm-risk-${level}`}>{levelLabel(level, t)}</span>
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
        {risk.rule && ruleFirst ? <RuleWhy rule={risk.rule} /> : null}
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
        {risk.secret_args?.length ? <SecretPlaces places={risk.secret_args} /> : null}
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
        {risk.rule && !ruleFirst ? <RuleWhy rule={risk.rule} /> : null}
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
        {/* Not an answer: the file opens and the card keeps waiting (T-219). */}
        {target ? <VsCodeButton key={props.perm.request_id} root={target.root} path={target.path} labeled="md" onlyExisting /> : null}
      </footer>
    </div>
  );
}
