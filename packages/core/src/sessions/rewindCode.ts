// Code rewind for every CLI (T-103.11, ADR 0007 Decision 11): the core's per-turn change record.
// Each turn has a start snapshot `<turn>` and an end snapshot `<turn>-end` plus a `turn_files`
// record in `chat.jsonl`. Rewinding to before turn k puts back every file any turn ≥ k changed, as it
// was at the start of turn k (absent then = the AI made it → removed). A file whose content now differs
// from the end of the last turn that changed it was edited by someone else afterwards: a conflict,
// never written unless the user picks it.
import { blobsAt, hasSnapshot, listRewindSnapshots, restorePaths, takeSnapshot, type SnapshotName } from "../git/snapshot.js";
import type { ChatRecord, TurnFile } from "../store/chatLog.js";

export interface RewindPreview {
  /** Put back as at the start of turn k (changed by the AI's write/edit tools). */
  restore: string[];
  /** Made by the AI after turn k started: deleted. */
  remove: string[];
  /** Changed again after the AI (by hand, another chat): left alone unless picked. */
  conflict: string[];
  /** Changed only by shell commands or outside the AI's tools: put back by default, listed so the user sees them. */
  other: string[];
  /** Why the code cannot be rewound (then the lists are empty). */
  unavailable?: string;
}

const empty = (unavailable?: string): RewindPreview => ({ restore: [], remove: [], conflict: [], other: [], ...(unavailable ? { unavailable } : {}) });

/**
 * What rewinding the code to before turn `turn` would do. `records` = the chat's `chat.jsonl`. A turn whose AI
 * never started (T-269) changed nothing and has no snapshot: it is skipped, and never `turn` itself.
 */
export async function previewRewind(root: string, chat: string, turn: number, records: ChatRecord[]): Promise<RewindPreview> {
  const turns = [...new Set(records.filter((r) => r.type === "user" && !r.undelivered && r.turn >= turn).map((r) => (r as { turn: number }).turn))].sort((a, b) => a - b);
  if (!turns.length) return empty();
  const filesOf = new Map<number, TurnFile[]>();
  for (const r of records) if (r.type === "turn_files" && r.turn >= turn) filesOf.set(r.turn, r.files);
  const missing = turns.find((t) => !filesOf.has(t));
  if (missing !== undefined) return empty(`turn ${missing} has no file record (not a git repo, or made before this version)`);
  if (!(await hasSnapshot(root, chat, turn))) return empty(`the snapshot of turn ${turn} is gone (only the last turns are kept)`);

  // Per path: last turn that changed it, and whether the AI's tools touched it in any of them.
  const last = new Map<string, number>();
  const byTool = new Set<string>();
  for (const t of turns) {
    for (const f of filesOf.get(t)!) {
      last.set(f.path, t);
      if (f.by === "tool") byTool.add(f.path);
    }
  }
  const paths = [...last.keys()].sort();
  if (!paths.length) return empty();
  const target = await blobsAt(root, chat, paths, turn);
  const now = await blobsAt(root, chat, paths);
  if (!target || !now) return empty("cannot read the git snapshots");
  const ends = new Map<number, Map<string, string> | null>();
  for (const t of new Set(last.values())) {
    const inTurn = paths.filter((p) => last.get(p) === t);
    ends.set(t, (await hasSnapshot(root, chat, `${t}-end`)) ? await blobsAt(root, chat, inTurn, `${t}-end`) : null);
  }

  const out = empty();
  for (const p of paths) {
    if (now.get(p) === target.get(p)) continue; // already as it was
    const end = ends.get(last.get(p)!);
    if (!end || end.get(p) !== now.get(p)) out.conflict.push(p);
    else if (!byTool.has(p)) out.other.push(p);
    else if (target.has(p)) out.restore.push(p);
    else out.remove.push(p);
  }
  return out;
}

export interface RewindApplied {
  /** Snapshot taken just before writing (for `rewind_undo`). */
  snap: string;
  /** Paths written or removed. */
  files: string[];
  restored: number;
  removed: number;
  /** Paths of the preview left alone. */
  skipped: number;
}

/**
 * Put files back per `preview`. `files` = the paths the user picked (any list); absent = every path
 * except conflicts. Paths not in the preview are ignored. Takes a `rewind-<n>` snapshot first and
 * refuses to write without it.
 */
export async function applyRewind(root: string, chat: string, turn: number, preview: RewindPreview, files?: string[]): Promise<RewindApplied | null> {
  const all = [...preview.restore, ...preview.remove, ...preview.other, ...preview.conflict];
  const picked = files ? all.filter((p) => files.includes(p)) : [...preview.restore, ...preview.remove, ...preview.other];
  if (!picked.length) return null;
  const n = Math.max(0, ...(await listRewindSnapshots(root, chat))) + 1;
  const name: SnapshotName = `rewind-${n}`;
  if (!(await takeSnapshot(root, chat, name))) throw new Error("could not save the files before rewinding");
  const r = await restorePaths(root, chat, turn, picked);
  return { snap: name, files: picked, restored: r.restored.length, removed: r.removed.length, skipped: all.length - picked.length };
}

/** The last code rewind that can still be undone: no later undo of it, no turn since. */
export function lastUndoable(records: ChatRecord[]): { snap: string; files: string[]; restored: number; removed: number } | null {
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i]!;
    if ((r.type === "user" && !r.undelivered) || r.type === "rewind_undo") return null;
    if (r.type === "rewind" && r.code && r.snap && r.files?.length) return { snap: r.snap, files: r.files, restored: r.restored ?? 0, removed: r.removed ?? 0 };
  }
  return null;
}

/** Put the files of a code rewind back as they were just before it. */
export async function undoRewind(root: string, chat: string, snap: string, files: string[]): Promise<{ restored: number; removed: number }> {
  const r = await restorePaths(root, chat, snap as SnapshotName, files);
  return { restored: r.restored.length, removed: r.removed.length };
}
