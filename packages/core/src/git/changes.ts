// The files of `git diff-tree -r -z --no-renames --raw --numstat`: shared by away jobs and the turns of a chat (T-327.7).

export interface ChangedFile {
  path: string;
  change: "added" | "modified" | "deleted";
  /** Lines; 0 for a file git shows no text of. */
  added: number;
  removed: number;
  /** `symlink`: it is or was a link. `mode`: only its rights changed. */
  kind?: "symlink" | "mode";
}

/** `repositories`: entries that are repositories of their own. */
export function readChanges(out: string): { files: ChangedFile[]; repositories: string[] } {
  const files = new Map<string, ChangedFile>();
  const repositories: string[] = [];
  const parts = out.split("\0");
  for (let i = 0; i < parts.length; i++) {
    // First ":<old mode> <new mode> <old id> <new id> <status>" and the path, then "<added>\t<removed>\t<path>".
    const raw = /^:(\d+) (\d+) (\S+) (\S+) ([A-Z])/.exec(parts[i]!);
    if (raw) {
      const p = parts[++i]!;
      const [, was, is, a, b, how] = raw;
      if (is === "160000") repositories.push(p);
      const kind = was === "120000" || is === "120000" ? "symlink" : a === b ? "mode" : undefined;
      files.set(p, { path: p, change: how === "A" ? "added" : how === "D" ? "deleted" : "modified", added: 0, removed: 0, ...(kind ? { kind } : {}) });
      continue;
    }
    const n = /^(-|\d+)\t(-|\d+)\t([\s\S]+)$/.exec(parts[i]!);
    const f = n && files.get(n[3]!);
    if (f) [f.added, f.removed] = [Number(n[1]) || 0, Number(n[2]) || 0];
  }
  return { files: [...files.values()], repositories };
}
