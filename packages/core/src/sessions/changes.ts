// What a chat changed (T-372.4, Studio's Changes tab): the files of all its turns, or of the last one, each compared once,
// from the start of the first turn that touched it to the end of the last. Read from `chat.jsonl` (which turn touched
// what) and the turns' snapshots (what was in the files) when asked; nothing is kept.
import { changedFiles, fileAt, fileDiff, keptSnapshots, repoTop, type SnapshotName } from "../git/snapshot.js";
import type { ChatRecord, TurnFile } from "../store/chatLog.js";

export type ChangesScope = "chat" | "turn";

/** Same shape as `ChatChangedFile` in packages/protocol. */
export interface ChatChangedFile {
  path: string;
  change: "added" | "modified" | "deleted";
  by: "tool" | "other";
  added?: number;
  removed?: number;
  kind?: "symlink" | "mode";
  kept?: "mixed" | "part" | "gone";
}

/** Same shape as `ChatChanges` in packages/protocol. */
export interface ChatChanges {
  /** What the paths count from. */
  root?: string;
  files: ChatChangedFile[];
  cut?: true;
  no_git?: true;
}

/** Same shape as `ChangedFileResult` in packages/protocol. */
export type ChangedFileText = { before: string; after: string } | { binary: true } | { too_big: true } | { gone: true };

/** Files told at most, of those the AI's tools wrote and of the others: a merge must not push out what the AI did. */
export const MAX_CHANGES = 500;
export const DIFF_MAX = 200_000;
export const FILE_MAX = 1024 * 1024;
/** Git processes at once. */
const AT_ONCE = 8;

type Touches = Map<string, Map<number, TurnFile>>;

/** Which turns touched each file, without what a code rewind took back. */
export function touchesOf(records: ChatRecord[], scope: ChangesScope): Touches {
  const out: Touches = new Map();
  const undelivered = new Set(records.flatMap((r) => (r.type === "user" && r.undelivered ? [r.turn] : [])));
  const undone = new Map<string, Array<[string, number, TurnFile]>>();
  let ended = 0;
  for (const r of records) {
    if (r.type === "turn_end" && !undelivered.has(r.turn)) ended = r.turn;
    else if (r.type === "turn_files") {
      for (const turns of out.values()) turns.delete(r.turn); // written again: the last one counts
      for (const f of r.files) {
        if (!out.has(f.path)) out.set(f.path, new Map());
        out.get(f.path)!.set(r.turn, f);
      }
    } else if (r.type === "rewind" && r.code && r.files) {
      const took: Array<[string, number, TurnFile]> = [];
      for (const p of r.files)
        for (const [turn, f] of out.get(p) ?? [])
          if (turn >= r.to_turn) {
            took.push([p, turn, f]);
            out.get(p)!.delete(turn);
          }
      if (r.snap) undone.set(r.snap, took);
    } else if (r.type === "rewind_undo") {
      for (const [p, turn, f] of undone.get(r.snap) ?? []) out.get(p)!.set(turn, f);
      undone.delete(r.snap);
    }
  }
  for (const [p, turns] of out) {
    if (scope === "turn") for (const turn of turns.keys()) if (turn !== ended) turns.delete(turn);
    if (!turns.size) out.delete(p);
  }
  return out;
}

type Kept = NonNullable<Awaited<ReturnType<typeof keptSnapshots>>>;
type Span = { from: SnapshotName; to: SnapshotName; kept?: "mixed" | "part" };

/** The two snapshots a file is compared between. `mixed`: what was changed between the answers may be in it too; `part`: its first changes are not. Null: nothing to compare. */
export function spanOf(turns: number[], kept: Kept, lastTurn: number): Span | null {
  const first = Math.min(...turns);
  const last = Math.max(...turns);
  // Snapshots of turns a rewind cut away may still be there.
  const starts = [...kept.starts.keys()].filter((t) => t <= lastTurn).sort((a, b) => a - b);
  const from = starts.filter((t) => t <= first).at(-1) ?? starts.find((t) => t <= last);
  if (from === undefined) return null;
  const after = kept.ends.has(last) ? undefined : starts.find((t) => t > last);
  if (!kept.ends.has(last) && after === undefined) return null;
  const note = from > first ? "part" : from < first || after !== undefined ? "mixed" : undefined;
  return { from: kept.starts.get(from)!, to: after === undefined ? `${last}-end` : kept.starts.get(after)!, ...(note ? { kept: note } : {}) };
}

