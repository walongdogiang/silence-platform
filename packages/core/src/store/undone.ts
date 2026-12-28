import type { ChatRecord } from "./chatLog.js";

/**
 * What code rewinds took back and no undo put in place again: per `turn_files` record, its paths. By record and not by turn,
 * because after a rewind of the conversation the turn numbers are used again.
 */
export function undoneFiles(records: ChatRecord[]): Map<ChatRecord, Set<string>> {
  const out = new Map<ChatRecord, Set<string>>();
  const bySnap = new Map<string, Array<[ChatRecord, string]>>();
  records.forEach((r, i) => {
    if (r.type === "rewind" && r.code && r.files) {
      const files = new Set(r.files);
      const took: Array<[ChatRecord, string]> = [];
      for (const t of records.slice(0, i)) {
        if (t.type !== "turn_files" || t.turn < r.to_turn) continue;
        const gone = out.get(t) ?? new Set<string>();
        for (const f of t.files) if (files.has(f.path) && !gone.has(f.path)) took.push([t, f.path]);
        out.set(t, gone);
      }
      for (const [t, p] of took) out.get(t)!.add(p);
      if (r.snap) bySnap.set(r.snap, took);
    } else if (r.type === "rewind_undo") {
      for (const [t, p] of bySnap.get(r.snap) ?? []) out.get(t)!.delete(p);
      bySnap.delete(r.snap);
    }
  });
  return out;
}

/** `records` with the files `undone` says taken out of their `turn_files`: for a log that loses the rewind records it came from. */
export function withoutUndone(records: ChatRecord[], undone: ReturnType<typeof undoneFiles>): ChatRecord[] {
  return records.map((r) => {
    const gone = undone.get(r);
    return r.type === "turn_files" && gone?.size ? { ...r, files: r.files.filter((f) => !gone.has(f.path)) } : r;
  });
}
