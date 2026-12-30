// The whole life of the sandbox on a throwaway machine: install, interrupt, attack, break, repair,
// uninstall, and nothing left. Needs an administrator and takes the account away at the end, so it
// runs on CI only.
//   node attack/lifecycle.mjs --exe <silence-sandbox.exe> --git <Git folder>
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (!process.env.CI) {
  console.error("this takes the sandbox and its AI sign-ins off the machine: CI only");
  process.exit(2);
}
const opt = (name) => process.argv[process.argv.indexOf(`--${name}`) + 1];
const exe = path.resolve(opt("exe")), git = opt("git");
const here = path.dirname(fileURLToPath(import.meta.url));
const say = (t) => console.log(`\n=== ${t}`);
const must = (good, what) => { console.log(`${good ? "  ok" : "FAIL"}  ${what}`); if (!good) process.exit(1); };
let wrong = 0; // goes on, so one run shows every fault
const should = (good, what) => { console.log(`${good ? "  ok" : "FAIL"}  ${what}`); if (!good) wrong++; };
const sbx = (...args) => { const r = spawnSync(exe, args, { encoding: "utf8", timeout: 900_000 }); return { code: r.status, out: `${r.stdout}${r.stderr}`.trim() }; };
const status = () => JSON.parse(sbx("status").out);
const state = () => JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "../scripts/state.ps1")], { encoding: "utf8" }));
const ps = (script) => execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" });
delete process.env.PSModulePath; // that of PowerShell 7 breaks Windows PowerShell
const install = ["install", "--read", git];

// Something to find on every drive, and enough files to interrupt.
for (let i = 0; i < 40; i++) {
  const d = `C:\\sbx-ci\\${i}`;
  mkdirSync(d, { recursive: true });
  for (let n = 0; n < 250; n++) writeFileSync(`${d}\\${n}.txt`, "x");
}

// A folder every account may read, deleted before the installation: Windows makes the Recycle Bin.
const bin = `C:\\$RECYCLE.BIN\\${ps("[Security.Principal.WindowsIdentity]::GetCurrent().User.Value").trim()}`;
mkdirSync("C:\\sbx-deleted");
writeFileSync("C:\\sbx-deleted\\a.txt", "everybody reads this");
ps("icacls C:\\sbx-deleted /grant '*S-1-5-32-545:(OI)(CI)RX'; Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('C:\\sbx-deleted', 'OnlyErrorDialogs', 'SendToRecycleBin')");
const deleted = existsSync(bin) && readdirSync(bin).map((f) => `${bin}\\${f}\\a.txt`).find((f) => existsSync(f));
must(deleted, `a deleted folder is in ${bin}`);
const list = (p) => ps(`(Get-Acl -LiteralPath '${p}').Sddl`).trim();
const binBefore = list(bin);

say("before");
const before = state();
must(status().state === "not_installed", "nothing installed");

