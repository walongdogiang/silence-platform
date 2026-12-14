// Dev start (`pnpm studio`, `pnpm studio:watch`): build the TS core and the phone web app only when
// their inputs changed since the last build this script stamped. `build`, `test` and CI always build.
//
// A target is fresh when `<out>/.build-stamp.json` exists and its input hash (repo-relative path +
// content of every input file) still matches. The stamp is deleted before each build and written only
// after a clean exit, and only if no input changed while the build ran, so a killed or racing build
// never leaves a stamp next to stale output. Core: tsc never cleans dist, so the stamp also records the
// mtime of dist/index.js; any unstamped build (`pnpm build:core`, `pnpm test`) rewrites it and the next
// start rebuilds. Remote: vite empties out/remote on every build, which removes the stamp.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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

/** sha1 over the sorted files (path, size, content) and the newest mtime; null if one is missing. */
export function hashFiles(root, files) {
  const h = createHash("sha1");
  let newest = 0;
  for (const f of [...new Set(files)].sort()) {
    let st;
    try {
      st = statSync(path.join(root, f));
    } catch {
      return null;
    }
    newest = Math.max(newest, st.mtimeMs);
    h.update(`${f}\0${st.size}\0`).update(readFileSync(path.join(root, f)));
  }
  return { hash: h.digest("hex"), newest };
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

export function isFresh(root, target) {
  const stamp = readJson(path.join(root, target.out, STAMP));
  if (!stamp) return false;
  const now = currentHash(root, target);
  if (!now || now.hash !== stamp.hash) return false;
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
  const startedAt = Date.now();
  const code = run(target.cmd);
  if (code !== 0) return code;
  const now = currentHash(root, target);
  // File mtimes carry sub-ms digits Date.now() lacks: a file written in the same ms as startedAt
  // must not count as edited during the build.
  if (!now || Math.floor(now.newest) > startedAt) return 0; // an input changed during the build: no stamp
  const stamp = { hash: now.hash };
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
