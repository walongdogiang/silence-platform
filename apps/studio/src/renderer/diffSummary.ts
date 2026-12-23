export type DiffRow = { kind: "ctx" | "add" | "del"; text: string; oldNo?: number; newNo?: number };
export type DiffHunk = { rows: DiffRow[]; skippedBefore: number };
/** Rows `from`..`to` (inclusive) of a diff: shown, or a gap of unchanged rows that is folded away. */
export type DiffPart = { from: number; to: number; gap: boolean };

/** Past this many changed lines the diff is "all removed, all added": the search costs its square. */
const MAX_EDITS = 3000;

/** Lines as every code view shows them: no `\r`, no empty line for the newline at the end. */
export function splitLines(s: string): string[] {
  if (s === "") return [];
  const xs = s.replace(/\r\n/g, "\n").split("\n");
  if (xs[xs.length - 1] === "") xs.pop();
  return xs;
}

/** Shortest edit script of two line lists (Myers): which lines of `x` go and which of `y` come. Null = all of them (one side is empty, or too many changes). */
function shortestEdit(x: string[], y: string[]): { gone: boolean[]; come: boolean[] } | null {
  const n = x.length;
  const m = y.length;
  if (!n || !m) return null;
  const limit = Math.min(n + m, MAX_EDITS);
  const mid = limit + 1;
  const reach = new Int32Array(2 * limit + 3);
  /** `reach` before each round, only the diagonals it can read: −d−1 … d+1. */
  const trace: Int32Array[] = [];
  const down = (v: Int32Array, at: number, k: number, d: number) => k === -d || (k !== d && v[at + k - 1]! < v[at + k + 1]!);
  for (let d = 0; d <= limit; d++) {
    trace.push(reach.slice(mid - d - 1, mid + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let i = down(reach, mid, k, d) ? reach[mid + k + 1]! : reach[mid + k - 1]! + 1;
      while (i < n && i - k < m && x[i] === y[i - k]) i++;
      reach[mid + k] = i;
      if (i < n || i - k < m) continue;
      const gone = new Array<boolean>(n).fill(false);
      const come = new Array<boolean>(m).fill(false);
      let at = k;
      for (let e = d; e > 0; e--) {
        const v = trace[e]!;
        if (down(v, e + 1, at, e)) come[v[e + 1 + ++at]! - at] = true;
        else gone[v[e + 1 + --at]!] = true;
      }
      return { gone, come };
    }
  }
  return null;
}

/** Every line of both versions, in order; in a changed block the removed lines come first. */
export function diffRows(before: string, after: string): DiffRow[] {
  const a = splitLines(before);
  const b = splitLines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const edit = shortestEdit(a.slice(start, endA), b.slice(start, endB));
  const gone = (i: number) => i >= start && i < endA && (!edit || edit.gone[i - start]!);
  const come = (j: number) => j >= start && j < endB && (!edit || edit.come[j - start]!);
  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (gone(i)) rows.push({ kind: "del", text: a[i]!, oldNo: ++i });
    else if (come(j)) rows.push({ kind: "add", text: b[j]!, newNo: ++j });
    else rows.push({ kind: "ctx", text: a[i]!, oldNo: ++i, newNo: ++j });
  }
  return rows;
}

/** `+N −M` of a diff. */
export function countRows(rows: DiffRow[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const r of rows) {
    if (r.kind === "add") added++;
    else if (r.kind === "del") removed++;
  }
  return { added, removed };
}

/**
 * The changed rows with `context` unchanged ones around them; the rest are gaps. A gap of one line is
 * shown instead (folding it saves nothing). No change → no parts.
 */
export function foldRows(rows: DiffRow[], context = 3): DiffPart[] {
  const parts: DiffPart[] = [];
  let shownTo = -1;
  const show = (from: number, to: number) => {
    const last = parts[parts.length - 1];
    if (from - shownTo > 2) parts.push({ from: shownTo + 1, to: from - 1, gap: true }, { from, to, gap: false });
    else if (last) last.to = to;
    else parts.push({ from: 0, to, gap: false });
    shownTo = to;
  };
  rows.forEach((r, i) => {
    if (r.kind !== "ctx") show(Math.max(shownTo + 1, i - context), Math.max(shownTo, Math.min(rows.length - 1, i + context)));
  });
  if (parts.length === 0) return [];
  if (rows.length - 1 - shownTo === 1) parts[parts.length - 1]!.to++;
  else if (shownTo < rows.length - 1) parts.push({ from: shownTo + 1, to: rows.length - 1, gap: true });
  return parts;
}

/** The shown parts of a diff, each with the number of rows folded away before it. The rows are the same objects. */
export function hunksOf(rows: DiffRow[], context = 3): DiffHunk[] {
  let skipped = 0;
  return foldRows(rows, context).flatMap((p) => {
    if (p.gap) {
      skipped = p.to - p.from + 1;
      return [];
    }
    const hunk = { rows: rows.slice(p.from, p.to + 1), skippedBefore: skipped };
    skipped = 0;
    return [hunk];
  });
}
