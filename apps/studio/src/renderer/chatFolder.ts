/** Which folder the open chat's file views read (T-082). */

const norm = (p: string) => p.split("\\").join("/").replace(/\/+$/, "").toLowerCase();
/** The same for every way to write one folder. */
export const folderKey = norm;

/** `dir` as it is already written in `known`, so that comparing folders with `===` holds (T-372.3). */
export function sameSpelling(dir: string, known: Iterable<string>): string {
  for (const k of known) if (k && norm(k) === norm(dir)) return k;
  return dir;
}
const ABSOLUTE = /^(?:[a-z]:[\\/]|[\\/])/i;

/**
 * `folder` = where the chat's CLI works (`session.folder`): another folder than the opened one when
 * the chat is split into a worktree. It counts only for a chat of the opened workspace (while another
 * folder is being opened, the chat on screen still belongs to the old one). Otherwise `workspace`,
 * spelled as the app holds it, so an unchanged folder never remounts the Explorer.
 */
export function chatFolder(workspace: string, chatWorkspace: string | undefined, folder: string | undefined): string {
  if (!workspace || !folder || chatWorkspace !== workspace || norm(folder) === norm(workspace)) return workspace;
  return folder;
}

/** `fs.*` can read `path` from one of these folders. */
export function inRoots(path: string, roots: (string | undefined)[]): boolean {
  return !ABSOLUTE.test(path) || roots.some((r) => r && norm(path).startsWith(`${norm(r)}/`));
}

/**
 * The folder to read `path` from. `roots[0]` is the chat's folder; an absolute path inside a later
 * root (the worktree's root, the opened folder) is read from that one, since `fs.*` refuses to leave
 * the folder it is given.
 */
export function readRoot(path: string, roots: (string | undefined)[]): string {
  const folders = roots.filter((r): r is string => Boolean(r));
  const holds = ABSOLUTE.test(path) ? folders.find((r) => norm(path).startsWith(`${norm(r)}/`)) : undefined;
  return holds ?? folders[0] ?? "";
}
