#!/usr/bin/env node
// Live watch for Studio + the TS core (`pnpm studio:watch`, or `run sw` via scripts/silence.ps1).
// - Renderer/main/preload: electron-vite dev handles HMR/restart just like `pnpm studio`.
// - Core (packages/core/src/**, packages/core/policy/**): restart Studio; its `dev` script
//   (apps/studio/scripts/build-if-changed.mjs) rebuilds `@silence/core` first, so the new core runs. Chats resume from their saved state.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, statSync, watch } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWin = process.platform === "win32";
const tag = "\x1b[36m[studio:watch]\x1b[0m";
const log = (...a) => console.log(tag, ...a);

let studio = null;
let stopping = false;

function killTree(p) {
  if (!p || p.exitCode != null) return;
  if (isWin) spawnSync("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore" });
  else p.kill("SIGTERM");
}

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const w of watchers) w.close();
  killTree(studio);
  process.exit(code);
}

function startStudio() {
  studio = spawn("pnpm", ["--filter", "@silence/studio", "dev"], {
    cwd: root,
    stdio: "inherit",
    shell: isWin,
  });
  const me = studio;
  me.on("exit", (code) => {
    if (me !== studio) return; // an old Studio we killed to restart
    shutdown(code ?? 0);
  });
}

let timer = null;
function scheduleRestart() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    log("core changed -> rebuilding core and restarting Studio");
    killTree(studio);
    startStudio();
  }, 300);
}

// fs.watch on Windows also fires when a file is only *read* (last-access time changes).
// Only act when mtime/size really changed.
const startedAt = Date.now();
const seen = new Map();
function reallyChanged(full) {
  let sig;
  try {
    const st = statSync(full);
    if (st.isDirectory()) return false;
    sig = `${st.mtimeMs}:${st.size}`;
    if (!seen.has(full) && st.mtimeMs < startedAt) {
      seen.set(full, sig); // untouched since we started: first event is just an access
      return false;
    }
  } catch {
    sig = "deleted";
  }
  if (seen.get(full) === sig) return false;
  seen.set(full, sig);
  return true;
}

const watchers = [];
function watchPath(target, filter) {
  if (!existsSync(target)) return;
  watchers.push(
    watch(target, { recursive: true }, (_ev, file) => {
      const name = file ? String(file) : "";
      if (filter(name) && reallyChanged(path.join(target, name))) scheduleRestart();
    }),
  );
}

const isSource = (f) => /\.(ts|ya?ml|json)$/.test(f) && !/\.test\.ts$/.test(f);
watchPath(path.join(root, "packages", "core", "src"), isSource);
watchPath(path.join(root, "packages", "core", "policy"), isSource);

log("starting Studio (electron-vite dev). Edit UI -> HMR; edit packages/core -> core rebuilds + Studio restarts. Ctrl+C to stop.");
startStudio();
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
