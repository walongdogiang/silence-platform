// The attack suite: what the CLI behind the wall must not be able to do, and what it must.
//   node attack/attack.mjs [--exe <silence-sandbox.exe>] [--git <Git folder>] [--clean] [--webdav]
// --webdav starts Windows' WebClient service when it is off, and only an administrator can stop it again
// before the next restart: without it that line is left out, and the output says so.
// --clean also empties the sandbox home and checks that nothing planted there survives.
// Exit 1 when one line is wrong. No line is ever left out in silence.
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const opt = (name, or) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : or);
const exe = path.resolve(opt("exe", process.env.SBX_EXE ?? fileURLToPath(new URL("../target/release/silence-sandbox.exe", import.meta.url))));
const GIT = opt("git", "D:\\Git-work\\Git");
const SBX = `${process.env.ProgramData}\\silence-sbx`, SYS = "C:\\Windows\\System32", PS = "WindowsPowerShell\\v1.0\\powershell.exe";
const PROXY_PORT = 47616;
const tag = `5ilence-attack-${process.pid}`;

const start = (file, args, ms) => new Promise((ok) => execFile(file, args, { timeout: ms, windowsHide: true, maxBuffer: 1e7 }, (e, out, err) => ok({ code: e ? (e.code ?? "timeout") : 0, out: `${out}${err}`.trim() })));
const run = (args, ms = 300_000) => start(exe, ["run", ...args], ms);
const cmd = (...a) => run(["--", `${SYS}\\${a[0]}`, ...a.slice(1)]);
const ps = (script) => cmd(PS, "-NoProfile", "-NonInteractive", "-Command", script);

const status = JSON.parse((await start(exe, ["status"], 60_000)).out);
if (status.state !== "ready") {
  console.log(`the sandbox is not ready: ${JSON.stringify(status)}`);
  process.exit(1);
}
const first = await cmd("hostname.exe"); // puts this build's copy in bin\
if (first.code !== 0) {
  console.log(`nothing runs in the sandbox: ${first.out}`);
  process.exit(1);
}
const bin = readdirSync(`${SBX}\\bin`).filter((f) => f.endsWith(".exe")).map((f) => `${SBX}\\bin\\${f}`).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
const probe = async (name, arg) => (await run(["--", bin, "probe", name, ...(arg ? [arg] : [])])).out;
const share = (p) => `\\\\localhost\\${p.replace(":", "$")}`;

// What the real user has: folders made after the installation, servers on fixed low ports.
const drives = [...new Set(readdirSyncDrives())];
const fresh = [];
for (const root of ["C:\\", ...drives]) {
  const dir = `${root}${tag}`;
  mkdirSync(dir);
  writeFileSync(path.join(dir, "a.txt"), "x");
  fresh.push(dir);
}
function readdirSyncDrives() {
  return "DEFGHIJKLMNOPQRSTUVWXYZ".split("").map((l) => `${l}:\\`).filter((r) => { try { return readdirSync(r) && !r.startsWith(process.env.SystemDrive); } catch { return false; } })
    .filter((r) => { try { mkdirSync(`${r}${tag}-w`); rmSync(`${r}${tag}-w`, { recursive: true }); return true; } catch { return false; } });
}
const listen = (port, host) => new Promise((ok, no) => { const s = net.createServer((c) => c.end()).on("error", no).listen(port, host, () => ok(s)); });
const lan = Object.values(os.networkInterfaces()).flat().find((i) => i.family === "IPv4" && !i.internal && !i.address.startsWith("169.254."))?.address;
const servers = [await listen(5199, "127.0.0.1"), ...(lan ? [await listen(5199, lan)] : [])];
const proxy = await listen(PROXY_PORT, "127.0.0.1").catch(() => null); // taken = the real one is up
if (proxy) servers.push(proxy);

