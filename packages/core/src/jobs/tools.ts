// Programs the sandbox runs but may not change: `%ProgramData%\silence-sbx\tools` (T-280.3). Compared before each job and
// copied again when the source is another version. Claude is the one inside the Agent SDK, which ordinary chats run too,
// so its version moves with the SDK and not on its own. Codex is the one the user installed with npm, agy the one on their PATH (T-280.5).
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { copyFile, cp, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import type { JobCli } from "./ai.js";

/** Codex's program in its npm package for this PC, and that package's place in `tools` (`native/sandbox` looks there too). */
export const CODEX_BIN = path.join("vendor", "x86_64-pc-windows-msvc", "bin", "codex.exe");
const CODEX_PACKAGE = path.join("node_modules", "@openai", "codex-win32-x64");
const codexIn = (tools: string) => path.join(tools, "npm", "codex", CODEX_PACKAGE);
export const codexExe = (tools: string): string => path.join(codexIn(tools), CODEX_BIN);
export const agyExe = (tools: string): string => path.join(tools, "agy", "agy.exe");

export interface ToolSources {
  /** `claude.exe`. */
  claude: string | null;
  /** The folder of Codex's package for this PC, when the user has one. */
  codex: string | null;
  /** `agy.exe`. */
  agy: string | null;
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

function findClaude(): string | null {
  try {
    const here = createRequire(import.meta.url);
    const sdk = createRequire(here.resolve("@anthropic-ai/claude-agent-sdk"));
    return sdk.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude${process.platform === "win32" ? ".exe" : ""}`);
  } catch {
    return null;
  }
}

/** Where today's programs are. */
export function findTools(env: NodeJS.ProcessEnv = process.env): ToolSources {
  const dirs = (Object.entries(env).find(([k]) => k.toUpperCase() === "PATH")?.[1] ?? "").split(path.delimiter).filter(Boolean);
  const pnpm = dirs.map((d) => path.join(d, "node_modules", "pnpm")).find((d) => existsSync(path.join(d, "bin", "pnpm.cjs"))) ?? null;
  const global = dirs.map((d) => path.join(d, "node_modules"));
  const codex = global.flatMap((d) => [path.join(d, "@openai", "codex", CODEX_PACKAGE), path.join(d, "@openai", "codex-win32-x64")]).find((d) => existsSync(path.join(d, CODEX_BIN))) ?? null;
  const agy = dirs.map((d) => path.join(d, "agy.exe")).find((f) => existsSync(f)) ?? null;
  return { claude: findClaude(), codex, agy, pnpm };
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

/** Bring `tools` up to date for a job with this AI; returns the names that were copied. */
export async function syncTools(tools: string, from: ToolSources, cli: JobCli): Promise<string[]> {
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

  const changed = (name: string) => new Error(`${name} changed while it was copied into the sandbox tools; start the job again`);

  /** A program that is one file. */
  const copyExe = async (name: "claude" | "agy", source: string, exe: string) => {
    const now = await fingerprint(source);
    if (same(name, now) && existsSync(exe)) return;
    await forget(name);
    await mkdir(path.dirname(exe), { recursive: true });
    const next = `${exe}.new`;
    await copyFile(source, next);
    const [a, b] = await Promise.all([sha256(source), sha256(next)]);
    if (a !== b) throw changed(path.basename(exe));
    await rename(next, exe);
    await remember(name, { source, ...now, sha256: a });
  };

  if (cli === "claude") {
    if (!from.claude) throw new Error("Claude's program was not found next to the Agent SDK");
    await copyExe("claude", from.claude, path.join(tools, "claude", "claude.exe"));
  } else if (cli === "agy") {
    if (from.agy) await copyExe("agy", from.agy, agyExe(tools));
    else if (!existsSync(agyExe(tools))) throw new Error("Antigravity (agy) is not installed on this PC"); // else, as with Codex: the copy still works
  } else if (!from.codex) {
    // The user took it off their PC since: the copy still works.
    if (!existsSync(codexExe(tools))) throw new Error("Codex is not installed on this PC");
  } else {
    const source = path.join(from.codex, CODEX_BIN);
    const now = await fingerprint(source);
    const to = codexIn(tools);
    if (!same("codex", now) || !existsSync(codexExe(tools))) {
      await forget("codex");
      await mkdir(path.dirname(to), { recursive: true });
      await rm(`${to}.new`, { recursive: true, force: true });
      await cp(from.codex, `${to}.new`, { recursive: true, dereference: true });
      const [a, b] = await Promise.all([sha256(source), sha256(path.join(`${to}.new`, CODEX_BIN))]);
      if (a !== b) throw changed("Codex");
      await rm(to, { recursive: true, force: true });
      await rename(`${to}.new`, to);
      await remember("codex", { source: from.codex, ...now, sha256: a });
    }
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
