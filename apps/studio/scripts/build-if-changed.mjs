// Dev start (`pnpm studio`, `pnpm studio:watch`): build the TS core and the phone web app only when
// their inputs changed since the last build this script stamped. `build`, `test` and CI always build.
//
// A target is fresh when `<out>/.build-stamp.json` exists and its input hash (repo-relative path +
// content of every input file) still matches. The stamp is deleted before each build and written only
// after a clean exit, and only if no input changed while the build ran, so a killed or racing build
// never leaves a stamp next to stale output. "Changed" compares the inputs before and after the build,
// never a file time with Date.now(): the two clocks differ by some ms (T-299). Core: tsc never cleans dist, so the stamp also records the
// mtime of dist/index.js; any unstamped build (`pnpm build:core`, `pnpm test`) rewrites it and the next
// start rebuilds. Remote: vite empties out/remote on every build, which removes the stamp.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const STAMP = ".build-stamp.json";
/** Written by the `inputs-manifest` plugin in vite.remote.config.ts: the files that build read. */
export const MANIFEST = ".inputs.json";

const isTest = (name) => /\.test\.[cm]?[jt]sx?$/.test(name);
const toRel = (root, full) => path.relative(root, full).split(path.sep).join("/");

/** Every file under `dir` (repo-relative), test files excluded, as repo-relative posix paths. */
export function listFiles(root, dir) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && !isTest(e.name)) out.push(toRel(root, full));
    }
  };
  const start = path.join(root, dir);
  if (existsSync(start)) walk(start);
  return out;
}

/** Each file (sorted) with its content hash and times; null for a file that cannot be read. */
function snapshot(root, files) {
  const out = new Map();
  for (const f of [...new Set(files)].sort()) {
    const full = path.join(root, f);
    try {
      const st = statSync(full);
      const digest = createHash("sha1").update(readFileSync(full)).digest("hex");
      // ctime also moves when a file is renamed into place or its mtime is set back.
      out.set(f, { digest, mtimeMs: st.mtimeMs, touchedMs: Math.max(st.mtimeMs, st.ctimeMs) });
    } catch {
      out.set(f, null);
    }
  }
  return out;
}

/** sha1 over a snapshot's paths and contents (not its times); null if a file is missing. */
function hashSnapshot(snap) {
  const h = createHash("sha1");
  for (const [f, s] of snap) {
    if (!s) return null;
    h.update(`${f}\0${s.digest}\0`);
  }
  return h.digest("hex");
}

/** sha1 over the sorted files (path, content); null if one is missing. */
export function hashFiles(root, files) {
  return hashSnapshot(snapshot(root, files));
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function mtimeOf(file) {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

/** The input hash of a target now, or null when it cannot be known (missing manifest or file). */
function currentHash(root, target) {
  const files = target.inputs(root);
  return files ? hashFiles(root, files) : null;
}

/** The file system's own time now, read from a file written in `dir`; -Infinity when it cannot be read. */
function fsNow(dir) {
  const probe = path.join(dir, ".build-start");
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(probe, "");
    const at = statSync(probe).mtimeMs;
    rmSync(probe, { force: true });
    return at;
  } catch {
    return -Infinity;
  }
}

/** True when an input was edited, added or removed since `before` (taken just before `startedAt`). */
function changedSince(root, before, startedAt, after) {
  const now = snapshot(root, before.keys());
  for (const [f, was] of before) {
    const is = now.get(f);
    if (was?.digest !== is?.digest || was?.mtimeMs !== is?.mtimeMs) return true;
  }
  // Inputs only known after the build (the phone app's manifest). A tie counts as changed: file times
  // can be coarse, and a wrong "changed" only costs one rebuild.
  for (const [f, is] of after) if (!before.has(f) && (!is || is.touchedMs >= startedAt)) return true;
  return false;
}

export function isFresh(root, target) {
  const stamp = readJson(path.join(root, target.out, STAMP));
  if (!stamp) return false;
  const now = currentHash(root, target);
  if (!now || now !== stamp.hash) return false;
  if (target.sentinel && mtimeOf(path.join(root, target.sentinel)) !== stamp.sentinelMtimeMs) return false;
  return true;
}

/**
 * Build `target` unless fresh. `run(args)` runs pnpm and returns its exit code.
 * Returns the exit code to stop with (0 = go on).
 */
export function ensureBuilt(root, name, target, run, log = console.log) {
  if (isFresh(root, target)) {
    log(`${name}: unchanged, skipped build`);
    return 0;
  }
  log(`${name}: changed, building`);
  const stampFile = path.join(root, target.out, STAMP);
  rmSync(stampFile, { force: true });
  const before = snapshot(root, target.inputs(root) ?? []);
  const startedAt = fsNow(path.join(root, target.out));
  const code = run(target.cmd);
  if (code !== 0) return code;
  const files = target.inputs(root);
  if (!files) return 0;
  const after = snapshot(root, files);
  const hash = hashSnapshot(after);
  if (!hash || changedSince(root, before, startedAt, after)) return 0; // changed during the build: no stamp
  const stamp = { hash };
  if (target.sentinel) stamp.sentinelMtimeMs = mtimeOf(path.join(root, target.sentinel));
  try {
    writeFileSync(stampFile, JSON.stringify(stamp));
  } catch {
    // No stamp only costs a rebuild next start.
  }
  return 0;
}

export const targets = {
  core: {
    out: "packages/core/dist",
    sentinel: "packages/core/dist/index.js",
    cmd: ["--filter", "@silence/core", "build"],
    // isolatedModules + rootDir src: tsc's JS output depends only on these (not on dependency versions).
    inputs: (root) => [
      ...listFiles(root, "packages/core/src"),
      "packages/core/tsconfig.json",
      "packages/core/tsconfig.build.json",
      "packages/core/package.json",
    ],
  },
  remote: {
    out: "apps/studio/out/remote",
    cmd: ["--filter", "@silence/studio", "build:remote"],
    inputs: (root) => {
      const read = readJson(path.join(root, "apps/studio/out/remote", MANIFEST));
      if (!Array.isArray(read)) return null;
      return [
        ...read,
        ...listFiles(root, "apps/studio/src/remote"), // index.html, public/
        "apps/studio/vite.remote.config.ts",
        "apps/studio/package.json",
        // What pnpm actually installed (bundled deps such as react-markdown), not the wanted lockfile.
        "node_modules/.pnpm/lock.yaml",
      ];
    },
  },
};

function runPnpm(root, args) {
  // pnpm is a .cmd on Windows: it needs a shell. A killed child has status null: treat as failure.
  const r = spawnSync("pnpm", args, { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
  if (r.error) return 1;
  return r.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const log = (msg) => console.log(`\x1b[36m[build-if-changed]\x1b[0m ${msg}`);
  for (const [name, target] of Object.entries(targets)) {
    const code = ensureBuilt(root, name, target, (args) => runPnpm(root, args), log);
    if (code !== 0) process.exit(code);
  }
}