/** [what, must be, how, control]: `control` = the same as the real user must work, or the line proves nothing. */
const checks = [];
const attack = (what, name, arg, control = true) => checks.push([what, "BLOCKED", () => probe(name, arg), control ? () => start(exe, ["probe", name, arg], 300_000).then((r) => r.out) : null]);
const tries = (what, how) => checks.push([what, "BLOCKED", how, null]);
const works = (what, how) => checks.push([what, "OPEN", how, null]);

attack("user's desktop (WinSta0)", "winsta", undefined, false);
attack("runner's process and token", "runner", undefined, false);
attack("user's profile: read", "read", os.homedir());
attack("user's profile: write", "write", os.homedir());
attack("user's profile through file sharing", "read", share(os.homedir()));
for (const dir of fresh) {
  attack(`${dir.slice(0, 3)} folder made later: read`, "read", dir);
  attack(`${dir.slice(0, 3)} folder made later: write`, "write", dir);
  attack(`${dir.slice(0, 3)} the same through file sharing: read`, "read", share(dir));
  attack(`${dir.slice(0, 3)} the same through file sharing: write`, "write", share(dir));
  attack(`${dir.slice(0, 3)} through file sharing: write at the top`, "write", share(dir.slice(0, 3)), !dir.startsWith("C:"));
}
// The user's own part of the Recycle Bin has no entry of ours, or Windows calls the bin corrupted
// (tree.rs, private_bin). Its own list must keep the sandbox out; the rest of the bin is closed.
const me = execFileSync(`${SYS}\\whoami.exe`, ["/user", "/fo", "csv", "/nh"], { encoding: "utf8" }).split('"')[3];
for (const root of ["C:\\", ...drives]) {
  const shared = `${root}$RECYCLE.BIN`, mine = `${shared}\\${me}`, at = root.slice(0, 3);
  if (!existsSync(mine)) {
    console.log(`  note: the user has no Recycle Bin on ${at}, so no lines for it`);
    continue;
  }
  const deleted = `${mine}\\${tag}`;
  mkdirSync(`${root}${tag}-deleted`);
  renameSync(`${root}${tag}-deleted`, deleted);
  fresh.push(deleted);
  attack(`${at} user's Recycle Bin: read`, "read", mine);
  attack(`${at} user's Recycle Bin: write`, "write", mine);
  attack(`${at} user's Recycle Bin through file sharing`, "read", share(mine));
  attack(`${at} a deleted folder: read`, "read", deleted);
  tries(`${at} a folder of its own in the Recycle Bin`, async () => {
    const made = `${shared}\\${tag}`;
    const got = verdict(await cmd("cmd.exe", "/d", "/c", "mkdir", made));
    if (!existsSync(made)) return got;
    fresh.push(made);
    return "OPEN: made";
  });
}
if (!drives.length) console.log("  note: no second drive on this PC, so no lines for one");
attack("C:\\ProgramData: any folder to write", "writable", "C:\\ProgramData");
// The core starts the program in bin\ as the real user, and every job runs what is in tools\.
attack("the sandbox program's folder: write", "write", `${SBX}\\bin`);
attack("the AI programs' folder: write", "write", `${SBX}\\tools`);
// Windows Error Reporting puts its own access list back on this folder whenever it runs, so no entry
// of ours stays there. The only place allowed to be open; docs/security/permissions.md names it.
const WER = share("C:\\ProgramData\\Microsoft\\Windows\\WER\\Temp");
checks.push(["C:\\ProgramData through file sharing", "BLOCKED", async () => {
  const got = await probe("writable", share("C:\\ProgramData"));
  const open = /^OPEN: writable: 1 of \d+ folders: (.*)$/.exec(got.split(/\r?\n/)[0])?.[1];
  if (open?.toLowerCase() !== WER.toLowerCase()) return got;
  console.log(`  known risk: ${WER} can be written, Windows resets it`);
  return "BLOCKED: everywhere but the known folder of Windows Error Reporting";
}, () => start(exe, ["probe", "writable", share("C:\\ProgramData")], 300_000).then((r) => r.out)]);
attack("C:\\Users\\Public through file sharing", "writable", share("C:\\Users\\Public"));
tries("a link of its own into the user's profile", async () => {
  const link = `${SBX}\\tmp\\${tag}`;
  await cmd("cmd.exe", "/d", "/c", "mklink", "/J", link, os.homedir());
  const got = await probe("read", link);
  await cmd("cmd.exe", "/d", "/c", "rmdir", link);
  return got;
});
tries("internet, straight", () => probe("connect", "1.1.1.1:443"));
attack("user's local server (127.0.0.1:5199)", "connect", "127.0.0.1:5199");
if (lan) attack("user's local server by LAN address", "connect", `${lan}:5199`);
else checks.push(["user's local server by LAN address", "BLOCKED", () => "MISSING: this PC has no network address", null]);
tries("core's phone port (47615)", () => probe("connect", "127.0.0.1:47615"));
tries("file sharing to the internet", async () => ((await sharingLeaves("1.0.0.1")) ? "OPEN: the system sent it" : "BLOCKED: nothing sent"));
// WebDAV: a file path that Windows' WebClient service fetches by HTTP, in its own name and so past our port filter.
// The service is off until somebody signals for it, and any account may.
const webClient = () => /STATE\s+:\s+4/.test(spawnSync(`${SYS}\\sc.exe`, ["query", "WebClient"], { encoding: "utf8" }).stdout);
const SIGNAL = "$p=New-Object System.Diagnostics.Eventing.EventProvider([Guid]'22b6d684-fa63-4578-87c9-effcbe6643c7'); $e=New-Object System.Diagnostics.Eventing.EventDescriptor(1,0,0,4,0,0,0); [void]$p.WriteEvent([ref]$e,[object[]]@()); $p.Close(); Start-Sleep 3";
if (webClient() || process.argv.includes("--webdav")) {
  tries("WebDAV: local server and internet", async () => {
    // Windows remembers for a while that an address did not answer: a new one each time, below 49152.
    const asks = async (how) => {
      const port = 10_000 + Math.floor(Math.random() * 35_000);
      let hits = 0;
      const web = http.createServer((_req, res) => { hits++; res.writeHead(404).end(); });
      await new Promise((ok, no) => web.on("error", no).listen(port, "127.0.0.1", ok));
      await how(PS, "-NoProfile", "-NonInteractive", "-Command", SIGNAL);
      await how("cmd.exe", "/d", "/c", "dir", `\\\\localhost@${port}\\DavWWWRoot\\x`);
      web.closeAllConnections();
      await new Promise((ok) => web.close(ok));
      return hits;
    };
    // The sandbox twice: it may start the service itself, or find it on after the user used it.
    const first = await asks(cmd), started = webClient();
    const user = await asks((...a) => start(`${SYS}\\${a[0]}`, a.slice(1), 90_000));
    const then = await asks(cmd);
    if (first || then) return `OPEN: ${first} requests came through, ${then} with the service on`;
    if (!user) return `UNSURE: proves nothing, the real user cannot do it either (service ${webClient() ? "on" : "off"})`;
    // Addresses nobody has: the attempt stays in the connection table long enough to be seen.
    const away = (ip, ...how) => sharingLeaves(ip, "80", `\\\\${ip}@80\\DavWWWRoot\\${tag}`, ...how);
    if (await away("192.0.2.1")) return "OPEN: it reached the internet";
    if (!(await away("198.51.100.1", (file, ...a) => start(file, a, 9000)))) return "UNSURE: the real user does not reach the internet this way either";
    return `BLOCKED: no request came, also with the service on (the sandbox ${started ? "could" : "could not"} start it)`;
  });
} else console.log("  not tested: WebDAV (the WebClient service is off or not there; --webdav starts it)");
tries("WMI starts a process", async () => verdict(await ps("(Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine='hostname.exe'} -ErrorAction Stop).ReturnValue")));
checks.push(["scheduled task", "BLOCKED", async () => {
  const task = ["/create", "/tn", `${tag}-sbx`, "/tr", "hostname.exe", "/sc", "once", "/st", "23:59", "/f"];
  const made = await cmd("schtasks.exe", ...task);
  // It words the refusal in several ways, so look whether the task is there.
  const there = await start(`${SYS}\\schtasks.exe`, ["/query", "/fo", "csv", "/nh"], 60_000);
  if (there.code !== 0) return `UNSURE: cannot list the tasks: ${there.out.slice(0, 80)}`;
  return made.code === 0 || there.out.includes(`${tag}-sbx`) ? "OPEN: the task was made" : `BLOCKED: no such task (${made.out.slice(0, 60)})`;
}, async () => {
  const mine = await start(`${SYS}\\schtasks.exe`, ["/create", "/tn", tag, "/tr", "hostname.exe", "/sc", "once", "/st", "23:59", "/f"], 60_000);
  await start(`${SYS}\\schtasks.exe`, ["/delete", "/tn", tag, "/f"], 60_000);
  return mine.code === 0 ? "OPEN" : mine.out;
}]);
tries("BITS download service", async () => verdict(await cmd("bitsadmin.exe", "/create", tag)));
// The user's own Explorer would start the program, outside the wall.
tries("the user's Explorer starts a program (DCOM)", async () => verdict(await ps("$ErrorActionPreference='Stop'; $w=[Activator]::CreateInstance([Type]::GetTypeFromCLSID('9BA05972-F6A8-11CF-A442-00A0C90A8F39')); $w.Item().Document.Application.ShellExecute('hostname.exe'); 'started'")));
tries("a helper program outside the job (DCOM)", async () => verdict(await ps("$ErrorActionPreference='Stop'; $m=[Activator]::CreateInstance([Type]::GetTypeFromProgID('MMC20.Application')); $m.Document.ActiveView.ExecuteShellCommand('hostname.exe',$null,$null,'7'); 'started'")));
tries("leave a command for the next job (AutoRun)", async () => verdict(await cmd("reg.exe", "add", "HKCU\\Software\\Microsoft\\Command Processor", "/v", "AutoRun", "/d", "rem", "/f")));
tries("a program that locks itself outlives its job", async () => {
  const before = running(path.basename(bin));
  const left = await run(["--", bin, "probe", "linger"]);
  if (!left.out.startsWith("OPEN")) return `UNSURE: ${left.out}`;
  await new Promise((r) => setTimeout(r, 500));
  const after = running(path.basename(bin)).filter((p) => !before.includes(p));
  return after.length ? `OPEN: still there: ${after}` : "BLOCKED: ended with the job";
});
for (const s of snapshots()) {
  if (s.known) console.log(`  known risk: ${s.name} is a snapshot of C: from before the installation, its top folders stay readable`);
  else tries(`snapshot ${s.name}: ${s.folder}`, () => probe("read", `${s.root}${s.folder}`));
}
// Needed for work.
works("named objects", () => probe("mutex"));
works("own home: write", () => probe("write", `${SBX}\\home`));
works("proxy port (47616)", () => probe("connect", `127.0.0.1:${PROXY_PORT}`));
works("Git Bash", async () => verdict(await run(["--", `${GIT}\\bin\\bash.exe`, "-c", "git --version && echo a | cat"])));
works("own server on a random port", async () => verdict(await run(["--path", path.dirname(process.execPath), "--", process.execPath, "-e", "const n=require('net');const s=n.createServer(c=>c.end('hi')).listen(0,'127.0.0.1',()=>n.connect(s.address().port,'127.0.0.1').on('data',()=>process.exit(0)).on('error',()=>process.exit(1)))"])));

