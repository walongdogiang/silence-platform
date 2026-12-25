// Stands in for `silence-sandbox.exe` in tests (T-280.3): same commands and exit codes, no wall. Runs commands as the
// current user inside `<root>`, so only tests may use it.
//   node fakeSandbox.testkit.mjs --root <dir> <status|stop|clean|run …>
// `<root>/behave.json` changes it: { status, stop: {code, times}, clean: {code}, run: {code, times, match, skip}, answer: {match, text} };
// `<root>/calls.jsonl` is its log.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const [, , , root, what, ...rest] = process.argv;
const dir = (d) => path.join(root, d);
const behaveFile = dir("behave.json");
const behave = existsSync(behaveFile) ? JSON.parse(readFileSync(behaveFile, "utf8")) : {};
const log = (o) => appendFileSync(dir("calls.jsonl"), `${JSON.stringify({ t: Date.now(), ...o })}\n`);
for (const d of ["home", "tmp", "tools", "pids"]) mkdirSync(dir(d), { recursive: true });

if (what === "status") {
  log({ what });
  const s = behave.status ?? { state: "ready", installed_at: 1, tools_missing: [], old_snapshots: [] };
  console.log(JSON.stringify(s));
  process.exit(s.state === "ready" ? 0 : 3);
}
if (what === "stop") {
  log({ what });
  for (const pid of readdirSync(dir("pids"))) {
    if (process.platform === "win32") spawnSync("taskkill", ["/T", "/F", "/PID", pid], { stdio: "ignore" });
    else
      try {
        process.kill(Number(pid), "SIGKILL");
      } catch {
        /* gone */
      }
    rmSync(path.join(dir("pids"), pid), { force: true });
  }
  if (behave.stop?.code && (behave.stop.times ?? 1e9) > 0) {
    writeFileSync(behaveFile, JSON.stringify({ ...behave, stop: { ...behave.stop, times: (behave.stop.times ?? 1e9) - 1 } }));
    console.error("silence-sandbox: something is still running");
    process.exit(behave.stop.code);
  }
  console.log("{}");
  process.exit(0);
}
if (what === "clean") {
  log({ what, job: existsSync(path.join(dir("tmp"), "job")) });
  if (behave.clean?.code) {
    console.error("silence-sandbox: could not delete");
    process.exit(behave.clean.code);
  }
  // What is in them, not the folders: `jobs.check` runs `status` meanwhile, whose mkdir above would make a mkdir here fail (T-311).
  for (const d of ["home", "tmp"]) for (const f of readdirSync(dir(d))) rmSync(path.join(dir(d), f), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  console.log("{}");
  process.exit(0);
}

// run
let [cwd, serve, extra] = [dir("tmp"), false, {}];
let paths = "";
let i = 0;
for (; rest[i] !== "--"; i++) {
  if (rest[i] === "--serve") serve = true;
  else if (rest[i] === "--cwd") cwd = rest[++i];
  else if (rest[i] === "--path") paths = rest[++i];
  else if (rest[i] === "--env") {
    const [k, ...v] = rest[++i].split("=");
    extra[k] = v.join("=");
  } else throw new Error(`unknown option ${rest[i]}`);
}
let command = rest.slice(i + 1);
log({ what, serve, cwd, command, env: extra, launcher: Object.keys(process.env) });
const broken = behave.run;
if (broken?.skip && command.join(" ").includes(broken.match ?? "")) writeFileSync(behaveFile, JSON.stringify({ ...behave, run: { ...broken, skip: broken.skip - 1 } }));
else if (broken && command.join(" ").includes(broken.match ?? "") && (broken.times ?? 1e9) > 0) {
  writeFileSync(behaveFile, JSON.stringify({ ...behave, run: { ...broken, times: (broken.times ?? 1e9) - 1 } }));
  console.error(broken.code === 23526 ? "silence-sandbox: wall: drive E:\\ cannot be closed (no access lists on it): unplug it" : "silence-sandbox: CreateProcessWithLogonW failed");
  process.exit(broken.code);
}
if (behave.answer && command.join(" ").includes(behave.answer.match)) {
  console.log(behave.answer.text);
  process.exit(0);
}
// The AI: a script of the test instead of claude.exe, codex.exe or agy.exe.
const ai = /\b(claude|codex|agy)\.exe$/i.exec(command[0])?.[1].toLowerCase();
if (ai && existsSync(dir(`${ai}.mjs`))) command = [process.execPath, dir(`${ai}.mjs`), ...command.slice(1)];
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH");
const env = { ...process.env, [pathKey]: `${paths};${process.env[pathKey]}`, HOME: dir("home"), USERPROFILE: dir("home"), TEMP: dir("tmp"), TMP: dir("tmp"), ...extra };
const child = spawn(command[0], command.slice(1), { cwd, env, stdio: ["pipe", "inherit", "inherit"], windowsHide: true });
const mark = path.join(dir("pids"), String(child.pid));
writeFileSync(mark, "");
const end = (code) => {
  rmSync(mark, { force: true });
  process.exit(code);
};
child.on("error", (e) => {
  console.error(`silence-sbx-runner: ${e.message}`);
  end(23525);
});
child.on("exit", (code) => end(code ?? 1));
child.stdin.on("error", () => {});
process.stdin.pipe(child.stdin);
if (serve) process.stdin.on("end", () => setTimeout(() => child.kill(), 200));
