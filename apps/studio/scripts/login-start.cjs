// Started by Windows at sign-in when "Start with Windows" is on (T-349, src/main/startup.ts). Electron runs this file, not
// node, because a node.exe would show a console window. It does what `pnpm studio` does, hidden, and starts the Studio again
// when it ends by itself; after Quit it ends too. Log: %TEMP%\5ilence-login-start\login-start.log.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

/** Waits before the Studio is started again, and how long it must have run for the count to begin anew. */
const WAITS_MS = [10_000, 60_000, 5 * 60_000];
const RAN_WELL_MS = 10 * 60_000;

/**
 * Start `run` and start it again when it ends by itself. `run()` resolves when the Studio has ended: `true` = on purpose.
 * Resolves with how it ended for good.
 */
async function keepRunning({ run, wait, now, log }) {
  let tries = 0;
  for (;;) {
    const at = now();
    if (await run()) return "quit";
    if (now() - at >= RAN_WELL_MS) tries = 0;
    if (tries >= WAITS_MS.length) {
      log("it keeps ending by itself; giving up until the next sign-in");
      return "gave up";
    }
    const ms = WAITS_MS[tries++];
    log(`the Studio ended by itself; starting it again in ${ms / 1000} s`);
    await wait(ms);
  }
}

function main() {
  const { app } = require("electron");
  const root = path.resolve(__dirname, "../../..");
  const dir = path.join(os.tmpdir(), "5ilence-login-start");
  fs.mkdirSync(dir, { recursive: true });
  // Its own profile: it must not hold the one of the Studio it starts.
  app.setPath("userData", path.join(dir, "profile"));
  if (!app.requestSingleInstanceLock()) return app.quit();
  const out = fs.openSync(path.join(dir, "login-start.log"), "w");
  const log = (text) => fs.writeSync(out, `[login-start] ${new Date().toISOString()} ${text}\n`);
  const mark = path.join(dir, "quit");
  const run = () =>
    new Promise((resolve) => {
      fs.rmSync(mark, { force: true });
      log("starting the Studio");
      const env = { ...process.env, SILENCE_START_HIDDEN: "1", SILENCE_QUIT_MARK: mark };
      let over = false;
      const ended = (code) => {
        if (over) return;
        over = true;
        log(`the Studio ended (${code})`);
        // 0: also a second Studio that found one running and brought it up.
        resolve(code === 0 || fs.existsSync(mark));
      };
      const p = spawn("pnpm", ["--filter", "@silence/studio", "dev"], { cwd: root, env, shell: true, windowsHide: true, stdio: ["ignore", out, out] });
      p.on("error", (e) => ended(e.message));
      p.on("exit", ended);
    });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  app.on("window-all-closed", () => {});
  void app
    .whenReady()
    .then(() => keepRunning({ run, wait, now: Date.now, log }))
    .catch((e) => log(String(e)))
    .finally(() => app.quit());
}

module.exports = { keepRunning, WAITS_MS };
if (process.versions.electron && process.type === "browser") main();
