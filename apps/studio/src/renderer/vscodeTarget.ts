/** What "Open in VS Code" sends to main (T-165). */

const ABSOLUTE = /^(?:[a-z]:[\\/]|[\\/])/i;

/**
 * Folder + path for the file DiffPane shows. `roots` is `[chat folder?, worktree?, workspace?]`. The
 * core sends diff paths as absolute (maybe inside the chat's worktree): the folder holding it wins. A
 * relative path is a file picked in the chat's folder (T-082). Null = nothing we may open.
 */
export function vscodeTarget(shown: string, roots: (string | undefined)[]): { root: string; path: string } | null {
  const folders = roots.filter((r): r is string => Boolean(r));
  const norm = (p: string) => p.split("\\").join("/").toLowerCase();
  const root = ABSOLUTE.test(shown)
    ? folders.find((r) => norm(shown).startsWith(`${norm(r).replace(/\/+$/, "")}/`))
    : folders[0];
  return root ? { root, path: shown } : null;
}

/**
 * The line to jump to: where the cursor was put (while still on screen), else the first change of a
 * diff, else the top line once scrolled. Undefined = top of the file.
 */
export function pickLine(view: { cursor?: number; top?: number; bottom?: number; firstChange?: number }): number | undefined {
  const { cursor = 1, top = 1, bottom = Infinity, firstChange } = view;
  if (cursor > 1 && cursor >= top && cursor <= bottom) return cursor;
  if (firstChange && firstChange > 0) return firstChange;
  return top > 1 ? top : undefined;
}
