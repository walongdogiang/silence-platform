// A chat that moved into its own worktree (T-229, after T-228): its terminal follows when nothing was
// run in it (the core restarts the shell there; its prompt shows the new folder), else it stays and one dim
// line says how to follow by hand. The core decides (`terminal.start` with `if_missing`); this only words
// the answer. No line for a restart: the new shell clears the screen as it starts and would wipe it.

export interface TerminalStartResult {
  started?: boolean;
  stale?: boolean;
}

type Say = (key: "terminal.splitStale", vars: Record<string, string>) => string;

/** `cd` argument the user can paste: single quotes, doubled (PowerShell, Windows paths) or closed and reopened (bash). */
export function quoteForCd(dir: string): string {
  return /^[A-Za-z]:|\\/.test(dir) ? `'${dir.replace(/'/g, "''")}'` : `'${dir.replace(/'/g, "'\\''")}'`;
}

/** Dim line (with its line break) to write into the chat's terminal, or "" when the terminal needs no word. */
export function splitTerminalNote(res: TerminalStartResult | null | undefined, folder: string, say: Say): string {
  return res?.stale ? `\r\n\x1b[2m${say("terminal.splitStale", { cd: quoteForCd(folder) })}\x1b[0m\r\n` : "";
}