/** A folder git can read the chat's snapshots from: its own, or, when that is gone (a discarded worktree), the repo its turns were in. */
async function repoOf(cwd: string, records: ChatRecord[]): Promise<string | null> {
  const roots = records.flatMap((r) => (r.type === "turn_files" && r.root ? [r.root] : [])).reverse();
  for (const dir of new Set([cwd, ...roots])) if (await repoTop(dir)) return dir;
  return null;
}

const lastTurnOf = (records: ChatRecord[]) => records.reduce((n, r) => (r.type === "user" && !r.undelivered ? Math.max(n, r.turn) : n), 0);

/** `session.changes`. */
export async function changesOf(cwd: string, chat: string, records: ChatRecord[], scope: ChangesScope): Promise<ChatChanges> {
  const repo = await repoOf(cwd, records);
  if (!repo) return { files: [], no_git: true };
  const root = (await repoTop(repo))!;
  const touches = touchesOf(records, scope);
  if (!touches.size) return { root, files: [] };
  const kept = await keptSnapshots(repo, chat);
  const lastTurn = lastTurnOf(records);
  const files: ChatChangedFile[] = [];
  const gone = (path: string, turns: Map<number, TurnFile>) => {
    const all = [...turns].sort(([a], [b]) => a - b).map(([, f]) => f);
    const [was, is] = [all[0]!.change !== "added", all.at(-1)!.change !== "deleted"];
    if (was || is) files.push({ path, change: !was ? "added" : !is ? "deleted" : "modified", by: byOf(turns), kept: "gone" });
  };
  const byOf = (turns: Map<number, TurnFile>) => ([...turns.values()].some((f) => f.by === "tool") ? ("tool" as const) : ("other" as const));

  // Files with the same two snapshots are compared in one go.
  const spans = new Map<string, { span: Span; paths: string[] }>();
  for (const [path, turns] of touches) {
    const span = spanOf([...turns.keys()], kept, lastTurn);
    if (!span) {
      gone(path, turns);
      continue;
    }
    const key = `${span.from}|${span.to}`;
    if (!spans.has(key)) spans.set(key, { span, paths: [] });
    spans.get(key)!.paths.push(path);
  }
  const todo = [...spans.values()];
  const work = async () => {
    for (let next = todo.shift(); next; next = todo.shift()) {
      const { span, paths } = next;
      const got = await changedFiles(repo, chat, span.from, span.to, paths);
      if (!got) for (const p of paths) gone(p, touches.get(p)!);
      // One that is not told is as it was before the chat.
      const note = (p: string) => spanOf([...touches.get(p)!.keys()], kept, lastTurn)?.kept;
      for (const f of got ?? []) {
        const k = note(f.path);
        files.push({ path: f.path, change: f.change, by: byOf(touches.get(f.path)!), added: f.added, removed: f.removed, ...(f.kind ? { kind: f.kind } : {}), ...(k ? { kept: k } : {}) });
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));

  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  const [mine, others] = [files.filter((f) => f.by === "tool"), files.filter((f) => f.by === "other")];
  const cut = mine.length > MAX_CHANGES || others.length > MAX_CHANGES;
  return { root, files: [...mine.slice(0, MAX_CHANGES), ...others.slice(0, MAX_CHANGES)], ...(cut ? { cut: true } : {}) };
}

/** `session.changed_file`: both versions of one of those files. A path the chat did not touch is `gone`: nothing else is read. */
export async function changedFileOf(cwd: string, chat: string, records: ChatRecord[], scope: ChangesScope, path: string): Promise<ChangedFileText> {
  const turns = touchesOf(records, scope).get(path);
  const repo = turns ? await repoOf(cwd, records) : null;
  const span = turns && repo ? spanOf([...turns.keys()], await keptSnapshots(repo, chat), lastTurnOf(records)) : null;
  if (!repo || !span) return { gone: true };
  const diff = await fileDiff(repo, chat, span.from, span.to, path, DIFF_MAX);
  if (diff === null) return { gone: true };
  if (diff === "too_big") return { too_big: true };
  if (/^Binary files /m.test(diff) && !diff.includes("\n@@ ")) return { binary: true };
  if (!diff.includes("\n@@ ")) return { before: "", after: "" };
  const [before, after] = await Promise.all([fileAt(repo, chat, span.from, path, FILE_MAX), fileAt(repo, chat, span.to, path, FILE_MAX)]);
  if (before === "too_big" || after === "too_big") return { too_big: true };
  return { before: before ?? "", after: after ?? "" };
}
