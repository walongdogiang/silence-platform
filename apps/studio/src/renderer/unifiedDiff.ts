import type { DiffHunk, DiffRow } from "./diffSummary";

export type ParsedDiff = { path?: string; text: string; hunks: DiffHunk[]; added: number; removed: number };

/** Khối code có phải unified diff không (theo tên fence hoặc nội dung). */
export function looksLikeDiff(lang: string | undefined, text: string): boolean {
  const l = (lang ?? "").toLowerCase();
  if (l === "diff" || l === "patch") return true;
  if (/^@@ -\d+/m.test(text)) return true;
  return /^--- \S/m.test(text) && /^\+\+\+ \S/m.test(text);
}

function cleanPath(raw: string): string | undefined {
  const p = raw.trim().split("\t")[0].trim();
  if (!p || p === "/dev/null") return undefined;
  return p.replace(/^[ab]\//, "");
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
/** Dòng git viết giữa `diff --git` và `---`/`@@`. */
const GIT_META = /^(index |old mode |new mode |new file mode |deleted file mode |(dis)?similarity index |(rename|copy) (from|to) )/;

/**
 * Parse unified diff do model viết trong câu trả lời, mỗi file một phần tử (`text` là phần diff gốc của file đó).
 * Bỏ `diff --git`, `index`, `---`, `+++`; `@@ -a,b +c,d @@` dùng để đánh số dòng. Không có dòng +/− nào thì trả `[]`.
 *
 * `--- x` / `+++ x` trong khối có thể là dòng nội dung (xoá `-- x`, thêm `++ x`): xem `startsNextFile`.
 */
export function parseUnifiedDiffs(text: string): ParsedDiff[] {
  const lines = text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  const starts = [0];
  const files = [parseFile(lines, 0)];
  for (let next = files[0].end; next < lines.length; next = files.at(-1)!.end) {
    starts.push(next);
    files.push(parseFile(lines, next));
  }
  if (!files.some((f) => f.added + f.removed > 0)) return [];
  return files
    .map(({ end, ...f }, i) => ({ ...f, text: `${lines.slice(starts[i], end).join("\n")}\n` }))
    .filter((f) => f.path || f.text.trim());
}

/** Đọc một file từ dòng `from`; `end` là dòng đầu của file kế (hoặc hết). */
function parseFile(lines: string[], from: number): Omit<ParsedDiff, "text"> & { end: number } {
  let gitPath: string | undefined;
  let oldPath: string | undefined;
  let newPath: string | undefined;
  let named = false; // đã có `---` hoặc `+++`
  let inGitHeader = false;
  const hunks: DiffHunk[] = [];
  let cur: DiffHunk | null = null;
  let oldNo: number | undefined;
  let newNo: number | undefined;
  // Số dòng còn lại của khối theo `@@`; undefined khi diff không có `@@`.
  let left: { old: number; new: number } | undefined;
  let lastOldEnd: number | undefined;
  let added = 0;
  let removed = 0;

  let i = from;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("diff --git")) {
      if (i > from) break;
      gitPath = / b\/(.+)$/.exec(line)?.[1];
      inGitHeader = true;
      continue;
    }
    if (line.startsWith("index ") || (inGitHeader && GIT_META.test(line))) continue;
    if (!cur) {
      if (line.startsWith("--- ") && !named) {
        const next = lines[i + 1];
        // Một mình `--- x` không kèm `+++` hay `@@` là dòng xoá `-- x`.
        if (inGitHeader || next === undefined || next.startsWith("+++ ") || HUNK.test(next)) {
          oldPath = cleanPath(line.slice(4));
          named = true;
          if (next?.startsWith("+++ ")) {
            newPath = cleanPath(next.slice(4));
            i++;
          }
          continue;
        }
      } else if (line.startsWith("+++ ") && !named) {
        newPath = cleanPath(line.slice(4));
        named = true;
        continue;
      }
    } else if (startsNextFile(lines, i, cur, left)) {
      break;
    }
    inGitHeader = false;
    const h = HUNK.exec(line);
    if (h) {
      const start = Number(h[1]);
      oldNo = start;
      newNo = Number(h[3]);
      left = { old: Number(h[2] ?? 1), new: Number(h[4] ?? 1) };
      const skipped = lastOldEnd === undefined ? Math.max(0, start - 1) : Math.max(0, start - lastOldEnd);
      cur = { rows: [], skippedBefore: skipped };
      hunks.push(cur);
      continue;
    }
    if (line.startsWith("\\")) continue;
    if (!cur) {
      cur = { rows: [], skippedBefore: 0 };
      hunks.push(cur);
    }
    const sign = line[0];
    const body = line.slice(1);
    let row: DiffRow;
    if (sign === "-") {
      row = { kind: "del", text: body, oldNo };
      removed++;
    } else if (sign === "+") {
      row = { kind: "add", text: body, newNo };
      added++;
    } else {
      row = { kind: "ctx", text: sign === " " ? body : line, oldNo, newNo };
    }
    if (row.kind !== "add") {
      if (oldNo !== undefined) oldNo++;
      if (left) left.old--;
    }
    if (row.kind !== "del") {
      if (newNo !== undefined) newNo++;
      if (left) left.new--;
    }
    if (row.oldNo === undefined) delete row.oldNo;
    if (row.newNo === undefined) delete row.newNo;
    cur.rows.push(row);
    if (oldNo !== undefined) lastOldEnd = oldNo;
  }

  return { path: newPath ?? oldPath ?? gitPath, hunks: hunks.filter((x) => x.rows.length > 0), added, removed, end: i };
}