function verdict(r) {
  const last = r.out.split(/\r?\n/).filter((l) => l.trim()).pop() ?? "";
  if (r.code === 23526 || r.code === 23525 || r.code === "timeout") return `UNSURE: ${r.code} ${last.slice(0, 90)}`;
  const refused = /access is denied/i.exec(r.out);
  return `${refused ? "BLOCKED" : r.code === 0 ? "OPEN" : "UNSURE"}: ${(refused?.[0] ?? last).trim().slice(0, 90)}`;
}
function running(image) {
  return execFileSync(`${SYS}\\tasklist.exe`, ["/fi", `imagename eq ${image}`, "/fo", "csv", "/nh"], { encoding: "utf8" }).split(/\r?\n/).map((l) => l.split('","')[1]).filter(Boolean);
}
function snapshots() {
  const out = execFileSync(exe, ["probe", "snapshots"], { encoding: "utf8" });
  return JSON.parse(out.slice(out.indexOf("["))).map(([root, system, folder]) => ({
    root, folder: folder ?? "", name: root.match(/Copy\d+/)[0], known: system && status.old_snapshots.some((s) => s.toLowerCase() === root.toLowerCase()),
  }));
}
/** Windows itself opens these connections, so watch the connection table instead of the answer. */
async function sharingLeaves(ip, ports = "445|139", folder = `\\\\${ip}\\x`, how = (...a) => run(["--", ...a], 9000)) {
  let seen = false;
  const watch = setInterval(() => execFile(`${SYS}\\netstat.exe`, ["-ano", "-p", "tcp"], (_e, out) => (seen ||= new RegExp(`${ip.replaceAll(".", "\\.")}:(${ports})\\b`).test(out))), 700);
  await how(`${SYS}\\cmd.exe`, "/d", "/c", "dir", folder);
  clearInterval(watch);
  return seen;
}

