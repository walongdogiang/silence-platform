// Append-only JSON Lines files with one writer per file (writes are serialised per path).
import { appendFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { retry } from "./retry.js";

const queues = new Map<string, Promise<void>>();
/** Files whose tail this process has already checked (or written itself). */
const checked = new Set<string>();

/** Written to a temp file then renamed, so a crash leaves the old or the new file, never half of one. */
async function replaceFile(file: string, data: string | Uint8Array): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(tmp, data, "utf8");
    await retry(() => rename(tmp, file));
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

/**
 * Make the end of the file safe to append to after a write cut short (power loss, killed process):
 * a last line that is not JSON is cut off, a complete one missing its newline gets it. Without this
 * the next record is glued to the torn line, and the one after makes the whole file unreadable.
 * Broken lines further up are left alone: `readJsonl` reports them.
 */
async function repairTail(file: string): Promise<void> {
  let data: Buffer;
  try {
    data = await readFile(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw e;
  }
  // Find the last non-blank line by bytes, so everything kept stays byte for byte.
  let end = data.length;
  while (end > 0) {
    const start = data.lastIndexOf("\n", end - 1) + 1;
    const line = data.toString("utf8", start, end);
    if (line.trim() === "") {
      end = start - 1;
      continue;
    }
    try {
      JSON.parse(line);
    } catch {
      await replaceFile(file, data.subarray(0, start));
      return;
    }
    break;
  }
  if (data.length > 0 && data[data.length - 1] !== 0x0a) await appendFile(file, "\n", "utf8");
}

/** Append one record as a line. Calls for the same file run in order; each resolves after its write. */
export function appendJsonl(file: string, record: unknown): Promise<void> {
  const line = JSON.stringify(record) + "\n";
  const prev = queues.get(file) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      await mkdir(path.dirname(file), { recursive: true });
      if (!checked.has(file)) {
        await repairTail(file);
        checked.add(file);
      }
      try {
        await appendFile(file, line, "utf8");
      } catch (e) {
        checked.delete(file); // A failed write (disk full) can leave a torn line too.
        throw e;
      }
    });
  queues.set(file, next);
  // Cleanup on both outcomes; the caller handles the error (a bare `finally` would re-reject unhandled).
  const done = () => {
    if (queues.get(file) === next) queues.delete(file);
  };
  next.then(done, done);
  return next;
}

/**
 * Replace the whole file with `edit(records)`, in the same queue as `appendJsonl` (appends called
 * before run first, appends called after see the new file). Written to a temp file then renamed,
 * so a crash leaves the old or the new file, never half of one. Resolves with the records written.
 */
export function rewriteJsonl<T>(file: string, edit: (records: T[]) => T[]): Promise<T[]> {
  const prev = queues.get(file) ?? Promise.resolve();
  let written: T[] = [];
  const next = prev
    .catch(() => {})
    .then(async () => {
      written = edit(await readJsonl<T>(file));
      await mkdir(path.dirname(file), { recursive: true });
      await replaceFile(file, written.map((r) => JSON.stringify(r) + "\n").join(""));
    });
  queues.set(file, next);
  const done = () => {
    if (queues.get(file) === next) queues.delete(file);
  };
  next.then(done, done);
  return next.then(() => written);
}

/** Read all records; a broken last line (crash mid-write) is skipped, other broken lines throw. */
export async function readJsonl<T>(file: string): Promise<T[]> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  const out: T[] = [];
  lines.forEach((l, i) => {
    try {
      out.push(JSON.parse(l) as T);
    } catch (e) {
      if (i !== lines.length - 1) throw new Error(`${file}: line ${i + 1} is not valid JSON`);
    }
  });
  return out;
}