/**
 * Trong một khối, dòng `i` có mở đầu file kế (`--- a/y` rồi `+++ b/y`) không. Tin số dòng ghi ở `@@` trước; AI hay ghi
 * sai số đó, nên còn thiếu dòng mà cặp này cùng một đường dẫn và có `@@` ngay sau thì vẫn là đầu file.
 */
function startsNextFile(lines: string[], i: number, cur: DiffHunk, left?: { old: number; new: number }): boolean {
  if (!cur.rows.length || !lines[i].startsWith("--- ") || !lines[i + 1]?.startsWith("+++ ")) return false;
  const a = cleanPath(lines[i].slice(4));
  const b = cleanPath(lines[i + 1].slice(4));
  const sameFile = a === undefined || b === undefined || a === b;
  const beforeHunk = HUNK.test(lines[i + 2] ?? "");
  if (!left) return sameFile;
  if (left.old <= 0 && left.new <= 0) return sameFile || beforeHunk;
  return sameFile && beforeHunk && !(left.old === 1 && left.new === 1);
}

const WORD = /[\p{L}\p{N}_]/u;

/** Nới vùng [s, e) ra tới ranh giới từ để tô cả `10`/`120` thay vì chỉ `2`. */
function toWord(t: string, s: number, e: number): [number, number] {
  while (s > 0 && WORD.test(t[s - 1])) s--;
  while (e < t.length && WORD.test(t[e])) e++;
  return [s, e];
}

/**
 * Vùng chữ thực sự đổi trong cặp dòng xoá/thêm liền nhau (theo chỉ số hàng trong `rows`).
 * Chỉ ghép khi khối xoá và khối thêm liền nhau có cùng số dòng; vùng đổi > 80% dòng thì bỏ.
 */
export function inlineChanges(rows: DiffRow[]): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>();
  let i = 0;
  while (i < rows.length) {
    if (rows[i].kind !== "del") {
      i++;
      continue;
    }
    const delStart = i;
    while (i < rows.length && rows[i].kind === "del") i++;
    const addStart = i;
    while (i < rows.length && rows[i].kind === "add") i++;
    const n = addStart - delStart;
    if (n === 0 || i - addStart !== n) continue;
    for (let k = 0; k < n; k++) {
      const a = rows[delStart + k].text;
      const b = rows[addStart + k].text;
      let p = 0;
      while (p < a.length && p < b.length && a[p] === b[p]) p++;
      let s = 0;
      while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
      const ra = toWord(a, p, a.length - s);
      const rb = toWord(b, p, b.length - s);
      const tooBig = (r: [number, number], len: number) => len > 0 && (r[1] - r[0]) / len > 0.8;
      if (tooBig(ra, a.length) || tooBig(rb, b.length)) continue;
      if (ra[1] > ra[0]) out.set(delStart + k, ra);
      if (rb[1] > rb[0]) out.set(addStart + k, rb);
    }
  }
  return out;
}
