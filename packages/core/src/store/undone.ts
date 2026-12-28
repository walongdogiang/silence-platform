import type { ChatRecord } from "./chatLog.js";

/**
 * What code rewinds took back and no undo put in place again: per `turn_files` record, its paths. By record and not by turn,
 * because after a rewind of the conversation the turn numbers are used again. A rewind to turn k writes a file as it was at
 * the start of k, so it takes back what turns from k on did, and brings back what an earlier rewind took from turns before k
 * (one made after k had started: before that, k began without it). A file marked `undone` lost the record of its rewind when
 * the conversation was cut: that cut counts as its place.
 */
export function undoneFiles(records: ChatRecord[]): Map<ChatRecord, Set<string>> {
  /** With the place of the rewind that took it back. */
  const out = new Map<ChatRecord, Map<string, number>>();
  const bySnap = new Map<string, Array<{ rec: ChatRecord; path: string; was: number | undefined }>>();
  const set = (rec: ChatRecord, path: string, by: number | undefined) => {
    if (!out.has(rec)) out.set(rec, new Map());
    if (by === undefined) out.get(rec)!.delete(path);
    else out.get(rec)!.set(path, by);
  };
  records.forEach((r, i) => {
    if (r.type !== "turn_files" || !r.files.some((f) => f.undone)) return;
    const cut = records.findIndex((x, n) => n > i && x.type === "rewind" && x.conversation);
    for (const f of r.files) if (f.undone) set(r, f.path, cut < 0 ? i : cut);
  });
  records.forEach((r, i) => {
    if (r.type === "rewind" && r.code && r.files) {
      const files = new Set(r.files);
      const start = records.findIndex((x) => x.type === "user" && x.turn === r.to_turn);
      const before: Array<{ rec: ChatRecord; path: string; was: number | undefined }> = [];
      for (const rec of records.slice(0, i)) {
        if (rec.type !== "turn_files") continue;
        for (const f of rec.files) {
          if (!files.has(f.path)) continue;
          const was = out.get(rec)?.get(f.path);
          const by = rec.turn >= r.to_turn ? (was ?? i) : was !== undefined && start >= 0 && was > start ? undefined : was;
          if (by === was) continue;
          before.push({ rec, path: f.path, was });
          set(rec, f.path, by);
        }
      }
      if (r.snap) bySnap.set(r.snap, before);
    } else if (r.type === "rewind_undo") {
      for (const b of bySnap.get(r.snap) ?? []) set(b.rec, b.path, b.was);
      bySnap.delete(r.snap);
    }
  });
  return new Map([...out].map(([rec, files]) => [rec, new Set(files.keys())]));
}

/**
 * `records` with the files `undone` says marked in their `turn_files`, and no others: for a log that loses the rewind records it came from.
 * Marked, not taken out: the phone asks for a file by its place (`session.turn_diff`).
 */
export function markUndone(records: ChatRecord[], undone: ReturnType<typeof undoneFiles>): ChatRecord[] {
  return records.map((r) => {
    if (r.type !== "turn_files") return r;
    const gone = undone.get(r);
    return { ...r, files: r.files.map(({ undone: _, ...f }) => (gone?.has(f.path) ? { ...f, undone: true as const } : f)) };
  });
}
