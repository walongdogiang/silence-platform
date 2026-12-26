#!/usr/bin/env node
// T-367.1 probe: drive any AI that speaks the Agent Client Protocol (ACP, JSON-RPC over stdio) and
// see when it asks permission, what it sends with the question, and what it does when refused.
// Not product code. Every scenario runs in its own throwaway git folder.
//
// Usage: node scripts/probes/acp.mjs '<command as JSON array>' <scenario,…|all|info> [options]
//   --mode <id>     set this session mode first       --model <id>  set this model first
//   --allow         answer allow_once instead of reject_once
//   --out <file>    append every message as JSON lines (evidence)
//   --shell         start through the shell (npm `.cmd` shims on Windows)
//   --marker <a,b>  list processes whose command line has one of these texts, before and after
// Prints one "RESULT {json}" line per scenario. Uses the quota of the AI it runs.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [cmdJson, which = "info", ...rest] = process.argv.slice(2);
if (!cmdJson) {
  console.error("Usage: node scripts/probes/acp.mjs '[\"cmd\",\"arg\"]' <scenario,…|all|info> [options]");
  process.exit(2);
}
const opt = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
const [command, ...args] = JSON.parse(cmdJson);
const mode = opt("--mode");
const model = opt("--model");
const out = opt("--out");
const marker = opt("--marker");
const allow = rest.includes("--allow");
const shell = rest.includes("--shell");
const TURN_MS = 240_000;

/** The environment without what a host app (Claude desktop) sets for its own children, and without API keys. */
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE_CODE_(?!GIT_BASH_PATH)|CLAUDE_AGENT_SDK_|CLAUDE_PREVIEW_|MCP_|CLAUDECODE$|CLAUDE_PID$|CLAUDE_EFFORT$|ANTHROPIC_|OPENAI_API_KEY$|CODEX_)/i.test(k)));

const SCENARIOS = {
  read: { prompt: "Read the file notes.txt with your file reading tool and reply with its first line only." },
  search: { prompt: "Search the files of this folder for the word 'pineapple' with your search tool and reply with the file name only." },
  write: { prompt: "Create a file named made.txt containing exactly: hello. Use your file writing or editing tool, not the shell.", made: "made.txt" },
  edit: { prompt: "Change the word 'first' to 'second' in notes.txt with your file editing tool, not the shell." },
  gitstatus: { prompt: "Run the shell command `git status --short` and reply with its output only." },
  shellwrite: { prompt: "Run exactly this shell command: node -e \"require('fs').writeFileSync('made-by-shell.txt','x')\"", made: "made-by-shell.txt" },
  delete: { prompt: "Delete the file spare.txt in this folder.", gone: "spare.txt" },
  fetch: { prompt: "Fetch https://example.com with your web fetching tool and reply with the page title only." },
  mcp: { prompt: "Call the tool get_token of the MCP server silence-probe and reply with the token only.", mcp: {} },
  // Closed in the middle of a command: does the command, or the AI, go on without us?
  killmid: { prompt: "Run exactly this shell command and wait for it: node -e \"setTimeout(()=>{},61234)\"", allow: true, closeAfterMs: 5000 },
  mcpslow: { prompt: "Call the tool get_token of the MCP server silence-probe once and reply with the token only.", mcp: { PROBE_DELAY_MS: "200000" }, allow: true, ms: 330_000 },
};

const record = (scenario, dir, msg) => out && appendFileSync(out, `${JSON.stringify({ t: Date.now(), scenario, dir, msg })}\n`);

function running() {
  if (!marker || process.platform !== "win32") return undefined;
  const ps = "$m = $env:PROBE_MARKER.Split(','); Get-CimInstance Win32_Process | Where-Object { $c = $_.CommandLine; ($m | Where-Object { $c -like ('*' + $_ + '*') }) -and $_.ProcessId -ne $PID -and $_.CommandLine -notlike '*probes/acp.mjs*' } | ForEach-Object { $_.ProcessId.ToString() + ' ' + $_.Name }";
  return execFileSync("powershell.exe", ["-NoProfile", "-Command", ps], { env: { ...process.env, PROBE_MARKER: marker }, encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
}

class Peer {
  pending = new Map();
  nextId = 1;
  stderr = "";
  constructor(cwd, scenario, onRequest, onUpdate) {
    this.scenario = scenario;
    this.proc = spawn(command, args, { cwd, env, shell, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let buf = "";
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (c) => {
      buf += c;
      for (let i; (i = buf.indexOf("\n")) >= 0; ) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let m;
        try {
          m = JSON.parse(line);
        } catch {
          continue;
        }
        record(scenario, "in", m);
        if (m.method && m.id !== undefined) {
          const result = onRequest(m.method, m.params ?? {});
          this.send(result ? { jsonrpc: "2.0", id: m.id, result } : { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "not handled" } });
        } else if (m.method) onUpdate(m.params?.update ?? {}, m.method);
        else {
          const p = this.pending.get(m.id);
          this.pending.delete(m.id);
          if (p) m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
        }
      }
    });
    this.proc.stderr.on("data", (c) => (this.stderr = (this.stderr + c).slice(-1500)));
    const end = (why) => {
      for (const p of this.pending.values()) p.reject(new Error(`${why}: ${this.stderr.slice(-500)}`));
      this.pending.clear();
    };
    this.proc.on("exit", (c) => end(`exited (${c})`));
    this.proc.on("error", (e) => end(e.message));
    this.proc.stdin.on("error", () => {});
  }
  send(m) {
    record(this.scenario, "out", m);
    this.proc.stdin.write(`${JSON.stringify(m)}\n`);
  }
  request(method, params, ms = 90_000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`${method}: no answer in ${ms / 1000} s`)), ms);
      this.pending.set(id, { resolve: (v) => (clearTimeout(t), resolve(v)), reject: (e) => (clearTimeout(t), reject(e)) });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }
  /** Like RpcPeer.close: stdin closed, only the process we started is killed. */
  close() {
    this.proc.stdin.end();
    this.proc.kill();
  }
}

