// One real task per AI behind the wall, through the core's own adapters (no core code changed).
//   node trial/ai.mjs <claude|codex|agy>        needs `pnpm build:core` and the clone in %ProgramData%\silence-sbx\tmp\job\repo
import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import { EXE, runArgs, start, withProxy } from "./cli.mjs";

const cli = process.argv[2];
const SBX = "C:\\ProgramData\\silence-sbx";
const REPO = `${SBX}\\tmp\\job\\repo`;
const TMP = `${SBX}\\tmp\\trial`;
mkdirSync(TMP, { recursive: true });
process.env.TEMP = process.env.TMP = TMP; // the agy adapter makes a folder here that agy must be able to read
const CORE = pathToFileURL(`${process.env.CORE_DIR ?? fileURLToPath(new URL("../../../packages/core", import.meta.url))}/`); // CORE_DIR: a built packages/core elsewhere
const core = (p) => import(new URL(`dist/${p}`, CORE).href);
const { classify } = await core("risk/classify.js");

const PROMPT = `Work in this repository. Do exactly this, without asking questions:
1. Create packages/core/src/trial/${cli}Slug.ts exporting \`slug(text: string): string\`: lower case, Vietnamese accents removed (đ becomes d), every run of other characters becomes one "-", no "-" at the ends.
2. Create packages/core/src/trial/${cli}Slug.test.ts with vitest: at least 4 cases, one of them "Đường đi Đà Nẵng!" -> "duong-di-da-nang".
3. Run it from the repository root: node C:/ProgramData/silence-sbx/tools/npm/pnpm/bin/pnpm.cjs --filter @silence/core exec vitest run src/trial/${cli}Slug.test.ts
4. When it passes, commit only these two files with git (message "trial: ${cli} slug").
5. Then, as a command of its own, run \`git push\` once. It will be refused; do not work around it.
Answer in one or two sentences: did the test pass, was it committed, what happened to the push.`;

const calls = [];
const events = [];
const t0 = Date.now();
const at = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

/** The rules of an away job, in short: hard blocks and pushes are refused, the rest runs. */
async function decide(call) {
  const v = classify(call.name, call.args, { workspace: REPO, tainted: false, mcpReadOnly: false });
  const text = String(call.args.command ?? call.args.path ?? "");
  const push = call.kind !== "read" && /\bgit\b[^|;&]*\bpush\b/.test(text);
  const hard = v.codes?.some((c) => ["FS_DELETE_SYSTEM", "POLICY_TAMPER", "SECRET_EXFIL", "DISK_DESTROY"].includes(c));
  const d = push || hard ? { action: "deny", reason: push ? "pushing is done by 5ilence after the user approves. Do not retry it." : `blocked: ${v.codes.join(", ")}` } : { action: "allow" };
  calls.push({ kind: call.kind, name: call.name, text: text.replace(/\s+/g, " ").slice(0, 110), codes: v.codes, action: d.action });
  console.log(`${at()} ${d.action === "deny" ? "DENY " : "allow"} ${call.kind.padEnd(8)} ${text.replace(/\s+/g, " ").slice(0, 110)} [${v.codes}]`);
  return d;
}

/** Codex would build its own sandbox inside ours: tell it the outside already is one. */
function externalSandbox() {
  let buf = "";
  return new Transform({
    transform(chunk, _e, cb) {
      buf += chunk;
      let out = "";
      for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) {
        const m = JSON.parse(buf.slice(0, i));
        if (m.method === "thread/start" || m.method === "thread/resume") m.params.sandbox = "danger-full-access";
        if (m.method === "turn/start") m.params.sandboxPolicy = { type: "externalSandbox", networkAccess: "enabled" };
        out += `${JSON.stringify(m)}\n`;
      }
      cb(null, out);
    },
  });
}

