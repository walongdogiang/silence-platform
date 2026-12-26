// What a write or an edit changes, as the phone shows it on the card (T-327.7): a diff in git's format with what looks like a
// secret masked. The core reads the file itself and works the change out. When it cannot say for sure what the file will hold,
// there is no change here, and then only the computer may allow the call (`approval.ts`).
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ToolCall } from "../backends/types.js";
import { phoneText, staysHere } from "../jobs/phone.js";
import { applyEdit } from "./applyEdit.js";

export interface PhoneChange {
  kind: "added" | "modified" | "deleted";
  added: number;
  removed: number;
  /** One file as `git diff-tree -p` writes it, masked. Not there: too long for the phone, or the file's name says that it holds secrets. */
  patch?: string;
  /** Why it may not be allowed from the phone: something is masked, it is too long, or it holds characters nobody sees. */
  unfit?: "secret" | "long" | "hidden";
}

const MAX_BYTES = 512 * 1024;
/** What one can still read through on a phone, the lines around the change counted. */
export const MAX_ROWS = 120;
export const MAX_CHARS = 8000;
const CONTEXT = 3;

const lf = (s: string) => s.replace(/\r\n/g, "\n");

/** The file now: "" and `missing` when there is none, null when it cannot be read as text. */
async function readNow(file: string): Promise<{ text: string; missing?: true } | null> {
  try {
    const raw = await readFile(file);
    if (raw.length > MAX_BYTES) return null;
    return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw) };
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? { text: "", missing: true } : null;
  }
}

/** The hunks of a Codex `update` put into `before`. Every line has to stand where the hunk says, with its line end, else null. */
function patched(before: string, diff: string): string | null {
  const old = before.split("\n");
  const out: string[] = [];
  let at = 0;
  const lines = diff.split("\n");
  if (lines.at(-1) === "") lines.pop();
  for (let i = 0; i < lines.length; ) {
    const h = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(lines[i++]!);
    if (!h) return null;
    let [oldLeft, newLeft] = [Number(h[2] ?? 1), Number(h[3] ?? 1)];
    const start = Number(h[1]) - (oldLeft ? 1 : 0);
    if (start < at) return null;
    out.push(...old.slice(at, start));
    at = start;
    while (oldLeft > 0 || newLeft > 0) {
      const line = lines[i++];
      const [sign, text] = [line?.[0], line?.slice(1)];
      if (sign === "+" && newLeft-- > 0) out.push(text!);
      else if (sign === "-" && oldLeft-- > 0 && old[at] === text) at++;
      else if (sign === " " && oldLeft-- > 0 && newLeft-- > 0 && old[at] === text) out.push(old[at++]!);
      else return null;
    }
    // The end of the file is not told apart from here on: the phone shows lines.
    if (lines[i]?.startsWith("\\")) return null;
  }
  return [...out, ...old.slice(at)].join("\n");
}

/** Is `v` the one text of the call that can be what is written? agy's call may come without it, or under two names. */
const isContent = (call: ToolCall, v: unknown): boolean => {
  const named = Object.keys(call.raw.input).filter((k) => /content/i.test(k));
  return named.length === 1 && typeof v === "string" && call.raw.input[named[0]!] === v;
};
const isSwitch = (v: unknown) => v === undefined || typeof v === "boolean";

/** What the file will hold; null: not known. */
function afterOf(call: ToolCall, before: string, missing: boolean): string | null {
  const a = call.args;
  // It goes to another place, or the same approval writes files this card does not name. A Codex patch has a card for each of its files.
  if (a.moveTo !== undefined || (call.alsoWrites?.length && call.raw.tool !== "fileChange")) return null;
  if (typeof a.diff === "string") {
    // Codex: the text itself for a new or a deleted file, hunks for the rest.
    if (a.delete === true) return missing ? null : "";
    // Nothing but lines with a `+`: that may be a diff after all.
    if (call.kind === "write") return missing && !linesOf(a.diff).every((l) => l.startsWith("+")) ? a.diff : null;
    return missing ? null : patched(before, a.diff);
  }
  if (a.delete === true) return missing ? null : "";
  if (call.kind === "write" && !isContent(call, a.content)) return null;
  if (!isSwitch(a.replaceAll) || (Array.isArray(a.edits) && !a.edits.every((e: { replace_all?: unknown } | null) => isSwitch(e?.replace_all)))) return null;
  // Claude may take the line break after a text that it only removes: then the lines below move up, and the card would not say so.
  const cuts = Array.isArray(a.edits) ? (a.edits as Array<Record<string, unknown>>).map((e) => [e?.old_string, e?.new_string]) : [[a.old, a.new]];
  if (call.kind === "edit" && cuts.some(([old, now]) => now === "" && typeof old === "string" && !old.endsWith("\n") && lf(before).includes(`${lf(old)}\n`))) return null;
  return applyEdit(call, before);
}

type Row = { sign: " " | "-" | "+"; old?: number; now?: number };

const linesOf = (s: string) => (s === "" ? [] : (s.endsWith("\n") ? s.slice(0, -1) : s).split("\n"));

