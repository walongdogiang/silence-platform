/**
 * Code rewind (T-103.14): what `session.rewind_preview` returned, as rows the rewind dialog shows.
 * Spec: docs/frontend/chat.md → "Rewind và trả code".
 */
/** `session.rewind_preview` result (mirrors `SessionRewindPreviewResult` in packages/protocol). */
export type RewindPreview = { restore: string[]; remove: string[]; conflict: string[]; other: string[]; unavailable?: string };
/** `session.rewind` result; the counts with `code: true`. `ai_lost`: the chat is cut, but its AI starts anew (why; T-381). */
export type RewindResult = { ok?: boolean; restored?: number; removed?: number; skipped?: string[]; ai_lost?: string };

export type RewindGroup = "restore" | "remove" | "other" | "conflict";
export type RewindRow = { path: string; group: RewindGroup; picked: boolean };

/** Order the dialog lists the groups in. */
const GROUPS: RewindGroup[] = ["restore", "remove", "other", "conflict"];

/** Every file the rewind could touch. Picked by default: all but `conflict` (changed after the AI). */
export function rewindRows(preview: RewindPreview): RewindRow[] {
  const rows: RewindRow[] = [];
  for (const group of GROUPS) for (const path of preview[group] ?? []) rows.push({ path, group, picked: group !== "conflict" });
  return rows;
}

/** A file list with ticks only when something needs a choice (`conflict` or `other`); else a plain confirm. */
export function needsChecklist(preview: RewindPreview): boolean {
  return Boolean(preview.conflict?.length || preview.other?.length);
}

/** Files the code part would touch; 0 = nothing to put back. */
export function rewindFileCount(preview: RewindPreview): number {
  return GROUPS.reduce((n, g) => n + (preview[g]?.length ?? 0), 0);
}

/** Paths to send as `session.rewind {files}`. */
export function pickedFiles(rows: RewindRow[]): string[] {
  return rows.filter((r) => r.picked).map((r) => r.path);
}

/** The "Rewound … · Undo rewind" line under a chat (one chat at a time). */
export type Rewound = { sessionId: string; text: string; undo: boolean };

/**
 * `session.rewind_state` answer for chat `sid` (T-121: the line comes back when the chat is opened again,
 * also after a restart). What this chat already shows wins (set by a rewind or undo made here, never
 * older than the answer); `null` only drops this chat's Undo; another chat's line gives way to this one.
 */
export function mergeRewindState(
  cur: Rewound | null,
  sid: string,
  undo: { restored: number; removed: number } | null,
  text: (r: { restored: number; removed: number }) => string,
): Rewound | null {
  if (cur?.sessionId === sid) return !undo && cur.undo ? null : cur;
  return undo ? { sessionId: sid, text: text(undo), undo: true } : cur;
}