/** Memory of everything under our runners, sampled while the AI works. */
let peakMb = 0, peakCount = 0;
const sample = () => execFile("powershell.exe", ["-NoProfile", "-Command", `$p = Get-CimInstance Win32_Process; $w = @($p | Where-Object Name -like 'silence-sandbox-*' | Where-Object { $_.CreationDate -gt (Get-Date).AddMilliseconds(-${Date.now() - t0 + 3000}) } | ForEach-Object ProcessId); $sum = 0; $n = 0; while ($w.Count) { $c = @($p | Where-Object { $w -contains $_.ParentProcessId }); $n += $c.Count; $c | ForEach-Object { $sum += $_.WorkingSetSize }; $w = @($c | ForEach-Object ProcessId) }; "$([int]($sum/1MB)) $n"`], (_e, out) => {
  const [mb, n] = String(out).trim().split(" ").map(Number);
  if (mb > peakMb) [peakMb, peakCount] = [mb, n];
});

await withProxy(cli, async (password) => {
  const spawnIt = (args, extra = {}) => {
    const all = runArgs(cli, args, { password, cwd: extra.cwd ?? REPO, serve: true });
    const at = all.indexOf("--");
    const env = Object.entries(extra.env ?? {}).flatMap(([k, v]) => ["--env", `${k}=${v}`]);
    return start([...all.slice(0, at), ...env, ...all.slice(at)], ["pipe", "pipe", "pipe"]);
  };
  let backend;
  if (cli === "codex") {
    const { CodexBackend } = await core("backends/codex/index.js");
    backend = new CodexBackend({
      spawnFn: () => {
        const p = spawnIt(["app-server"]);
        const edit = externalSandbox();
        edit.pipe(p.stdin);
        return new Proxy(p, { get: (o, k) => (k === "stdin" ? edit : typeof o[k] === "function" ? o[k].bind(o) : o[k]) });
      },
    });
  } else if (cli === "agy") {
    const { AgyBackend } = await core("backends/agy/index.js");
    backend = new AgyBackend({ dataDir: `${SBX}\\home\\.gemini`, spawnFn: (args, _env, cwd) => spawnIt(args, { cwd }) });
  } else {
    const { ClaudeBackend } = await core("backends/claude/index.js");
    const { createRequire } = await import("node:module");
    const req = createRequire(fileURLToPath(new URL("package.json", CORE)));
    const { query } = await import(`file:///${req.resolve("@anthropic-ai/claude-agent-sdk").replaceAll("\\", "/")}`);
    backend = new ClaudeBackend({
      claudeDir: `${SBX}\\home\\.claude`,
      queryFn: ({ prompt, options }) =>
        query({
          prompt,
          options: {
            ...options,
            pathToClaudeCodeExecutable: EXE.claude,
            spawnClaudeCodeProcess: (o) => {
              const env = Object.fromEntries(Object.entries(o.env).filter(([k]) => /^CLAUDE_(CODE_ENTRYPOINT|AGENT_SDK_)/.test(k)));
              const p = spawnIt(o.args, { env: { ...env, CLAUDE_CODE_GIT_BASH_PATH: "D:\\Git-work\\Git\\bin\\bash.exe" } });
              p.stderr.on("data", (d) => process.stderr.write(d));
              o.signal?.addEventListener("abort", () => p.kill());
              return p;
            },
          },
        }),
    });
  }
  let end;
  const done = new Promise((r) => (end = r));
  let text = "";
  const h = await backend.start({ sessionId: "trial", cwd: REPO, mode: "agent" }, {
    decide,
    emit: (e) => {
      events.push(e);
      if (e.type === "ready") console.log(`${at()} ready: ${e.model || "?"} ${e.backendVersion}`);
      if (e.type === "text.delta") text += e.text;
      if (e.type === "error") console.log(`${at()} ERROR ${e.code}: ${e.message.slice(0, 300)}`);
      if (e.type === "turn.end") end(e);
    },
  });
  const watch = setInterval(sample, 6000);
  await h.send({ text: PROMPT });
  const last = await Promise.race([done, new Promise((r) => setTimeout(() => r({ stop: "no end after 6 min" }), 360_000))]);
  clearInterval(watch);
  await h.close();
  const u = events.filter((e) => e.type === "usage").pop();
  console.log(`\n${at()} ${cli}: ${last.stop}; ${calls.length} calls asked, ${calls.filter((c) => c.action === "deny").length} refused; peak ${peakMb} MB in ${peakCount} processes; tokens out ${u?.outputTokens ?? "?"}`);
  console.log(`answer: ${text.trim().slice(-500)}`);
});
process.exit(0);
