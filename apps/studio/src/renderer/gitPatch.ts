import type { DiffHunk, DiffRow } from "./diffSummary";

/**
 * One file's `git diff-tree -p` (T-280.9). Unlike `parseUnifiedDiffs`, which guesses at diffs an AI typed into a chat,
 * this follows git's format exactly: a hunk holds as many lines as its `@@` line says, so a line of the file that looks
 * like a header (`--- x`, `+++ x`, `diff --git`) is still shown as what it is. Anything unexpected gives `null`: the
 * caller then says that the changes cannot be shown, never a part of them as if it were all.
 */
export type GitPatch = {
  hunks: DiffHunk[];
  added: number;
  removed: number;
  /** Git shows no text for it. */
  binary: boolean;
};

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function parseGitPatch(text: string): GitPatch | null {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const out: GitPatch = { hunks: [], added: 0, removed: 0, binary: false };
  let i = 0;
  while (i < lines.length) {
    if (!lines[i]!.startsWith("diff --git ")) return null;
    // Header lines up to the first hunk or the next part (a file that became a link has two).
    for (i++; i < lines.length && !lines[i]!.startsWith("@@ ") && !lines[i]!.startsWith("diff --git "); i++) {
      if (lines[i]!.startsWith("Binary files ")) out.binary = true;
      else if (!/^(index |old mode |new mode |new file mode |deleted file mode |--- |\+\+\+ )/.test(lines[i]!)) return null;
    }
    let oldEnd = 1;
    while (i < lines.length && lines[i]!.startsWith("@@ ")) {
      const h = HUNK.exec(lines[i]!);
      if (!h) return null;
      i++;
      let [oldLeft, newLeft] = [Number(h[2] ?? 1), Number(h[4] ?? 1)];
      // With no line of its own on a side, git names the line before.
      let [oldNo, newNo] = [Number(h[1]) + (oldLeft ? 0 : 1), Number(h[3]) + (newLeft ? 0 : 1)];
      const rows: DiffRow[] = [];
      const skippedBefore = Math.max(0, oldNo - oldEnd);
      while (oldLeft > 0 || newLeft > 0) {
        const line = lines[i++];
        if (line === undefined) return null;
        const body = line.slice(1);
        if (line[0] === "-" && oldLeft > 0) {
          rows.push({ kind: "del", text: body, oldNo: oldNo++ });
          oldLeft--;
          out.removed++;
        } else if (line[0] === "+" && newLeft > 0) {
          rows.push({ kind: "add", text: body, newNo: newNo++ });
          newLeft--;
          out.added++;
        } else if ((line[0] === " " || line === "") && oldLeft > 0 && newLeft > 0) {
          rows.push({ kind: "ctx", text: body, oldNo: oldNo++, newNo: newNo++ });
          oldLeft--;
          newLeft--;
        } else if (line[0] !== "\\") return null;
      }
      // "\ No newline at end of file"
      if (lines[i]?.startsWith("\\")) i++;
      out.hunks.push({ rows, skippedBefore });
      oldEnd = oldNo;
    }
  }
  return out;
}

/** The first `max` rows; `rest` = how many are left out. */
export function firstRows(hunks: DiffHunk[], max: number): { hunks: DiffHunk[]; rest: number } {
  const total = hunks.reduce((n, h) => n + h.rows.length, 0);
  if (total <= max) return { hunks, rest: 0 };
  const out: DiffHunk[] = [];
  let left = max;
  for (const h of hunks) {
    if (left <= 0) break;
    out.push({ ...h, rows: h.rows.slice(0, left) });
    left -= h.rows.length;
  }
  return { hunks: out, rest: total - max };
}
