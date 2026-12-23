// What the files of a write/edit call hold, so a card answered after they changed does not run (T-274).
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import type { ToolCall } from "../backends/types.js";

/** Absolute paths a write/edit call changes, its own file first; none for other calls. */
export function changedPaths(call: ToolCall, cwd: string): string[] {
  if (call.kind !== "write" && call.kind !== "edit") return [];
  const named = [call.args.path, call.args.moveTo, ...(call.alsoWrites ?? [])];
  return [...new Set(named.filter((p): p is string => typeof p === "string" && p !== "").map((p) => path.resolve(cwd, p)))];
}

/**
 * A value that differs when the file's content does: its hash, whatever its size. No file → `missing`.
 * What cannot be hashed (a folder, an unreadable file) counts by type, size and time. Never throws.
 */
export async function fileState(file: string): Promise<string> {
  let st: Awaited<ReturnType<typeof stat>>;
  try {
    st = await stat(file);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "error";
    return code === "ENOENT" || code === "ENOTDIR" ? "missing" : code;
  }
  const meta = `${st.isFile() ? "file" : "other"}:${st.size}:${st.mtimeMs}`;
  if (!st.isFile()) return meta;
  try {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
    return `sha256:${hash.digest("hex")}`;
  } catch {
    return meta;
  }
}

export type FileChange = { path: string; how: "changed" | "deleted" | "created" };

/** Remember what `files` hold now; the returned function names the first one that differs later. */
export async function watchFiles(files: string[]): Promise<() => Promise<FileChange | null>> {
  const before = await Promise.all(files.map(fileState));
  return async () => {
    const after = await Promise.all(files.map(fileState));
    const i = after.findIndex((s, n) => s !== before[n]);
    return i < 0 ? null : { path: files[i]!, how: after[i] === "missing" ? "deleted" : before[i] === "missing" ? "created" : "changed" };
  };
}

/** What the agent is told: the user allowed the call, but the file is no longer the one the agent asked about (T-274): only a call made from the new content may run. */
export const changedReason = (file: string, how: FileChange["how"]) =>
  `not run: ${file} was ${how} on disk after you asked for this change (the user may have edited it), so nothing was written. Read it again, keep what is there now, then ask again with a change built on it. Do not write your old version over it.`;
