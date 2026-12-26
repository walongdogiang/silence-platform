// Stands in for `silence-sandbox.exe` in tests (T-280.3): same commands and exit codes, no wall. Runs commands as the
// current user inside `<root>`, so only tests may use it.
//   node fakeSandbox.testkit.mjs --root <dir> <status|stop|clean|install|run …>
// `<root>/behave.json` changes it: { status, stop: {code, times}, clean: {code}, run: {code, times, match, skip}, answer: {match, text},
// install: {events, until, code, stderr, ready} }; `<root>/signed-out` = Claude says it is not signed in;
// `<root>/calls.jsonl` is its log, `<root>/pids` has one file for each command that runs.
//
// The real one holds its commands in a job object: all of them end with it, whoever ends it. Here a second process, the keeper,
// does that. It started the command, so it can end it without a number from a file: Windows gives a number out again within
// seconds, and `taskkill` then ends the git of another test, which fails without a word (T-324). The keeper is `detached`
// because node ends its other children with itself, and only those: what a bash had started went on.
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [, , , root, what, ...rest] = process.argv;
const dir = (d) => path.join(root, d);
const behaveFile = dir("behave.json");
const behave = existsSync(behaveFile) ? JSON.parse(readFileSync(behaveFile, "utf8")) : {};
const log = (o) => appendFileSync(dir("calls.jsonl"), `${JSON.stringify({ t: Date.now(), ...o })}\n`);
for (const d of ["home", "tmp", "tools", "pids"]) mkdirSync(dir(d), { recursive: true });
/** Where the keeper of a command listens: whoever connects ends the command, and the line closes when it is gone. */
const lineOf = (id) => (process.platform === "win32" ? `\\\\.\\pipe\\fake-sandbox-${id}` : dir(id));

// Like the real one: whatever starts something as the sandbox account puts the program into `bin` first; `install` and `status` do not.
if (["run", "stop", "clean"].includes(what)) {
  mkdirSync(dir("bin"), { recursive: true });
  writeFileSync(path.join(dir("bin"), "silence-sandbox-1-1.exe"), "x");
}
if (what === "status") {
  log({ what });
  const s = behave.status ?? { state: "ready", installed_at: 1, tools_missing: [], old_snapshots: [] };
  console.log(JSON.stringify(s));
  process.exit(s.state === "ready" ? 0 : 3);
}
if (what === "stop") {
  log({ what });
  const end = (id) => new Promise((gone) => net.connect(lineOf(id)).on("error", () => gone(false)).on("close", (failed) => gone(!failed)).resume());
  for (const id of readdirSync(dir("pids"))) {
    const mark = path.join(dir("pids"), id);
    // Nobody there: its keeper has just ended, or is still starting. The file goes with it either way.
    for (const until = Date.now() + 5000; existsSync(mark) && !(await end(id)) && Date.now() < until; ) await new Promise((r) => setTimeout(r, 25));
    rmSync(mark, { force: true });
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
if (what === "install") {
  log({ what, args: rest });
  const i = behave.install ?? { events: [{ event: "step", step: "account" }, { event: "done", seconds: 1 }], ready: true };
  for (const e of i.events ?? []) console.log(JSON.stringify(e));
  // It works on until the test says so.
  while (i.until && !existsSync(dir(i.until))) await new Promise((r) => setTimeout(r, 25));
  if (i.stderr) console.error(i.stderr);
  if (i.ready) writeFileSync(behaveFile, JSON.stringify({ ...behave, status: undefined }));
  process.exit(i.code ?? 0);
}
if (what === "keep") await keep(rest[0]);
else run();

/** Run the command a launcher sends and end it with that launcher. */
async function keep(id) {
  let child;
  const leave = (code) => {
    rmSync(path.join(dir("pids"), id), { force: true });
    process.exit(code);
  };
  const end = () => {
    if (!child) leave(1);
    // Not seen to end, so still held here: its number cannot be another's yet. `/T` looks at who started whom, and when.
    if (child.exitCode !== null || child.signalCode !== null) return;
    if (process.platform === "win32") spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore", windowsHide: true });
    child.kill("SIGKILL");
  };
  // Its input closes with the launcher, and most commands end by that: a moment for them saves a process.
  process.on("disconnect", () => (child ? setTimeout(end, 200) : leave(1)));
  if (!process.connected) leave(1); // the launcher went while this file was still being loaded: nothing says so any more
  const told = new Promise((r) => process.once("message", r));
  const failed = (e) => {
    console.error(`silence-sbx-runner: ${e.message}`);
    leave(23525);
  };
  const line = net.createServer(end).on("error", failed);
  await new Promise((r) => line.listen(lineOf(id), r));
  const { command, cwd, serve, script } = await told;
  // `stop` did not wait any longer, or the launcher is gone.
  if (!process.connected || !existsSync(path.join(dir("pids"), id))) leave(1);
  if (script) {
    // The AI of a test is node like this process: in here it needs none of its own, and ends with it.
    process.on("exit", () => rmSync(path.join(dir("pids"), id), { force: true }));
    process.channel.unref();
    line.unref();
    process.argv.splice(1, Infinity, script, ...command.slice(1));
    process.chdir(cwd);
    if (serve) process.stdin.on("end", () => setTimeout(end, 200).unref());
    await import(pathToFileURL(script).href);
    return;
  }
  child = spawn(command[0], command.slice(1), { cwd, stdio: ["pipe", "inherit", "inherit"], windowsHide: true });
  child.on("error", failed);
  child.on("exit", (code) => leave(code ?? 1));
  child.stdin.on("error", () => {});
  process.stdin.pipe(child.stdin);
  if (serve) process.stdin.on("end", () => setTimeout(end, 200));
}

function run() {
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
  if (/\bclaude\.exe$/i.test(command[0]) && command[1] === "auth" && command[2] === "status") {
    const loggedIn = !existsSync(dir("signed-out"));
    console.log(JSON.stringify({ loggedIn }));
    process.exit(loggedIn ? 0 : 1);
  }
  if (behave.answer && command.join(" ").includes(behave.answer.match)) {
    console.log(behave.answer.text);
    process.exit(0);
  }
  // The AI: a script of the test instead of claude.exe, codex.exe or agy.exe.
  const ai = /\b(claude|codex|agy)\.exe$/i.exec(command[0])?.[1].toLowerCase();
  const script = ai && existsSync(dir(`${ai}.mjs`)) ? dir(`${ai}.mjs`) : undefined;
  // PowerShell reads every module of the PC to find a command, unless it has its notes about them. It looks for those in the home,
  // which is empty here. On the CI machine, which has the modules of Azure and AWS, that took 20 s (T-291).
  const notes = existsSync(dir("ps-notes")) ? readFileSync(dir("ps-notes"), "utf8") : path.join(process.env.LOCALAPPDATA ?? "", "Microsoft", "Windows", "PowerShell", "ModuleAnalysisCache");
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH");
  const env = { ...process.env, [pathKey]: `${paths};${process.env[pathKey]}`, HOME: dir("home"), USERPROFILE: dir("home"), TEMP: dir("tmp"), TMP: dir("tmp"), PSModuleAnalysisCachePath: notes, ...extra };
  const id = randomUUID();
  writeFileSync(path.join(dir("pids"), id), "");
  const keeper = spawn(process.execPath, [process.argv[1], "--root", root, "keep", id], { env, stdio: ["inherit", "inherit", "inherit", "ipc"], detached: true, windowsHide: true });
  keeper.on("exit", (code) => process.exit(code ?? 1));
  keeper.send({ command, cwd, serve, script });
}
