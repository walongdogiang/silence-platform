// Files a turn changed (T-103.11): its start snapshot `<turn>` against an end snapshot `<turn>-end`
// taken now. `by: tool` = the AI wrote the path with a write/edit tool that turn; else `other` (shell,
// another chat, a hand edit). Shared by the normal end of a turn and the backfill after a crash (T-103.12).
import path from "node:path";
import { realExistingPrefix } from "../fs/workspaceFs.js";
import { broughtIn, changedFiles, diffFiles, repoTop, takeSnapshot, type SnapshotName } from "../git/snapshot.js";
import type { TurnFile } from "../store/chatLog.js";

export type SnapshotFn = (root: string, session: string, name: SnapshotName, signal?: AbortSignal) => Promise<string | null>;

/** `root`: the repo top the paths count from. */
export type TurnFiles = { root: string; files: TurnFile[] };

/** `edited` = absolute paths the AI wrote/edited. Null when there is no git, a snapshot failed or `signal` stopped it (one that is done is still read). */
export async function turnFiles(cwd: string, chat: string, turn: number, edited: string[], snapshot: SnapshotFn = takeSnapshot, signal?: AbortSignal): Promise<TurnFiles | null> {
  const end = await snapshot(cwd, chat, `${turn}-end`, signal);
  // The line counts are a call of their own: when they fail, the turn can still be rewound.
  const [diff, counts] = end ? await Promise.all([diffFiles(cwd, chat, turn, `${turn}-end`), changedFiles(cwd, chat, turn, `${turn}-end`)]) : [null, null];
  const top = diff ? await repoTop(cwd) : null;
  if (!diff || !top) return null;
  const key = (p: string) => (process.platform === "win32" ? path.normalize(p).toLowerCase() : path.normalize(p));
  // git spells `top` its own way (long names, links resolved); `edited` is spelled like the chat folder,
  // which may be a Windows 8.3 name or go through a junction (T-195). Compare both as real paths.
  const byTool = new Set((await Promise.all(edited.map(realExistingPrefix))).map(key));
  const realTop = await realExistingPrefix(top);
  const more = new Map(counts?.map(({ path: p, added, removed, kind }) => [p, { added, removed, ...(kind ? { kind } : {}) }]));
  const files = diff.map((f) => ({ ...f, ...more.get(f.path), by: byTool.has(key(path.resolve(realTop, f.path))) ? ("tool" as const) : ("other" as const) }));
  // Three git calls more, only when something new did not come from the AI's tools.
  const asks = !signal?.aborted && files.some((f) => f.change === "added" && f.by === "other");
  const pulled = asks ? await broughtIn(cwd, chat, turn) : new Set<string>();
  return { root: top, files: files.map((f) => (f.change === "added" && f.by === "other" && pulled.has(f.path) ? { ...f, pulled: true as const } : f)) };
}
