import { ChevronDown, ChevronUp, X } from "lucide-react";
import { forwardRef, memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { blocksOf, findInRows, lineOfRow, MAX_MATCHES, newLineAt, place, rowOfLine, rowOfNewLine, rowTokens, sidesOf, textBetween, type Block, type Point } from "../codeRows";
import { foldRows, type DiffPart, type DiffRow } from "../diffSummary";
import { withKeys } from "../appMenu";
import { useT } from "../i18n";
import { useTokenSets, type Tok } from "../syntax";
import { pickLine } from "../vscodeTarget";
import { hiddenIn } from "../hiddenChars";
import { changeMarks, DiffRowView, type LineMark } from "./CodeView";

/** Font and size from Settings → Appearance → Code & terminal. */
export type CodeFont = { font: string; size: number };

export type CodeViewerHandle = {
  /** Line the user is at, for "Open in VS Code"; undefined = top of the file. */
  lineInView(): number | undefined;
  openFind(): void;
};

/** Empty space above and below the code. */
const PAD = 8;
/** Blocks this far outside the view are drawn as rows too, so scrolling rarely meets plain text. */
const AHEAD_PX = 400;
/** A longer line (minified code) is cut on screen; a copy still has all of it. */
const MAX_COLS = 10_000;
/** More rows than this and the end is left out: the browser cannot lay out a page that tall. */
export const MAX_ROWS = 200_000;

/** The row with its text cut to `MAX_COLS`. */
const cut = (r: DiffRow): DiffRow => (r.text.length > MAX_COLS ? { ...r, text: `${r.text.slice(0, MAX_COLS)} …` } : r);

type BlockProps = Block & {
  rows: DiffRow[];
  drawn: boolean;
  tokens: (Tok[] | undefined)[];
  marks: Map<number, LineMark[]>;
};

/** 50 rows. Far from the view: one plain text of the same height. Near it: real rows. */
const RowBlock = memo(
  function RowBlock(props: BlockProps) {
    const { rows, from, to, drawn } = props;
    const shown = useMemo(() => rows.slice(from, to + 1).map(cut), [rows, from, to]);
    const height = `calc(${to - from + 1} * var(--code-line))`;
    if (!drawn) {
      return (
        <pre className="code-far" data-from={from} data-to={to} style={{ height }}>
          {shown.map((r) => r.text).join("\n")}
        </pre>
      );
    }
    return (
      <div className="code-near" data-block={from} style={{ height }}>
        <table className="diff-table">
          <tbody>
            {shown.map((r, i) => (
              <DiffRowView key={i} row={r} index={from + i} numbered tokens={props.tokens[from + i]} marks={props.marks.get(from + i)} />
            ))}
          </tbody>
        </table>
      </div>
    );
  },
  (a, b) => {
    if (a.rows !== b.rows || a.from !== b.from || a.to !== b.to || a.drawn !== b.drawn) return false;
    if (!b.drawn) return true;
    for (let i = b.from; i <= b.to; i++) if (a.tokens[i] !== b.tokens[i] || a.marks.get(i) !== b.marks.get(i)) return false;
    return true;
  },
);

/** Row and column of a selection end inside `el` (a row or a far block); the row's start when it is not in the code itself. */
function pointIn(el: Element, node: Node, offset: number): Point {
  const row = el.getAttribute("data-row");
  const host = row === null ? el : el.querySelector(".code")!;
  const from = Number(row ?? el.getAttribute("data-from"));
  if (!host.contains(node)) return { row: from, col: 0 };
  const r = document.createRange();
  r.selectNodeContents(host);
  r.setEnd(node, offset);
  const before = r.toString().split("\n");
  const col = before[before.length - 1]!.length;
  return { row: from + before.length - 1, col: col > MAX_COLS ? Infinity : col };
}

/** The selected part of the code, whatever the selection's ends are on; `null` when it touches no row. */
function selectedPoints(root: HTMLElement): [Point, Point] | null {
  const sel = document.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  const hit = [...root.querySelectorAll("[data-row],[data-from]")].filter((el) => range.intersectsNode(el));
  const first = hit[0];
  const last = hit[hit.length - 1];
  if (!first || !last) return null;
  return [
    first.contains(range.startContainer) ? pointIn(first, range.startContainer, range.startOffset) : { row: Number(first.getAttribute("data-row") ?? first.getAttribute("data-from")), col: 0 },
    last.contains(range.endContainer) ? pointIn(last, range.endContainer, range.endOffset) : { row: Number(last.getAttribute("data-row") ?? last.getAttribute("data-to")), col: Infinity },
  ];
}

/** Blocks a selection starts or ends in: drawing them the other way now would drop the selection. */
function heldBlocks(): Set<number> {
  const sel = document.getSelection();
  if (!sel || sel.isCollapsed) return new Set();
  const ends = [sel.anchorNode, sel.focusNode].map((n) => (n instanceof Element ? n : n?.parentElement)?.closest<HTMLElement>("[data-from],[data-block]"));
  return new Set(ends.flatMap((el) => (el ? [Number(el.dataset.from ?? el.dataset.block)] : [])));
}

/** Width of a line in characters: tabs four, wide scripts and emoji two, a boxed hidden character about eight. */
function columns(text: string): number {
  let n = 7 * hiddenIn(text);
  for (const c of text.length > MAX_COLS ? text.slice(0, MAX_COLS) : text) n += c === "\t" ? 4 : c < "\u1100" ? 1 : 2;
  return n;
}

const NO_TEXTS: string[] = [];

/**
 * Read-only view of a file, or of a diff with its unchanged parts folded (T-281). Every row has the same
 * height and never wraps, so a row's place is plain arithmetic; only blocks near the view are real rows,
 * the rest is plain text, which keeps the native scrollbar and text selection. A copy is built from the rows.
 * `memo`: the app renders on every piece of a reply; an open file must not be walked through each time.
 */
export const CodeViewer = memo(forwardRef<
  CodeViewerHandle,
  {
    /** All rows of the file; a plain file is all `ctx` rows. Keep the same array while the text is the same. */
    rows: DiffRow[];
    /** Fold the unchanged parts away. */
    diff: boolean;
    lang: string;
    /** Too large to colour. */
    plain: boolean;
    label: string;
    font: string;
    size: number;
    /** Go to this line of the new file, once per `n`. */
    reveal?: { line: number; n: number };
    /** Last `n` gone to; the parent keeps it, so coming back to this tab does not jump again. */
    revealed: { current: number };
  }
>(function CodeViewer(props, ref) {
  const t = useT();
  const { rows, diff, lang, reveal, revealed } = props;
  const lineH = Math.round(props.size * 1.55);
  const scroller = useRef<HTMLDivElement>(null);
  const lines = useRef<HTMLDivElement>(null);

  // Gaps the user opened, by first row; a new diff starts folded again.
  const [opened, setOpened] = useState<{ rows: DiffRow[]; gaps: Set<number> }>({ rows, gaps: new Set() });
  const gaps = opened.rows === rows ? opened.gaps : null;
  const { parts, lines: lineCount } = useMemo(() => {
    const base: DiffPart[] = diff ? foldRows(rows) : [{ from: 0, to: rows.length - 1, gap: false }];
    return place(base.map((p) => (p.gap && gaps?.has(p.from) ? { ...p, gap: false } : p)));
  }, [rows, diff, gaps]);
  const blocks = useMemo(() => parts.map((p) => (p.gap ? [] : blocksOf(p))), [parts]);
  const openGap = (from: number) => setOpened({ rows, gaps: new Set([...(gaps ?? []), from]) });

  const sides = useMemo(() => sidesOf(rows), [rows]);
  const sets = useTokenSets(props.plain || lang === "plaintext" ? NO_TEXTS : sides.texts, lang);
  const tokens = useMemo(() => rowTokens(sides.at, sets), [sides, sets]);

  // ---- Find ----
  const [find, setFind] = useState<{ query: string; at: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const query = find?.query ?? "";
  const matches = useMemo(() => findInRows(rows, query), [rows, query]);
  const current = find ? matches[Math.min(find.at, matches.length - 1)] : undefined;
  const changed = useMemo(() => {
    const byRow = changeMarks(rows);
    return new Map(rows.flatMap((r, i) => (byRow.has(r) ? [[i, byRow.get(r)!] as const] : [])));
  }, [rows]);
  const found = useMemo(() => {
    const byRow = new Map<number, LineMark[]>();
    for (const m of matches) {
      if (m.start >= MAX_COLS) continue; // not on screen
      if (!byRow.has(m.row)) byRow.set(m.row, [...(changed.get(m.row) ?? [])]);
      byRow.get(m.row)!.push({ start: m.start, end: m.end, className: "find-hit" });
    }
    return byRow.size ? new Map([...changed, ...byRow]) : changed;
  }, [changed, matches]);
  const marks = useMemo(() => {
    if (!current) return found;
    return new Map(found).set(current.row, [...(found.get(current.row) ?? []), { start: current.start, end: current.end, className: "find-cur" }]);
  }, [found, current]);

  // ---- Which blocks are real rows ----
  const [drawn, setDrawn] = useState<ReadonlySet<number>>(new Set());
  function draw() {
    const el = scroller.current;
    if (!el) return;
    const top = (el.scrollTop - PAD - AHEAD_PX) / lineH;
    const bottom = (el.scrollTop + el.clientHeight - PAD + AHEAD_PX) / lineH;
    const near = new Set(blocks.flatMap((bs) => bs.filter((b) => b.line <= bottom && b.line + b.to - b.from >= top).map((b) => b.from)));
    for (const from of heldBlocks()) {
      if (drawn.has(from)) near.add(from);
      else near.delete(from);
    }
    if (near.size !== drawn.size || [...near].some((from) => !drawn.has(from))) setDrawn(near);
  }

  // ---- Going to a row ----
  const [goal, setGoal] = useState<{ row: number; centre: boolean } | null>(null);
  /** The current match may be far to the right: bring it into view once its row is drawn. */
  const sideways = useRef(false);
  function goTo(row: number, centre: boolean) {
    const gap = parts.find((p) => p.gap && row >= p.from && row <= p.to);
    if (gap) openGap(gap.from);
    setGoal({ row, centre });
  }
  const [here, setHere] = useState<number | null>(null);

  useEffect(() => {
    if (!reveal || revealed.current === reveal.n || !rows.length) return;
    revealed.current = reveal.n;
    const row = rowOfNewLine(rows, reveal.line);
    setHere(row);
    goTo(row, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal?.n, rows]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!goal || !el) return;
    const y = PAD + lineOfRow(parts, goal.row) * lineH;
    if (goal.centre || y < el.scrollTop + lineH || y + 2 * lineH > el.scrollTop + el.clientHeight) el.scrollTop = y - (el.clientHeight - lineH) / 2;
    setGoal(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goal, parts]);

  // New rows, a gap opened, a jump, another font size. Not after every render: reading the scroll place
  // right after rows were swapped makes the browser lay out twice per frame while scrolling.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(draw, [blocks, lineH, goal]);

  useLayoutEffect(() => {
    if (!sideways.current) return;
    const el = scroller.current;
    const hit = lines.current?.querySelector("mark.find-cur");
    if (!el || !hit) return;
    sideways.current = false;
    const a = hit.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    if (a.left < b.left + 60 || a.right > b.right - 20) el.scrollLeft += a.left - b.left - b.width / 3;
  });
  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => {
    const again = () => drawRef.current();
    const size = new ResizeObserver(again);
    size.observe(scroller.current!);
    document.addEventListener("selectionchange", again); // a held block may be free now
    return () => {
      size.disconnect();
      document.removeEventListener("selectionchange", again);
    };
  }, []);

  /** Row at the top edge of the view (`below`: at the bottom edge). */
  function edgeRow(below = false): number {
    const el = scroller.current!;
    const line = Math.max(0, Math.floor((el.scrollTop + (below ? el.clientHeight : 0) - PAD) / lineH));
    return rowOfLine(parts, line) ?? rowOfLine(parts, line + 1) ?? 0;
  }

  function search(q: string) {
    const top = edgeRow();
    const next = findInRows(rows, q);
    const at = Math.max(0, next.findIndex((m) => m.row >= top));
    setFind({ query: q, at });
    if (next[at]) {
      sideways.current = true;
      goTo(next[at].row, false);
    }
  }
  function step(by: 1 | -1) {
    if (!find || !matches.length) return;
    const at = (Math.min(find.at, matches.length - 1) + by + matches.length) % matches.length;
    setFind({ ...find, at });
    sideways.current = true;
    goTo(matches[at]!.row, false);
  }
  function closeFind() {
    // Focus first: with focus on nothing, the same Esc would answer a waiting approval card.
    scroller.current?.focus({ preventScroll: true });
    setFind(null);
  }

  useImperativeHandle(ref, () => ({
    lineInView() {
      if (!rows.length || !scroller.current) return undefined;
      const change = diff ? rows.findIndex((r) => r.kind !== "ctx") : -1;
      return pickLine({
        cursor: here === null ? undefined : newLineAt(rows, here),
        top: newLineAt(rows, edgeRow()),
        bottom: newLineAt(rows, edgeRow(true)),
        firstChange: change >= 0 ? newLineAt(rows, change) : undefined,
      });
    },
    openFind() {
      const picked = document.getSelection()?.toString() ?? "";
      if (!find) {
        if (picked && !/[\r\n]/.test(picked) && lines.current?.contains(document.getSelection()!.anchorNode)) search(picked);
        else setFind({ query: "", at: 0 });
      }
      requestAnimationFrame(() => input.current?.select());
    },
  }));

  const total = `${matches.length}${matches.length >= MAX_MATCHES ? "+" : ""}`;
  const digits = useMemo(() => String(rows.reduce((max, r) => Math.max(max, r.oldNo ?? 0, r.newNo ?? 0), 1)).length, [rows]);
  const cols = useMemo(() => rows.reduce((max, r) => (r.text.length * 8 > max ? Math.max(max, columns(r.text)) : max), 0), [rows]);
  const style = { "--code-line": `${lineH}px`, "--ln": digits, "--cols": cols, fontFamily: props.font, fontSize: props.size, lineHeight: `${lineH}px` } as CSSProperties;

  return (
    <div className="code-viewer">
      {find ? (
        <div
          className="code-find"
          role="search"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              closeFind();
            } else if (e.key === "Enter" && e.target === input.current) {
              e.preventDefault();
              step(e.shiftKey ? -1 : 1);
            }
          }}
        >
          <input ref={input} autoFocus value={query} placeholder={t("code.find")} aria-label={t("code.find")} spellCheck={false} onChange={(e) => search(e.target.value)} />
          <span className="code-find-count" role="status">
            {!query ? "" : matches.length ? t("code.find.count", { n: Math.min(find.at, matches.length - 1) + 1, total }) : t("code.find.none")}
          </span>
          <button type="button" className="icon-btn" title={withKeys(t("code.find.prev"), "findPrev")} aria-label={t("code.find.prev")} disabled={!matches.length} onClick={() => step(-1)}>
            <ChevronUp size={14} aria-hidden />
          </button>
          <button type="button" className="icon-btn" title={withKeys(t("code.find.next"), "findNext")} aria-label={t("code.find.next")} disabled={!matches.length} onClick={() => step(1)}>
            <ChevronDown size={14} aria-hidden />
          </button>
          <button type="button" className="icon-btn" title={withKeys(t("code.find.close"), "close")} aria-label={t("code.find.close")} onClick={closeFind}>
            <X size={14} aria-hidden />
          </button>
        </div>
      ) : null}
      <div
        ref={scroller}
        className={`code-scroll${diff ? "" : " is-file"}`}
        style={style}
        role="region"
        aria-label={props.label}
        tabIndex={0}
        onScroll={draw}
        onKeyDown={(e) => {
          if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === "KeyA") {
            e.preventDefault(); // else the whole window is selected
            document.getSelection()?.selectAllChildren(lines.current!);
          }
        }}
        onCopy={(e) => {
          const points = lines.current && selectedPoints(lines.current);
          if (!points) return;
          e.preventDefault();
          e.clipboardData.setData("text/plain", textBetween(rows, parts, ...points));
        }}
      >
        <div
          ref={lines}
          className="code-lines"
          onClick={(e) => {
            if ((e.target as Element).closest("button")) return;
            const line = Math.floor((e.clientY - lines.current!.getBoundingClientRect().top - PAD) / lineH);
            if (line >= 0 && line < lineCount) setHere(rowOfLine(parts, line));
          }}
        >
          {here !== null && here < rows.length ? <div className="code-here" style={{ top: PAD + lineOfRow(parts, here) * lineH }} /> : null}
          {parts.map((p, i) =>
            p.gap ? (
              <button
                key={`gap${p.from}`}
                type="button"
                className="code-gap"
                title={t("code.showGap")}
                onClick={() => {
                  openGap(p.from);
                  scroller.current?.focus({ preventScroll: true }); // the button is about to go
                }}
              >
                ⋯ {t("code.unchanged", { n: p.to - p.from + 1 })}
              </button>
            ) : (
              blocks[i]!.map((b) => <RowBlock key={b.from} {...b} rows={rows} drawn={drawn.has(b.from)} tokens={tokens} marks={marks} />)
            ),
          )}
        </div>
      </div>
    </div>
  );
}));
