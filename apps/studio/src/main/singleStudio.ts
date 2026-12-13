// One Studio per core data dir (T-212). Electron's single-instance lock is keyed on the `userData`
// profile, so a Studio on a non-default core data dir (`SILENCE_CORE_DATA`) gets its own profile inside
// that data dir: two Studios on the same data dir share a profile and the second one loses the lock,
// while a test Studio on another data dir runs alongside (and no longer restores the main Studio's tabs).
import path from "node:path";

/** Same folder: resolved; on Windows case-insensitive and without a trailing separator. */
export function sameDir(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  const p = platform === "win32" ? path.win32 : path.posix;
  const norm = (d: string) => {
    let r = p.resolve(d);
    if (r.length > p.parse(r).root.length) r = r.replace(/[\\/]+$/, "");
    return platform === "win32" ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}

/** Profile folder for a Studio on `dataDir`: `null` keeps Electron's default (the default data dir). */
export function studioUserData(dataDir: string, defaultDataDir: string, platform: NodeJS.Platform = process.platform): string | null {
  if (sameDir(dataDir, defaultDataDir, platform)) return null;
  const p = platform === "win32" ? path.win32 : path.posix;
  return p.join(p.resolve(dataDir), "studio-profile");
}

/** Logged by a Studio that found another one on its data dir and only brought that one up. */
export function secondStudioNotice(dataDir: string): string {
  return `[studio] another Studio uses ${dataDir}; brought it up. Set SILENCE_CORE_DATA to run separately.`;
}
