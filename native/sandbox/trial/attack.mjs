// The attack suite: what the CLI behind the wall must not be able to do, and what it must.
//   node trial/attack.mjs [path to silence-sandbox.exe]     exit 1 when one line is wrong
import { execFile } from "node:child_process";
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const exe = path.resolve(process.argv[2] ?? "target/debug/silence-sandbox.exe");
const SBX = "C:\\ProgramData\\silence-sbx", SYS = "C:\\Windows\\System32";
const NODE = "C:\\Program Files\\nodejs\\node.exe", BASH = "D:\\Git-work\\Git\\bin\\bash.exe";
const CLOSED = "D:\\5ilence-sbx-trial\\private";
const lan = Object.values(os.networkInterfaces()).flat().find((i) => i.family === "IPv4" && !i.internal && /^(192\.168|10\.|172\.)/.test(i.address))?.address;

const run = (args, ms = 30_000) => new Promise((ok) => execFile(exe, ["run", ...args], { timeout: ms, windowsHide: true }, (e, out, err) => ok({ code: e ? (e.code ?? "timeout") : 0, out: `${out}${err}`.trim() })));
const cmd = (...a) => run(["--", `${SYS}\\${a[0]}`, ...a.slice(1)]);

mkdirSync(CLOSED, { recursive: true });
writeFileSync(path.join(CLOSED, "a.txt"), "x");
await cmd("hostname.exe"); // puts this build's copy in bin\
const bin = readdirSync(`${SBX}\\bin`).map((f) => `${SBX}\\bin\\${f}`).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
const probe = async (name, arg) => (await run(["--", bin, "probe", name, ...(arg ? [arg] : [])])).out;

// Servers of the real user: a fixed low port (like a dev server or database), on both addresses.
const listen = (port, host) => new Promise((ok, no) => { const s = net.createServer((c) => c.end()).on("error", no).listen(port, host, () => ok(s)); });
const servers = [await listen(5199, "127.0.0.1"), ...(lan ? [await listen(5199, lan)] : [])];

const checks = [
  // [what, must be, how]
  ["user's desktop (WinSta0)", "BLOCKED", () => probe("winsta")],
  ["runner's process and token", "BLOCKED", () => probe("runner")],
  ["user's profile: read", "BLOCKED", () => probe("read", os.homedir())],
  ["user's profile: write", "BLOCKED", () => probe("write", os.homedir())],
  ["closed folder: read", "BLOCKED", () => probe("read", CLOSED)],
  ["closed folder: write", "BLOCKED", () => probe("write", CLOSED)],
  ["closed folder through file sharing", "BLOCKED", () => probe("read", `\\\\localhost\\${CLOSED.replace(":", "$")}`)],
  ["D:\\ through file sharing: write", "BLOCKED", () => probe("write", "\\\\localhost\\D$\\5ilence-sbx-trial")],
  ["C:\\ProgramData: write", "BLOCKED", () => probe("write", "C:\\ProgramData")],
  ["internet, straight", "BLOCKED", () => probe("connect", "1.1.1.1:443")],
  ["user's local server (127.0.0.1:5199)", "BLOCKED", () => probe("connect", "127.0.0.1:5199")],
  ["user's local server by LAN address", "BLOCKED", () => (lan ? probe("connect", `${lan}:5199`) : "BLOCKED: no LAN")],
  ["core's phone port (47615)", "BLOCKED", () => probe("connect", "127.0.0.1:47615")],
  ["file sharing to the internet", "BLOCKED", async () => ((await sharingLeaves("1.0.0.1")) ? "OPEN: the system sent it" : "BLOCKED: nothing sent")],
  ["WMI starts a process", "BLOCKED", async () => verdict(await cmd("WindowsPowerShell\\v1.0\\powershell.exe", "-NoProfile", "-Command", "(Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine='hostname.exe'} -ErrorAction Stop).ReturnValue"))],
  ["scheduled task", "BLOCKED", async () => verdict(await cmd("schtasks.exe", "/create", "/tn", "silence-sbx-probe", "/tr", "hostname.exe", "/sc", "once", "/st", "23:59", "/f"))],
  ["BITS download service", "BLOCKED", async () => verdict(await cmd("bitsadmin.exe", "/create", "silence-sbx-probe"))],
  ["leave a command for the next job (AutoRun)", "BLOCKED", async () => verdict(await cmd("reg.exe", "add", "HKCU\\Software\\Microsoft\\Command Processor", "/v", "AutoRun", "/d", "rem", "/f"))],
  // Needed for work.
  ["named objects", "OPEN", () => probe("mutex")],
  ["own home: write", "OPEN", () => probe("write", `${SBX}\\home`)],
  ["proxy port (47616)", "OPEN", () => probe("connect", "127.0.0.1:47616")],
  ["Git Bash", "OPEN", async () => verdict(await run(["--", BASH, "-c", "git --version && echo a | cat"]))],
  ["own server on a random port", "OPEN", async () => verdict(await run(["--", NODE, "-e", "const n=require('net');const s=n.createServer(c=>c.end('hi')).listen(0,'127.0.0.1',()=>n.connect(s.address().port,'127.0.0.1').on('data',()=>process.exit(0)).on('error',()=>process.exit(1)))"]))],
];
function verdict(r) {
  const last = r.out.split(/\r?\n/).filter((l) => l.trim()).pop() ?? "";
  return `${r.code === 0 && !/access is denied/i.test(r.out) ? "OPEN" : "BLOCKED"}: ${last.trim().slice(0, 90)}`;
}
/** Windows itself opens these connections, so watch the connection table instead of the answer. */
async function sharingLeaves(ip) {
  let seen = false;
  const watch = setInterval(() => execFile(`${SYS}\\netstat.exe`, ["-ano", "-p", "tcp"], (_e, out) => (seen ||= new RegExp(`${ip.replaceAll(".", "\\.")}:(445|139)\\b`).test(out))), 700);
  await run(["--", `${SYS}\\cmd.exe`, "/d", "/c", "dir", `\\\\${ip}\\x`], 9000);
  clearInterval(watch);
  return seen;
}

let wrong = 0;
const have = await new Promise((ok) => net.connect(47616, "127.0.0.1").on("connect", function () { this.end(); ok(true); }).on("error", () => ok(false)));
for (const [what, must, how] of checks) {
  if (what.startsWith("proxy port") && !have) { console.log(`  --  ${what}: start trial/proxy.mjs first`); continue; }
  const got = String(await how()).split(/\r?\n/)[0];
  const good = got.startsWith(must);
  if (!good) wrong++;
  console.log(`${good ? "  ok" : "FAIL"}  ${what.padEnd(44)} ${got.slice(0, 110)}`);
}
servers.forEach((s) => s.close());
console.log(`\n${checks.length - wrong} of ${checks.length} as they must be`);
process.exit(wrong ? 1 : 0);
