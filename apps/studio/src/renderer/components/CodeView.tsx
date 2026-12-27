import { Check, Copy, FileCode2 } from "lucide-react";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { rowTokens, sidesOf } from "../codeRows";
import type { DiffHunk, DiffRow } from "../diffSummary";
import { languageFor, useTokens, useTokenSets, type Tok } from "../syntax";
import { inlineChanges, type ParsedDiff } from "../unifiedDiff";
import { useT } from "../i18n";

/** A marked range of a line (end exclusive). */
export type LineMark = { start: number; end: number; className: string; title?: string };

/**
 * Characters that show nothing or reorder the text around them (control, zero-width, bidirectional, blank
 * letters, tags, variation selectors, a return inside a line): code can read differently from what runs. Zero-width joiners and
 * U+FE0F stay: emoji and some scripts need them.
 */
const HIDDEN =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\u2800\u3164\ufe00-\ufe0e\ufeff\uffa0\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]|\r(?!$)/u;
const HIDDEN_SPLIT = new RegExp(`(${HIDDEN.source})`, "u");

/** How many hidden characters a line has. */
export const hiddenIn = (text: string): number => (HIDDEN.test(text) ? (text.split(HIDDEN_SPLIT).length - 1) / 2 : 0);

/** The text with each hidden character boxed under its code (`U+202E`); it stays in the DOM, so a copy is exact. */
function shown(text: string): ReactNode {
  if (!HIDDEN.test(text)) return text;
  return text.split(HIDDEN_SPLIT).map((part, i) =>
    i % 2 ? (
      <span key={i} className="hidden-char" data-code={`U+${part.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/**
 * One line of code: colours from `tokens`, and `marks` (the changed part of a diff line, a risky part of
 * a command, a find result). The tokens are only used while they spell `text`: colours that arrive late
 * for another text must never change what the line says.
 */
export function TokenLine(props: { text: string; tokens?: Tok[] | null; marks?: LineMark[] }) {
  const { text, marks = [] } = props;
  if (!text) return <>{" "}</>;
  const toks = props.tokens && props.tokens.map((t) => t.text).join("") === text ? props.tokens : [{ text, cls: "" }];
  let pos = 0;
  return (
    <>
      {toks.map((tok, i) => {
        const s = pos;
        const e = (pos += tok.text.length);
        if (!tok.text) return null;
        const cuts = [s, e, ...marks.flatMap((m) => [m.start, m.end]).filter((x) => x > s && x < e)].sort((a, b) => a - b);
        const pieces = cuts.slice(1).map((end, k) => {
          const start = cuts[k]!;
          if (start === end) return null;
          const piece = shown(text.slice(start, end));
          const on = marks.filter((m) => m.start <= start && end <= m.end);
          return on.length ? (
            <mark key={k} className={on.map((m) => m.className).join(" ")} title={on.find((m) => m.title)?.title}>
              {piece}
            </mark>
          ) : (
            <Fragment key={k}>{piece}</Fragment>
          );
        });
        return tok.cls ? (
          <span key={i} className={tok.cls}>
            {pieces}
          </span>
        ) : (
          <Fragment key={i}>{pieces}</Fragment>
        );
      })}
    </>
  );
}

export function CopyButton(props: { text: string; label?: string }) {
  const tr = useT();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button
      type="button"
      className="code-copy"
      title={done ? tr("code.copied") : tr("code.copy")}
      aria-label={done ? tr("code.copied") : (props.label ?? tr("code.copyCode"))}
      onClick={() => {
        void navigator.clipboard?.writeText(props.text).then(() => setDone(true));
      }}
    >
      {done ? <Check size={13} /> : <Copy size={13} />}
      <span>{done ? tr("code.copied") : tr("common.copy")}</span>
    </button>
  );
}

/** Changed part of each row (`inlineChanges`), by row. */
export function changeMarks(rows: DiffRow[]): Map<DiffRow, LineMark[]> {
  return new Map([...inlineChanges(rows)].map(([i, [start, end]]) => [rows[i]!, [{ start, end, className: "chg" }]]));
}

/** One row: change stripe | line number | code. Same markup in the chat's tables and the file/diff view. */
export function DiffRowView(props: { row: DiffRow; index?: number; numbered: boolean; tokens?: Tok[]; marks?: LineMark[] }) {
  const tr = useT();
  const { row, tokens, marks } = props;
  return (
    <tr
      className={`diff-row ${row.kind}`}
      data-row={props.index}
      aria-label={row.kind === "add" ? tr("code.added") : row.kind === "del" ? tr("code.removed") : undefined}
    >
      <td className="mk" aria-hidden />
      {props.numbered && <td className="ln">{row.kind === "del" ? row.oldNo : row.newNo}</td>}
      <td className="code">
        <TokenLine text={row.text} tokens={tokens} marks={marks} />
      </td>
    </tr>
  );
}

/** With the whole file known, a table coloured from its first line on may read this far; past it, each hunk alone. */
const WHOLE_FILE_ROWS = 2000;

/**
 * Bảng diff unified: vạch màu | số dòng | code có syntax highlight + tô phần chữ đổi. `rows`: every row
 * of the file the hunks were cut from (`hunksOf`), so a hunk that starts inside a comment or string is coloured right.
 */
export function DiffTable(props: { hunks: DiffHunk[]; lang: string; rows?: DiffRow[] }) {
  const tr = useT();
  const { hunks, rows } = props;
  const runs = useMemo(() => {
    const last = hunks[hunks.length - 1]?.rows.slice(-1)[0];
    const end = rows && last ? rows.indexOf(last) + 1 : 0;
    const texts = end > 0 && end <= WHOLE_FILE_ROWS ? [rows!.slice(0, end)] : hunks.map((h) => h.rows);
    return texts.map((r) => ({ rows: r, ...sidesOf(r) }));
  }, [hunks, rows]);
  const sets = useTokenSets(
    useMemo(() => runs.flatMap((r) => r.texts), [runs]),
    props.lang,
  );
  const tokens = useMemo(() => {
    const out = new Map<DiffRow, Tok[] | undefined>();
    runs.forEach((run, k) => rowTokens(run.at, sets.slice(2 * k, 2 * k + 2)).forEach((t, i) => out.set(run.rows[i]!, t)));
    return out;
  }, [runs, sets]);
  const marks = useMemo(() => hunks.map((h) => changeMarks(h.rows)), [hunks]);
  const numbered = hunks.some((h) => h.rows.some((r) => r.oldNo !== undefined || r.newNo !== undefined));

  return (
    <table className={`diff-table${numbered ? "" : " no-ln"}`}>
      <tbody>
        {hunks.map((h, hi) => (
          <Fragment key={hi}>
            {(h.skippedBefore > 0 || (hi > 0 && !numbered)) && (
              <tr className="diff-skip">
                <td colSpan={3}>{h.skippedBefore > 0 ? `⋯ ${tr("code.unchanged", { n: h.skippedBefore })}` : "⋯"}</td>
              </tr>
            )}
            {h.rows.map((r, i) => (
              <DiffRowView key={i} row={r} numbered={numbered} tokens={tokens.get(r)} marks={marks[hi]!.get(r)} />
            ))}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

/** Code block thường trong câu trả lời: header ngôn ngữ + Copy, body có highlight. */
export function CodeBlock(props: { lang?: string; text: string }) {
  const text = props.text.replace(/\n$/, "");
  const lang = languageFor(props.lang);
  const tokens = useTokens(text, lang);
  const lines = text.split("\n");
  return (
    <div className="code-card">
      <div className="code-card-head">
        <span className="code-lang">{props.lang || "text"}</span>
        <CopyButton text={text} />
      </div>
      <pre className="code-body">
        <code>
          {lines.map((l, i) => (
            <Fragment key={i}>
              <TokenLine text={l} tokens={tokens?.[i]} />
              {i < lines.length - 1 ? "\n" : null}
            </Fragment>
          ))}
        </code>
      </pre>
    </div>
  );
}

/** Khối ```diff trong câu trả lời: header đường dẫn + `+N −M` + Copy, body là `DiffTable`. */
export function DiffBlock(props: {
  text: string;
  parsed: ParsedDiff;
  fenceLang?: string;
  openPath?: string | null;
  openLine?: number;
  onOpenFile?: (path: string, line?: number) => void;
}) {
  const tr = useT();
  const { parsed } = props;
  const lang = languageFor(parsed.path ?? (props.fenceLang !== "diff" ? props.fenceLang : undefined));
  const path = parsed.path ?? "diff";
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const dir = slash >= 0 ? path.slice(0, slash + 1) : "";
  const name = slash >= 0 ? path.slice(slash + 1) : path;
  const canOpen = Boolean(props.openPath && props.onOpenFile);
  const label = (
    <span className="diff-path">
      {dir && <span className="dir">{dir}</span>}
      <span className="name">{name}</span>
    </span>
  );
  return (
    <div className="code-card diff-block">
      <div className="code-card-head">
        <FileCode2 size={14} aria-hidden className="code-icon" />
        {canOpen ? (
          <button
            type="button"
            className="code-path-btn"
            title={tr("md.open", { path: props.openPath ?? "" })}
            onClick={() => props.onOpenFile!(props.openPath!, props.openLine)}
          >
            {label}
          </button>
        ) : (
          label
        )}
        <span className="diff-stat">
          <span className="add">+{parsed.added}</span>
          <span className="del">−{parsed.removed}</span>
        </span>
        <CopyButton text={props.text.replace(/\n$/, "")} label={tr("code.copyDiff")} />
      </div>
      <div className="code-card-body">
        <DiffTable hunks={parsed.hunks} lang={lang} />
      </div>
    </div>
  );
}
