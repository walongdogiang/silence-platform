// Upper bound for quitting (T-279). After its `quit` event Electron tears itself down natively: usually
// ~0.2 s, but 2-25 s on a busy machine, with the window gone and the process (and the single-Studio lock)
// still there. No JS of ours runs then, worker threads included, so the bound lives in a small process of
// its own: it goes away with Studio, and ends Studio only when the deadline passes.
import { spawn } from "node:child_process";
import path from "node:path";

/** Quitting, from the first `will-quit` until the process is ended for it. */
export const QUIT_LIMIT_MS = 6_000;
/** Part of it the core gets to stop the running chats; the rest is for Electron to write and end. */
export const CORE_STOP_MS = 3_000;

/**
 * Runs with `node -e`: argv = pid, image name, deadline (ms since epoch). Self-contained, no imports of ours.
 * On Windows the image name is checked together with the pid, so a pid that was given to another
 * program in the meantime is never hit. Tried again while the process is there, for up to a minute.
 */
const GUARD = `
const { execFile } = require("node:child_process");
const [pid, image, deadline] = [Number(process.argv[1]), process.argv[2], Number(process.argv[3])];
const gone = () => { try { process.kill(pid, 0); return false; } catch (e) { return e.code !== "EPERM"; } };
let busy = false;
setInterval(() => {
  if (gone() || Date.now() > deadline + 60000) process.exit(0);
  if (busy || Date.now() < deadline) return;
  if (process.platform !== "win32") { try { process.kill(pid, "SIGKILL"); } catch {} return; }
  busy = true;
  execFile("taskkill", ["/F", "/FI", "PID eq " + pid, "/FI", "IMAGENAME eq " + image], { windowsHide: true, timeout: 10000 }, () => { busy = false; });
}, 100);
`;

/** End process `pid` if it still runs at `deadline`. Best effort: without the guard Studio quits as Electron does. */
export function startQuitGuard(deadline: number, pid = process.pid, exe = process.execPath): void {
  try {
    const guard = spawn(exe, ["-e", GUARD, String(pid), path.basename(exe), String(deadline)], {
      // Not the workspace or a temp folder: a running process keeps its folder from being deleted on Windows.
      cwd: path.dirname(exe),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: "ignore",
      detached: true,
      windowsHide: true,
    });
    guard.on("error", (e) => console.error("[studio] quit guard:", e.message));
    guard.unref();
  } catch (e) {
    console.error("[studio] quit guard:", e instanceof Error ? e.message : String(e));
  }
}
