import type { ChatRecord } from "./chatLog.js";

/** `turn` and `path` of a change that a code rewind took back. */
export const undoneKey = (turn: number, path: string): string => `${turn}\0${path}`;

const keys = (list: Array<[turn: number, path: string]>) => new Set(list.map(([turn, path]) => undoneKey(turn, path)));

/**
 * The changes code rewinds took back and no undo put in place again, as `undoneKey`s. A rewind to turn k writes a file as it
 * was at the start of k: what turns from k on did to it is gone, and what was gone at the start of k is again, nothing else.
 * So the log is played from the start, keeping what was gone when each turn began.
 */
export function undoneIn(records: ChatRecord[]): ReadonlySet<string> {
  let gone: ReadonlySet<string> = new Set();
  const atStart = new Map<number, ReadonlySet<string>>();
  const beforeRewind = new Map<string, { files: string[]; gone: ReadonlySet<string> }>();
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
      const put = [...((r.code && r.files) || []), ...(r.same ?? [])];
      // Of a file that was the same already, its undo changes nothing on the disk. With all turns still there each of them has its
      // own work back; with turns cut away, what the rewind found stays right.
      if (r.snap) beforeRewind.set(r.snap, { files: r.undone ? (r.files ?? []) : put, gone: r.undone ? keys(r.undone.before) : gone });
      if (r.undone) gone = keys(r.undone.after);
      else if (put.length) {
        const to = r.code_turn ?? r.to_turn;
        const then = atStart.get(to) ?? gone;
        const next = new Set(gone);
        for (const path of put)
          for (const turn of turnsOf.get(path) ?? []) {
            const key = undoneKey(turn, path);
            if (turn >= to || then.has(key)) next.add(key);
            else next.delete(key);
          }
        gone = next;
      }
    } else if (r.type === "rewind_undo") {
      const was = beforeRewind.get(r.snap);
      if (!was) continue;
      const next = new Set(gone);
      for (const path of was.files)
        for (const turn of turnsOf.get(path) ?? []) {
          const key = undoneKey(turn, path);
          if (was.gone.has(key)) next.add(key);
          else next.delete(key);
        }
      gone = next;
    }
  }
  return gone;
}
