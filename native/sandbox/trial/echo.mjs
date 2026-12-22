// Two-way traffic with a program behind the wall for N seconds: every line must come back.
import { spawn } from "node:child_process";
const [exe, seconds = "600"] = process.argv.slice(2);
const inner = `process.stdin.setEncoding("utf8");let b="";process.stdin.on("data",d=>{b+=d;let i;while((i=b.indexOf("\\n"))>=0){process.stdout.write("echo "+b.slice(0,i)+"\\n");b=b.slice(i+1)}})`;
const p = spawn(exe, ["run", "--serve", "--", "C:\\Program Files\\nodejs\\node.exe", "-e", inner], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
const t0 = Date.now();
let sent = 0, back = 0, worst = 0, buf = "", exited = false;
const at = new Map();
p.stdout.setEncoding("utf8").on("data", (d) => {
  buf += d;
  for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) {
    const n = Number(buf.slice(5, i).split(" ")[0]);
    worst = Math.max(worst, Date.now() - (at.get(n) ?? Date.now()));
    at.delete(n);
    back++;
  }
});
p.on("exit", (code) => { exited = true; if (Date.now() - t0 < seconds * 1000) console.log(`ended early, exit ${code}`); });
const tick = setInterval(() => { if (!exited) { at.set(++sent, Date.now()); p.stdin.write(`${sent} ${"tiếng Việt ".repeat(sent % 50 === 0 ? 5000 : 1)}\n`); } }, 250);
setTimeout(() => {
  clearInterval(tick);
  setTimeout(() => {
    console.log(JSON.stringify({ seconds: Math.round((Date.now() - t0) / 1000), sent, back, lost: at.size, worstMs: worst, alive: !exited }));
    const end = Date.now();
    p.on("exit", () => { console.log(`stopped ${Date.now() - end} ms after stdin closed`); process.exit(at.size ? 1 : 0); });
    p.stdin.end();
  }, 2000);
}, seconds * 1000);
