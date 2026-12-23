// Programs the sandbox runs but may not change: `%ProgramData%\silence-sbx\tools` (T-280.3). Compared before each job and
// copied again when the source is another version. Claude is the one inside the Agent SDK, which ordinary chats run too,
// so its version moves with the SDK and not on its own.
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { copyFile, cp, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

export interface ToolSources {
  /** `claude.exe`. */
  claude: string;
  /** The folder of the pnpm package, when the user has one. */
  pnpm: string | null;
}

export interface ToolRecord {
  source: string;
  size: number;
  mtimeMs: number;
  sha256: string;
}

const VERSIONS = "versions.json";

/** Where today's programs are; throws when Claude's is missing. */
export function findTools(env: NodeJS.ProcessEnv = process.env): ToolSources {
  const here = createRequire(import.meta.url);
  const sdk = createRequire(here.resolve("@anthropic-ai/claude-agent-sdk"));
  const claude = sdk.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude${process.platform === "win32" ? ".exe" : ""}`);
  const dirs = (Object.entries(env).find(([k]) => k.toUpperCase() === "PATH")?.[1] ?? "").split(path.delimiter).filter(Boolean);
  const pnpm = dirs.map((d) => path.join(d, "node_modules", "pnpm")).find((d) => existsSync(path.join(d, "bin", "pnpm.cjs"))) ?? null;
  return { claude, pnpm };
}

async function fingerprint(file: string): Promise<Pick<ToolRecord, "size" | "mtimeMs">> {
  const s = await stat(file);
  return { size: s.size, mtimeMs: Math.round(s.mtimeMs) };
}

function sha256(file: string): Promise<string> {
  return new Promise((ok, no) => {
    const h = createHash("sha256");
    createReadStream(file).on("error", no).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("hex")));
  });
}

/** Bring `tools` up to date; returns the names that were copied. */
export async function syncTools(tools: string, from: ToolSources): Promise<string[]> {
  const file = path.join(tools, VERSIONS);
  let known: Record<string, ToolRecord> = {};
  try {
    known = JSON.parse(await readFile(file, "utf8")) as Record<string, ToolRecord>;
  } catch {
    /* first time, or cut off: copy again */
  }
  const copied: string[] = [];
  // Not by `source`: every checkout of this repo has its own path to the same file.
  const same = (name: string, f: Pick<ToolRecord, "size" | "mtimeMs">) => known[name]?.size === f.size && known[name].mtimeMs === f.mtimeMs;
  const remember = async (name: string, r: ToolRecord) => {
    known[name] = r;
    copied.push(name);
    await writeFile(`${file}.new`, `${JSON.stringify(known, null, 2)}\n`);
    await rename(`${file}.new`, file);
  };
  /** Forget first: a copy cut off halfway must not count as the version it was meant to be. */
  const forget = async (name: string) => {
    if (!known[name]) return;
    delete known[name];
    await writeFile(file, `${JSON.stringify(known, null, 2)}\n`);
  };

  const exe = path.join(tools, "claude", "claude.exe");
  const now = await fingerprint(from.claude);
  if (!same("claude", now) || !existsSync(exe)) {
    await forget("claude");
    await mkdir(path.dirname(exe), { recursive: true });
    const next = `${exe}.new`;
    await copyFile(from.claude, next);
    const [a, b] = await Promise.all([sha256(from.claude), sha256(next)]);
    if (a !== b) throw new Error("claude.exe changed while it was copied into the sandbox tools; start the job again");
    await rename(next, exe);
    await remember("claude", { source: from.claude, ...now, sha256: a });
  }

  if (from.pnpm) {
    const manifest = path.join(from.pnpm, "package.json");
    const f = await fingerprint(manifest);
    const to = path.join(tools, "npm", "pnpm");
    if (!same("pnpm", f) || !existsSync(path.join(to, "bin", "pnpm.cjs"))) {
      await forget("pnpm");
      await rm(`${to}.new`, { recursive: true, force: true });
      await cp(from.pnpm, `${to}.new`, { recursive: true, dereference: true });
      await rm(to, { recursive: true, force: true });
      await rename(`${to}.new`, to);
      await remember("pnpm", { source: from.pnpm, ...f, sha256: await sha256(manifest) });
    }
    // `pnpm` typed in cmd, PowerShell and Git Bash.
    const bin = path.join(tools, "bin");
    await mkdir(bin, { recursive: true });
    await writeFile(path.join(bin, "pnpm.cmd"), '@node "%~dp0..\\npm\\pnpm\\bin\\pnpm.cjs" %*\r\n');
    await writeFile(path.join(bin, "pnpm"), '#!/bin/sh\nexec node "$(cygpath -m "$(dirname "$0")")/../npm/pnpm/bin/pnpm.cjs" "$@"\n');
  }
  return copied;
}