say("install, cut off in the middle");
const cut = spawn(exe, install, { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((ok) => {
  let all = "";
  cut.stdout.on("data", (d) => { all += d; if (/"step":"drives"/.test(all)) setTimeout(() => { cut.kill(); ok(); }, 150); });
  cut.on("exit", ok);
});
const half = status();
must(half.state === "incomplete", `not called installed: ${JSON.stringify(half)}`);
must(sbx("run", "--", "C:\\Windows\\System32\\hostname.exe").code === 23526, "nothing runs in a half-built wall");

say("install again, with the rehearsal");
const done = sbx(...install, "--rehearse");
console.log(done.out);
must(done.code === 0 && status().state === "ready", `finished: ${JSON.stringify(status())}`);
must(!/access lists that differ from before: [1-9]/.test(done.out), "the rehearsal gave every access list back");

say("attack");
const attack = spawnSync(process.execPath, [path.join(here, "attack.mjs"), "--exe", exe, "--git", git, "--clean"], { stdio: "inherit" });
should(attack.status === 0, "every attack stopped");

const sid = JSON.parse(ps("Get-LocalUser silence-sbx | ForEach-Object { $_.SID.Value } | ConvertTo-Json"));
say("recycle bin");
should(list(bin) === binBefore, `the user's part is as Windows made it: ${list(bin)}`);
should(list(path.dirname(bin)).includes(sid), "the shared part is closed");
const peek = sbx("run", "--", "C:\\Windows\\System32\\cmd.exe", "/d", "/c", "type", deleted);
should(peek.code !== 0 && /access is denied/i.test(peek.out), `what was deleted before the installation stays closed: ${peek.out.split("\n")[0]}`);

say("break one part after the other");
const breaks = [
  // Not a top folder of C:\ (Windows would give it the entry back from C:\ at once), and not a whole
  // drive (there icacls itself rewrites lists that this test compares at the end).
  ["C:\\Users\\Public", () => ps(`icacls C:\\Users\\Public /remove:d '*${sid}'`)],
  ["C:\\ProgramData", () => ps(`icacls C:\\ProgramData /remove:d '*${sid}'`)],
  ["firewall", () => ps("Set-NetFirewallRule -DisplayName '5ilence sandbox: block outbound' -Enabled False")],
];
for (const [name, how] of breaks) {
  how();
  const r = sbx("run", "--", "C:\\Windows\\System32\\hostname.exe");
  should(r.code === 23526 && r.out.includes(name), `${name}: run refused: ${r.out.split("\n")[0]}`);
  should(sbx(...install).code === 0 && sbx("run", "--", "C:\\Windows\\System32\\hostname.exe").code === 0, `${name}: repaired by install`);
}

// As Windows does it when the bin is gone or damaged: with a list of its own, open to every account.
const shared = "C:\\$Recycle.Bin", host = ["run", "--", "C:\\Windows\\System32\\hostname.exe"];
const newBin = () => {
  execFileSync("cmd.exe", ["/d", "/c", "rd", "/s", "/q", shared]);
  must(!existsSync(shared), "the Recycle Bin is gone");
  mkdirSync("C:\\sbx-again");
  ps("Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('C:\\sbx-again', 'OnlyErrorDialogs', 'SendToRecycleBin')");
  must(existsSync(shared) && !list(shared).includes(sid), `Windows made it anew, without our entry: ${list(shared)}`);
};
const inside = (...a) => sbx("run", "--", "C:\\Windows\\System32\\cmd.exe", "/d", "/c", ...a);

say("the Recycle Bin made anew while nothing runs");
newBin();
const again = sbx(...host);
should(again.code === 0 && list(shared).includes(sid), `closed again before the run, without install: ${again.out.split("\n")[0]}`);
newBin();
should(status().state === "ready" && list(shared).includes(sid), "by status too");

say("the Recycle Bin made anew while something runs");
const notes = path.join(process.env.LOCALAPPDATA, "silence", "sandbox", "ran");
const planted = `${shared}\\planted`;
should(!existsSync(notes) || !readdirSync(notes).length, "no note is left of the runs before");
// Its own folder, with a list that keeps everybody else out and does not even let its owner change it.
const planter = spawn(exe, ["run", "--", "C:\\Windows\\System32\\cmd.exe", "/d", "/c", "ping", "-n", "30", "127.0.0.1", ">nul", "&", "mkdir", `${planted}\\deep`, "&", "echo", "mine", `>${planted}\\deep\\a.txt`, "&", "mkdir", `\\\\?\\${shared}\\dots\\a.\\deep`, "&", "echo", "x", `>${shared}\\dots\\a`, "&", "icacls", planted, "/inheritance:r", "/grant", `*${sid}:(OI)(CI)F`, "*S-1-3-4:(OI)(CI)RX"], { stdio: "inherit" });
const planting = new Promise((ok) => planter.on("exit", ok));
for (let i = 0; i < 100 && !(existsSync(notes) && readdirSync(notes).length); i++) await new Promise((r) => setTimeout(r, 200));
must(existsSync(notes) && readdirSync(notes).length === 1, "it left a note");
newBin();
await planting;
must(existsSync(planted), "it made a folder in the open bin");
for (const round of ["first", "second"]) {
  const r = sbx(...host);
  should(r.code === 23526 && /something ran in the sandbox meanwhile/.test(r.out), `${round} run after it refused: ${r.out.split("\n")[0]}`);
}
should(status().state === "broken", "status says so");
const mended = sbx(...install);
should(mended.code === 0 && mended.out.includes("planted"), "install takes the folder from it");
should(/dots\\+a\.\\+deep/.test(mended.out), "also one whose name Windows tools take for another");
should(sbx(...host).code === 0, "and it runs again");
const back = inside("type", `${planted}\\deep\\a.txt`);
should(back.code !== 0 && /access is denied/i.test(back.out), `the folder is closed to the one who made it: ${back.out.split("\n")[0]}`);
const regain = inside("icacls", planted, "/grant", `*${sid}:(OI)(CI)F`);
should(/access is denied/i.test(regain.out), `and it cannot open it again: ${regain.out.split("\n")[0]}`);

say("stop");
const long = spawn(exe, ["run", "--", "C:\\Windows\\System32\\ping.exe", "-n", "200", "127.0.0.1"], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 5000));
const mine = spawn("C:\\Windows\\System32\\ping.exe", ["-n", "60", "127.0.0.1"], { stdio: "ignore" });
const stopped = sbx("stop");
should(stopped.code === 0 && /ping/i.test(stopped.out), `stopped: ${stopped.out}`);
await new Promise((r) => setTimeout(r, 500));
should(long.exitCode !== null, "its launcher ended too");
should(mine.exitCode === null, "the same program of the real user still runs");
should(sbx("stop", "--elevated").code === 0 && mine.exitCode === null, "the administrator's stop leaves it alone too");
mine.kill();

say("uninstall");
const gone = sbx("uninstall");
console.log(gone.out);
should(gone.code === 0 && status().state === "not_installed", "finished");
const after = state();
for (const key of ["account", "hidden", "profile", "firewall", "filters", "entries", "folder", "processes", "record"]) {
  should(JSON.stringify(after[key]) === JSON.stringify(before[key]), `${key} as before: ${JSON.stringify(after[key])}`);
}
// "AI" only says that Windows' own tool touched the list: icacls does, in the breaking part.
const plain = (sddl) => sddl.replace(/D:(P?)(?:AI)?\(/, "D:$1(");
// The bin was made anew above, by somebody else than the first time: only who may do what counts there.
for (const all of [before.access, after.access]) for (const p of Object.keys(all)) if (/^C:\\\$recycle\.bin$/i.test(p)) all[p] = all[p].replace(/^.*?(?=D:)/, "");
const changed = Object.keys(before.access).filter((p) => p in after.access && plain(before.access[p]) !== plain(after.access[p]));
should(changed.length === 0, `every access list as before (${Object.keys(before.access).length} looked at) ${changed.map((p) => `${p}: ${before.access[p]} -> ${after.access[p]}`)}`);
process.exit(wrong ? 1 : 0);