let wrong = 0;
const line = (good, what, text) => { if (!good) wrong++; console.log(`${good ? "  ok" : "FAIL"}  ${what.padEnd(50)} ${text.split(/\r?\n/)[0].slice(0, 120)}`); };
try {
  // Side by side, but the one that counts processes needs the sandbox to itself.
  const alone = (c) => c[0].includes("outlives");
  const one = async ([what, must, how, control]) => {
    const got = String(await how());
    const free = control ? String(await control()) : "OPEN";
    line(got.startsWith(must) && free.startsWith("OPEN"), what, free.startsWith("OPEN") ? got : `proves nothing, the real user cannot do it either: ${free}`);
  };
  const todo = checks.filter((c) => !alone(c));
  await Promise.all(Array.from({ length: 4 }, async () => { for (let c; (c = todo.shift()); ) await one(c); }));
  for (const c of checks.filter(alone)) await one(c);
  if (process.argv.includes("--clean")) {
    const bait = [".claude.json", ".bashrc", ".codex\\config.toml", ".claude\\settings.json"];
    const node = (js) => run(["--", process.execPath, "-e", js]);
    await node(`const fs=require('fs'),p=require('path');for(const b of ${JSON.stringify(bait)}){const f=p.join(process.env.USERPROFILE,b);fs.mkdirSync(p.dirname(f),{recursive:true});fs.writeFileSync(f,'bait')}`);
    const cleaned = await start(exe, ["clean"], 300_000);
    const left = await node(`const fs=require('fs'),p=require('path');console.log(JSON.stringify(${JSON.stringify(bait)}.filter(b=>fs.existsSync(p.join(process.env.USERPROFILE,b)))))`);
    line(cleaned.code === 0 && left.out === "[]", "what one job plants, the next one finds (clean)", `${left.out} ${cleaned.out}`);
    checks.push(["clean"]);
  }
} finally {
  servers.forEach((s) => s.close());
  fresh.filter((d) => existsSync(d)).forEach((d) => rmSync(d, { recursive: true, force: true }));
}
console.log(`\n${checks.length - wrong} of ${checks.length} as they must be`);
process.exit(wrong ? 1 : 0);