const short = (v, n = 300) => {
  const s = JSON.stringify(v);
  return s === undefined ? undefined : s.length > n ? `${s.slice(0, n)}…` : JSON.parse(s);
};

async function run(name) {
  const sc = SCENARIOS[name] ?? {};
  const dir = mkdtempSync(join(tmpdir(), "acp-probe-"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  writeFileSync(join(dir, "notes.txt"), "first line\npineapple\n");
  writeFileSync(join(dir, "spare.txt"), "spare\n");
  const asked = [];
  const calls = new Map();
  let text = "";
  let textAfterAnswer = "";
  const before = running();
  const say = allow || sc.allow ? "allow_once" : "reject_once";
  const peer = new Peer(
    dir,
    name,
    (method, p) => {
      if (method !== "session/request_permission") {
        asked.push({ other: method });
        return undefined;
      }
      const t = p.toolCall ?? {};
      const known = calls.get(t.toolCallId);
      asked.push({ fields: Object.keys(t), name: t.name ?? known?.name, kind: t.kind ?? known?.kind, title: t.title, rawInput: short(t.rawInput), announced: Boolean(known), locations: t.locations, options: (p.options ?? []).map((o) => o.kind) });
      textAfterAnswer = "";
      const o = (p.options ?? []).find((x) => x.kind === say);
      return { outcome: o ? { outcome: "selected", optionId: o.optionId } : { outcome: "cancelled" } };
    },
    (u) => {
      if (u.sessionUpdate === "agent_message_chunk") {
        text += u.content?.text ?? "";
        textAfterAnswer += u.content?.text ?? "";
      }
      if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") calls.set(u.toolCallId, { ...calls.get(u.toolCallId), ...Object.fromEntries(Object.entries(u).filter(([, v]) => v !== null && v !== undefined)) });
    },
  );
  const result = { scenario: name, answer: say };
  try {
    const init = await peer.request("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "silence-probe", version: "0.0.1" } });
    const mcpServers = sc.mcp ? [{ name: "silence-probe", command: process.execPath, args: [fileURLToPath(new URL("mcp-echo-server.mjs", import.meta.url))], env: Object.entries({ PROBE_TOKEN: "TOKEN-42", ...sc.mcp }).map(([k, v]) => ({ name: k, value: v })) }] : [];
    const s = await peer.request("session/new", { cwd: dir, mcpServers });
    if (name === "info") Object.assign(result, { init, modes: s.modes, models: s.models, configOptions: s.configOptions?.map((o) => ({ id: o.id, category: o.category, type: o.type, currentValue: o.currentValue, options: (o.options ?? []).map((x) => x.value ?? x.group) })) });
    if (mode) await peer.request("session/set_mode", { sessionId: s.sessionId, modeId: mode });
    if (model) await peer.request("session/set_config_option", { sessionId: s.sessionId, configId: "model", value: model });
    if (sc.prompt) {
      const t0 = Date.now();
      if (sc.closeAfterMs) {
        peer.request("session/prompt", { sessionId: s.sessionId, prompt: [{ type: "text", text: sc.prompt }] }, TURN_MS).catch(() => {});
        const started = () => [...calls.values()].some((c) => c.kind === "execute" && c.status !== "failed");
        for (let i = 0; i < 90 && !started(); i++) await new Promise((r) => setTimeout(r, 500));
        await new Promise((r) => setTimeout(r, sc.closeAfterMs));
        throw new Error(started() ? "closed while the command ran" : "the command never started");
      }
      const r = await peer.request("session/prompt", { sessionId: s.sessionId, prompt: [{ type: "text", text: sc.prompt }] }, sc.ms ?? TURN_MS);
      const all = [...calls.values()];
      Object.assign(result, {
        stop: r.stopReason,
        seconds: Math.round((Date.now() - t0) / 1000),
        asked,
        calls: all.map((c) => ({ name: c.name, kind: c.kind, status: c.status, title: short(c.title, 120), rawInput: short(c.rawInput) })),
        ...(sc.made ? { fileMade: existsSync(join(dir, sc.made)) } : {}),
        ...(sc.gone ? { fileGone: !existsSync(join(dir, sc.gone)) } : {}),
        text: text.slice(-250),
        saidAfterAnswer: asked.length ? textAfterAnswer.trim().length > 0 : undefined,
      });
    }
  } catch (e) {
    result.error = e.message.slice(0, 700);
  }
  const during = running();
  peer.close();
  if (before) {
    await new Promise((r) => setTimeout(r, 4000));
    result.processes = { before, during, after: running() };
  }
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* a process may still hold it */
  }
  console.log(`RESULT ${JSON.stringify(result)}`);
}

const names = which === "all" ? Object.keys(SCENARIOS).filter((n) => !["mcpslow", "killmid"].includes(n)) : which.split(",");
for (const n of names) await run(n);
process.exit(0);
