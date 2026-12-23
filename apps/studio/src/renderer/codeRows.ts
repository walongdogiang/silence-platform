// Pure helpers of the code tables (T-281): which text a row's colours come from, blocks, find, line numbers.
import type { DiffPart, DiffRow } from "./diffSummary";
import type { Tok } from "./syntax";

/**
 * The new and the old version a run of rows shows, and where each row sits in them. Each version is
 * coloured as a text of its own: a removed string or comment over several lines must not colour the
 * lines after it. The old text is empty when no row was removed.
 */
export function sidesOf(rows: DiffRow[]): { texts: [now: string, old: string]; at: [side: 0 | 1, line: number][] } {
  const now: string[] = [];
  const old: string[] = [];
  let used = 0;
  const at = rows.map((r): [0 | 1, number] => {
    if (r.kind !== "add") old.push(r.text);
    if (r.kind === "del") return [1, (used = old.length) - 1];
    now.push(r.text);
    return [0, now.length - 1];
  });
  return { texts: [now.join("\n"), old.slice(0, used).join("\n")], at };
}

/** A shown part (or gap) with the display line it starts on. A gap takes one line. */
export type Placed = DiffPart & { line: number };

export function place(parts: DiffPart[]): { parts: Placed[]; lines: number } {
  let line = 0;
  const out = parts.map((p) => {
    const placed = { ...p, line };
    line += p.gap ? 1 : p.to - p.from + 1;
    return placed;
  });
  return { parts: out, lines: line };
}

/** Display line of a row (a row in a gap: the gap's line). */
export function lineOfRow(parts: Placed[], row: number): number {
  const p = parts.find((x) => row <= x.to);
  return p ? p.line + (p.gap ? 0 : Math.max(0, row - p.from)) : 0;
}

/** Row on a display line, clamped to the ends; `null` on a gap. */
export function rowOfLine(parts: Placed[], line: number): number | null {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]!;
    if (line < p.line && i > 0) continue;
    return p.gap ? null : Math.min(p.to, p.from + Math.max(0, line - p.line));
  }
  return null;
}

/** Rows per block: far blocks are drawn as one plain text, near ones as rows. */
export const BLOCK = 25;

export type Block = { from: number; to: number; line: number };

export function blocksOf(p: Placed): Block[] {
  const out: Block[] = [];
  for (let from = p.from; from <= p.to; from += BLOCK) out.push({ from, to: Math.min(p.to, from + BLOCK - 1), line: p.line + from - p.from });
  return out;
}

/** Line number in the new file for a row: its own, else the next one below, else the one above (VS Code opens the new file). */
export function newLineAt(rows: DiffRow[], row: number): number {
  for (let i = Math.max(0, row); i < rows.length; i++) if (rows[i]!.newNo) return rows[i]!.newNo!;
  for (let i = Math.min(row, rows.length) - 1; i >= 0; i--) if (rows[i]!.newNo) return rows[i]!.newNo!;
  return 1;
}

/** Row of a line of the new file; past the end → the last row. */
export function rowOfNewLine(rows: DiffRow[], line: number): number {
  const i = rows.findIndex((r) => (r.newNo ?? 0) >= line);
  return i >= 0 ? i : rows.length - 1;
}

export type Match = { row: number; start: number; end: number };
export const MAX_MATCHES = 10_000;

/** Every place `query` stands in the rows, ignoring case; stops at `MAX_MATCHES`. */
export function findInRows(rows: DiffRow[], query: string): Match[] {
  if (!query) return [];
  const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  const out: Match[] = [];
  for (let row = 0; row < rows.length; row++) {
    for (const m of rows[row]!.text.matchAll(re)) {
      if (out.push({ row, start: m.index, end: m.index + m[0].length }) >= MAX_MATCHES) return out;
    }
  }
  return out;
}

export type Point = { row: number; col: number };

/** Text between two points of the shown rows: what a copy puts on the clipboard (never line numbers or gaps). */
export function textBetween(rows: DiffRow[], parts: DiffPart[], a: Point, b: Point): string {
  const out: string[] = [];
  for (const p of parts) {
    if (p.gap) continue;
    for (let i = Math.max(p.from, a.row); i <= Math.min(p.to, b.row); i++) {
      out.push(rows[i]!.text.slice(i === a.row ? a.col : 0, i === b.row ? b.col : undefined));
    }
  }
  return out.join("\n");
}

/** Tokens of each row, from the tokens of the two versions. */
export function rowTokens(at: [0 | 1, number][], sets: (Tok[][] | null | undefined)[]): (Tok[] | undefined)[] {
  return at.map(([side, line]) => sets[side]?.[line]);
}