/** Which lines go and which come (Myers), null when more than `max` do. Every line of both sides is in it once and in order. */
export function lineDiff(a: string[], b: string[], max: number): Row[] | null {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let [endA, endB] = [a.length, b.length];
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) (endA--, endB--);
  const [n, m] = [endA - start, endB - start];
  if (Math.abs(n - m) > max) return null;
  /** For each round, how far each diagonal got. */
  const trace: Array<Map<number, number>> = [];
  let reach = new Map<number, number>([[1, 0]]);
  let d = 0;
  const down = (v: Map<number, number>, k: number, e: number) => k === -e || (k !== e && v.get(k - 1)! < v.get(k + 1)!);
  search: for (; ; d++) {
    if (d > max) return null;
    trace.push(reach);
    const next = new Map(reach);
    for (let k = -d; k <= d; k += 2) {
      let i = down(reach, k, d) ? reach.get(k + 1)! : reach.get(k - 1)! + 1;
      while (i < n && i - k < m && a[start + i] === b[start + i - k]) i++;
      next.set(k, i);
      if (i >= n && i - k >= m) break search;
    }
    reach = next;
  }
  const middle: Row[] = [];
  let [i, j] = [n, m];
  for (let e = d; i > 0 || j > 0; e--) {
    const v = trace[e]!;
    const k = i - j;
    const comes = down(v, k, e);
    const from = e === 0 ? 0 : comes ? v.get(k + 1)! : v.get(k - 1)! + 1;
    while (i > from) middle.push({ sign: " ", old: start + --i, now: start + --j });
    if (e === 0) break;
    if (comes) middle.push({ sign: "+", now: start + --j });
    else middle.push({ sign: "-", old: start + --i });
  }
  // In a changed block what goes stands before what comes.
  const sorted: Row[] = [];
  let block: Row[] = [];
  const flush = () => (sorted.push(...block.filter((r) => r.sign === "-"), ...block.filter((r) => r.sign === "+")), (block = []));
  for (const r of middle.reverse()) {
    if (r.sign !== " ") block.push(r);
    else (flush(), sorted.push(r));
  }
  flush();
  return [
    ...Array.from({ length: start }, (_, x): Row => ({ sign: " ", old: x, now: x })),
    ...sorted,
    ...Array.from({ length: a.length - endA }, (_, x): Row => ({ sign: " ", old: endA + x, now: endB + x })),
  ];
}

/** The rows to show: what changed and `CONTEXT` lines around it, in runs without a gap. */
function hunks(rows: Row[]): Row[][] {
  const near = new Set<number>();
  rows.forEach((r, i) => {
    if (r.sign !== " ") for (let x = Math.max(0, i - CONTEXT); x <= Math.min(rows.length - 1, i + CONTEXT); x++) near.add(x);
  });
  const out: Row[][] = [];
  for (const i of [...near].sort((x, y) => x - y)) {
    if (near.has(i - 1)) out.at(-1)!.push(rows[i]!);
    else out.push([rows[i]!]);
  }
  return out;
}

/** What `call` does to its file, or null: not known for sure, or nothing one can see. `cwd`: where its path counts from. `unseen`: does a text hold characters nobody sees? */
export async function phoneChange(call: ToolCall, cwd: string, unseen: (text: string) => boolean): Promise<PhoneChange | null> {
  if ((call.kind !== "write" && call.kind !== "edit") || typeof call.args.path !== "string" || !call.args.path) return null;
  const file = path.resolve(cwd, call.args.path);
  const now = await readNow(file);
  const after = now && afterOf(call, now.text, now.missing === true);
  if (!now || after === null || after.length > MAX_BYTES) return null;
  const [before, text] = [lf(now.text), lf(after)];
  if (before === text) return null;
  const kind = now.missing ? "added" : call.args.delete === true ? "deleted" : "modified";
  const [a, b] = [linesOf(before), linesOf(text)];
  const rows = lineDiff(a, b, MAX_ROWS);
  // Too much to work out line by line: how many lines the file had and will have.
  if (!rows) return { kind, added: b.length, removed: a.length, unfit: "long" };
  const [added, removed] = [rows.filter((r) => r.sign === "+").length, rows.filter((r) => r.sign === "-").length];
  if (!added && !removed) return null; // only the end of the last line
  // A line that looks the same but gets another line end would go unseen.
  const [endsA, endsB] = [now.text, after].map((s) => linesOf(s).map((l) => l.endsWith("\r")));
  if (rows.some((r) => r.sign === " " && endsA![r.old!] !== endsB![r.now!])) return null;
  const what = { kind, added, removed } as const;
  if (staysHere(file)) return { ...what, unfit: "secret" };
  const shown = hunks(rows);
  const size = shown.flat().reduce((t, r) => t + (r.sign === "+" ? b[r.now!]! : a[r.old!]!).length + 1, 0);
  if (shown.flat().length > MAX_ROWS || size > MAX_CHARS) return { ...what, unfit: "long" };
  // Each side masked as a whole: a key may begin, and a value have its name, above the lines that are shown.
  const [hiddenA, hiddenB] = [linesOf(phoneText(before)), linesOf(phoneText(text))];
  if (hiddenA.length !== a.length || hiddenB.length !== b.length) return { ...what, unfit: "secret" };
  let [masked, hidden] = [false, false];
  const line = (r: Row) => {
    const real = r.sign === "+" ? b[r.now!]! : a[r.old!]!;
    // A line that stays is on both sides; it is masked when either says so.
    const safe = r.sign !== "-" && hiddenB[r.now!] !== real ? hiddenB[r.now!]! : r.sign !== "+" ? hiddenA[r.old!]! : real;
    if (safe !== real) masked = true;
    if (unseen(real)) hidden = true;
    return r.sign + safe;
  };
  // git names the line before when a side has none.
  const side = (rs: Row[], key: "old" | "now") => {
    const own = rs.filter((r) => r[key] !== undefined);
    return `${own.length ? own[0]![key]! + 1 : 0},${own.length}`;
  };
  const patch = ["diff --git a/file b/file", ...shown.flatMap((rs) => [`@@ -${side(rs, "old")} +${side(rs, "now")} @@`, ...rs.map(line)])].join("\n");
  return { ...what, patch: `${patch}\n`, ...(masked ? { unfit: "secret" as const } : hidden ? { unfit: "hidden" as const } : {}) };
}
