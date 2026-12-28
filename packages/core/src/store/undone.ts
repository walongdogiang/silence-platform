import type { ChatRecord } from "./chatLog.js";

/** `turn` and `path` of a change that a code rewind took back. */
export const undoneKey = (turn: number, path: string): string => `${turn}\0${path}`;

/**
 * The changes code rewinds took back and no undo put in place again, as `undoneKey`s. A rewind to turn k writes a file as it
 * was at the start of k: what turns from k on did to it is gone, and what was gone at the start of k is again, nothing else.
 * So the log is played from the start, keeping what was gone when each turn began.
 */
export function undoneIn(records: ChatRecord[]): ReadonlySet<string> {
  let gone: ReadonlySet<string> = new Set();
  const atStart = new Map<number, ReadonlySet<string>>();
  const beforeRewind = new Map<string, ReadonlySet<string>>();
  const turnsOf = new Map<string, Set<number>>();
  for (const r of records) {
    if (r.type === "user") atStart.set(r.turn, gone);
    else if (r.type === "turn_files") {
      for (const f of r.files) {
        if (!turnsOf.has(f.path)) turnsOf.set(f.path, new Set());
        turnsOf.get(f.path)!.add(r.turn);
      }
      const marked = r.files.filter((f) => f.undone).map((f) => undoneKey(r.turn, f.path));
      if (marked.length) gone = new Set([...gone, ...marked]);
    } else if (r.type === "rewind") {
      if (r.snap) beforeRewind.set(r.snap, gone);
      if (r.undone) gone = new Set(r.undone.map(([turn, path]) => undoneKey(turn, path)));
      else if (r.code && r.files) {
        const then = atStart.get(r.to_turn) ?? gone;
        const next = new Set(gone);
        for (const path of r.files)
          for (const turn of turnsOf.get(path) ?? []) {
            const key = undoneKey(turn, path);
            if (turn >= r.to_turn || then.has(key)) next.add(key);
            else next.delete(key);
          }
        gone = next;
      }
    } else if (r.type === "rewind_undo") gone = beforeRewind.get(r.snap) ?? gone;
  }
  return gone;
}
