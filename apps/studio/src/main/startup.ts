// "Start with Windows" (T-349, T-280.13): an entry under HKCU\...\Run that starts `scripts/login-start.cjs`, which starts
// the Studio the way `pnpm studio` does, with its window hidden in the tray. The Studio runs from source, so an entry that
// names the Studio itself would run an old build, or none.
import path from "node:path";

/** What `app.setLoginItemSettings` and `app.getLoginItemSettings` take; the same for both, or the entry is not found again. */
export interface LoginEntry {
  path: string;
  args: string[];
}

/** Name of the entry, also shown in Task Manager → Startup. */
export const ENTRY_NAME = "5ilence";
/** Set by login-start.cjs: the first window stays in the tray. */
export const HIDDEN_ENV = "SILENCE_START_HIDDEN";
/** Set by login-start.cjs: a file the Studio makes when it quits on purpose, so that it is not started again. */
export const QUIT_MARK_ENV = "SILENCE_QUIT_MARK";

export interface StartupPlace {
  platform: NodeJS.Platform;
  repoRoot: string;
  execPath: string;
  /** The Studio's data dir is the default one: a Studio for trying things out never writes the entry. */
  ownData: boolean;
  exists: (p: string) => boolean;
  isDir: (p: string) => boolean;
}

/** The entry this Studio may write; `null`: not Windows, a test Studio, or one that runs from a worktree (that folder goes). */
export function loginEntry(o: StartupPlace): LoginEntry | null {
  if (o.platform !== "win32" || !o.ownData) return null;
  const p = path.win32;
  if (!o.isDir(p.join(o.repoRoot, ".git"))) return null;
  const script = p.join(o.repoRoot, "apps", "studio", "scripts", "login-start.cjs");
  if (!o.exists(script)) return null;
  // Without the version of Electron in it, unlike `execPath`: an update must not break the entry.
  const stable = p.join(o.repoRoot, "apps", "studio", "node_modules", "electron", "dist", "electron.exe");
  // Electron joins `args` with spaces and quotes nothing.
  return { path: o.exists(stable) ? stable : o.execPath, args: [`"${script}"`] };
}

/** Answer to the page: `null` = this Studio cannot do it. */
export type StartupState = { on: boolean } | null;
