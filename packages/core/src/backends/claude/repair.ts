// Repair a Claude transcript the API would reject on every turn (T-172): blank text blocks ("text content
// blocks must be non-empty") and base64 images over the 5 MB limit. Run before the core resumes a Claude
// session. Lines that need no repair stay byte for byte; the original is kept as `<file>.<time>.5ilence-bak`.
import { copyFile, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";

/** Longest base64 string the API takes for one image (it measures the encoded size). */
export const IMAGE_LIMIT = 5 * 1024 * 1024;

export interface RepairCount {
  emptyText: number;
  images: number;
}

/** A blank text in JSON: `"text":""` or only escaped/literal whitespace. Claude writes JSON without spaces. */
const BLANK_TEXT = /"text":"(?:\s|\\[nrt])*"/;

type Block = Record<string, unknown>;

/**
 * The transcript of session `id`: Claude's folder for `cwd` first (`projects/<cwd, non-alphanumerics as "-">`),
 * else any project folder (long paths get a hashed name, and a chat may have changed folder).
 */
export async function findTranscript(claudeDir: string, cwd: string, id: string): Promise<string | undefined> {
  if (!/^[\w-]+$/.test(id)) return undefined;
  const projects = path.join(claudeDir, "projects");
  const name = `${id}.jsonl`;
  const direct = path.join(projects, cwd.replace(/[^a-zA-Z0-9]/g, "-"), name);
  if (await isFile(direct)) return direct;
  let dirs: string[];
  try {
    dirs = await readdir(projects);
  } catch {
    return undefined;
  }
  for (const d of dirs) {
    const f = path.join(projects, d, name);
    if (await isFile(f)) return f;
  }
  return undefined;
}

async function isFile(f: string): Promise<boolean> {
  try {
    return (await stat(f)).isFile();
  } catch {
    return false;
  }
}

/** Fix the blocks of one content array in place; returns what changed. */
function fixContent(content: unknown, count: RepairCount): boolean {
  if (!Array.isArray(content)) return false;
  let changed = false;
  for (let i = 0; i < content.length; i++) {
    const b = content[i] as Block | null;
    if (!b || typeof b !== "object") continue;
    if (b.type === "tool_result" && fixContent(b.content, count)) changed = true;
    const src = b.source as { type?: unknown; data?: unknown } | undefined;
    if (b.type === "image" && src?.type === "base64" && typeof src.data === "string" && src.data.length > IMAGE_LIMIT) {
      const mb = (src.data.length / 1024 / 1024).toFixed(1);
      content[i] = { type: "text", text: `[image removed by 5ilence: ${mb} MB, over the API's 5 MB limit]` };
      count.images++;
      changed = true;
    }
  }
  // Blank texts: dropped, or "(empty)" when nothing else is left (an empty array is rejected too).
  for (let i = content.length - 1; i >= 0; i--) {
    const b = content[i] as Block | null;
    if (!b || b.type !== "text" || typeof b.text !== "string" || b.text.trim() !== "") continue;
    count.emptyText++;
    changed = true;
    if (content.length > 1) content.splice(i, 1);
    else content[i] = { ...b, text: "(empty)" };
  }
  return changed;
}

export interface RepairOptions {
  /** Test hook: runs after the read, before the write. */
  beforeWrite?: () => Promise<void>;
}

/**
 * Repair `file` in place. Writes only when something was fixed and the file did not change since it was
 * read (Claude may be writing to it); then returns the counts, else zeros.
 */
export async function repairTranscript(file: string, opts: RepairOptions = {}): Promise<RepairCount> {
  const none = { emptyText: 0, images: 0 };
  const before = await stat(file);
  const raw = await readFile(file, "utf8");
  const lines = raw.split("\n");
  const count: RepairCount = { emptyText: 0, images: 0 };
  let touched = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    // Cheap filter: only lines that can hold a blank text or a too-large image get parsed.
    if (l.length <= IMAGE_LIMIT && !BLANK_TEXT.test(l)) continue;
    const cr = l.endsWith("\r");
    let entry: { type?: unknown; message?: { content?: unknown } };
    try {
      entry = JSON.parse(cr ? l.slice(0, -1) : l);
    } catch {
      continue;
    }
    if ((entry?.type !== "user" && entry?.type !== "assistant") || !fixContent(entry.message?.content, count)) continue;
    lines[i] = JSON.stringify(entry) + (cr ? "\r" : "");
    touched = true;
  }
  if (!touched) return none;
  await opts.beforeWrite?.();
  const now = await stat(file);
  if (now.size !== before.size || now.mtimeMs !== before.mtimeMs) return none;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await copyFile(file, `${file}.${stamp}.5ilence-bak`);
  const tmp = `${file}.${process.pid}.5ilence-tmp`;
  await writeFile(tmp, lines.join("\n"));
  await rename(tmp, file);
  return count;
}
