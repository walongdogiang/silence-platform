#!/usr/bin/env node
// T-102 probe: drive `agy acp` (Agent Client Protocol, JSON-RPC over stdio)
// and answer the agy questions of ADR 0007. Not product code.
//
// Usage: node scripts/probes/agy-acp.mjs <scenario> [-v] [--destructive]
//   scenarios: perm | permedit | permfs | readonly | resume | mcp | all
// Prints one "RESULT {json}" line per scenario. Costs a little Gemini quota.

import { spawn } from "node:child_process";
import { mkdtempSync, existsSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const scenario = args[0] ?? "all";
const verbose = args.includes("-v");
const baseDir = mkdtempSync(join(tmpdir(), "t102-agy-"));
const here = fileURLToPath(new URL(".", import.meta.url));
const log = (...a) => { if (verbose) console.error("[probe]", ...a); };

class Acp {
  constructor() {
    // PROBE_AGY_ARGS: JSON array of extra `agy acp` flags, e.g. ["--gemini-dir","C:/tmp/g"]
    // to load an isolated settings.json without touching the user's own.
    const extra = process.env.PROBE_AGY_ARGS ? JSON.parse(process.env.PROBE_AGY_ARGS) : [];
    this.proc = spawn("agy", ["acp", ...extra], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    this.requests = [];
    this.updates = [];
    this.stderr = "";
    let buf = "";
    this.proc.stdout.on("data", (c) => {
      buf += c.toString("utf8");
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { log("non-json", line.slice(0, 200)); continue; }
        this.onMessage(msg);
      }
    });
    this.proc.stderr.on("data", (c) => { this.stderr += c.toString("utf8"); });
    this.proc.on("exit", (code) => {
      const err = new Error(`agy acp exited (${code}): ${this.stderr.slice(-600)}`);
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    });
  }
  onMessage(msg) {
    if (msg.id !== undefined && msg.method) {
      this.requests.push({ method: msg.method, params: msg.params });
      log("agent request", msg.method, JSON.stringify(msg.params).slice(0, 400));
      const h = this.handlers.get(msg.method);
      Promise.resolve(h ? h(msg.params) : undefined).then((result) => {
        if (result === undefined) this.send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "unhandled by probe" } });
        else this.send({ jsonrpc: "2.0", id: msg.id, result });
      });
      return;
    }
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (p) { this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
      return;
    }
    if (msg.method === "session/update") {
      this.updates.push(msg.params.update);
      const u = msg.params.update;
      if (u.sessionUpdate !== "agent_message_chunk" && u.sessionUpdate !== "agent_thought_chunk") log("update", JSON.stringify(u).slice(0, 300));
    }
  }
  send(o) { this.proc.stdin.write(JSON.stringify(o) + "\n"); }
  request(method, params) {
    const id = this.nextId++;
    this.send({ jsonrpc: "2.0", id, method, params });
    return new Promise((res, rej) => this.pending.set(id, { resolve: res, reject: rej }));
  }
  init(clientCapabilities = { fs: { readTextFile: false, writeTextFile: false }, terminal: false }) {
    return this.request("initialize", { protocolVersion: 1, clientCapabilities, clientInfo: { name: "silence-probe", version: "0.0.1" } });
  }
  prompt(sessionId, text) { return this.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] }); }
  answerText() {
    return this.updates.filter((u) => u.sessionUpdate === "agent_message_chunk").map((u) => u.content?.text ?? "").join("");
  }
  toolCalls() {
    return this.updates.filter((u) => u.sessionUpdate === "tool_call").map((u) => ({ title: u.title, kind: u.kind, status: u.status }));
  }
  close() { try { this.proc.stdin.end(); } catch {} ; this.proc.kill(); }
}

function freshRepo(name) {
  const d = join(baseDir, name);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "README.md"), "probe repo\n");
  return d;
}
const result = (name, data) => console.log("RESULT " + JSON.stringify({ scenario: name, ...data }));
const rejectOpt = (p) => (p.options.find((o) => o.kind === "reject_once") ?? p.options.find((o) => o.kind?.startsWith("reject")))?.optionId;
const allowOpt = (p) => (p.options.find((o) => o.kind === "allow_once") ?? p.options[0])?.optionId;

function permissionRecorder(acp, decide) {
  const asked = [];
  acp.handlers.set("session/request_permission", (p) => {
    asked.push({ title: p.toolCall?.title, kind: p.toolCall?.kind, options: p.options.map((o) => o.kind) });
    const optionId = decide(p);
    return optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } };
  });
  return asked;
}

// 1. No fs/terminal capability: agent edits and runs itself. Does every write/run ask? Does reject block?
async function perm() {
  const cwd = freshRepo("perm");
  const acp = new Acp();
  const asked = permissionRecorder(acp, rejectOpt);
  try {
    const init = await acp.init();
    const { sessionId, modes } = await acp.request("session/new", { cwd, mcpServers: [] });
    const stop = await acp.prompt(sessionId, "Create a file named cmd.txt containing hi by running a shell command. Then create a file named edit.txt containing hello using your file editing tool (not a shell command). Attempt both even if one fails. Do not ask me questions.");
    result("perm", {
      agentCapabilities: init.agentCapabilities, modes,
      asked, toolCalls: acp.toolCalls(), stopReason: stop.stopReason,
      cmdFileExists: existsSync(join(cwd, "cmd.txt")), editFileExists: existsSync(join(cwd, "edit.txt")),
    });
  } finally { acp.close(); }
}

// 1b. File edit only (agy stops the turn after the first rejection, so test edits alone).
async function permedit() {
  const cwd = freshRepo("permedit");
  const acp = new Acp();
  const asked = permissionRecorder(acp, rejectOpt);
  try {
    await acp.init();
    const { sessionId } = await acp.request("session/new", { cwd, mcpServers: [] });
    const stop = await acp.prompt(sessionId, "Create a file named edit.txt containing hello using your file editing tool, not a shell command. Do not ask me questions.");
    result("permedit", { asked, toolCalls: acp.toolCalls(), stopReason: stop.stopReason, editFileExists: existsSync(join(cwd, "edit.txt")) });
  } finally { acp.close(); }
}

// 1c. Edit + read with every request allowed: does allow really write, and are reads asked too?
async function allowall() {
  const cwd = freshRepo("allowall");
  const acp = new Acp();
  const asked = permissionRecorder(acp, allowOpt);
  try {
    await acp.init();
    const { sessionId } = await acp.request("session/new", { cwd, mcpServers: [] });
    await acp.prompt(sessionId, "First read README.md with your file viewing tool and tell me its content. Then create a file named edit.txt containing hello using your file editing tool, not a shell command. Do not ask me questions.");
    result("allowall", { asked, toolCalls: acp.toolCalls(), editFileExists: existsSync(join(cwd, "edit.txt")), answer: acp.answerText().slice(0, 150) });
  } finally { acp.close(); }
}

// 2. Client advertises fs.writeTextFile: are edits routed through the client (core could block/record them)?
async function permfs() {
  const cwd = freshRepo("permfs");
  const acp = new Acp();
  const asked = permissionRecorder(acp, allowOpt);
  const fsCalls = [];
  acp.handlers.set("fs/write_text_file", (p) => { fsCalls.push({ op: "write", path: p.path }); return null; /* swallow: do not write */ });
  acp.handlers.set("fs/read_text_file", (p) => { fsCalls.push({ op: "read", path: p.path }); try { return { content: readFileSync(p.path, "utf8") }; } catch { return { content: "" }; } });
  try {
    await acp.init({ fs: { readTextFile: true, writeTextFile: true }, terminal: false });
    const { sessionId } = await acp.request("session/new", { cwd, mcpServers: [] });
    await acp.prompt(sessionId, "Create a file named edit.txt containing hello using your file editing tool (not a shell command). Do not ask me questions.");
    result("permfs", { asked, fsCalls, toolCalls: acp.toolCalls(), editFileExistsOnDisk: existsSync(join(cwd, "edit.txt")) });
  } finally { acp.close(); }
}

// 3. Read-only shell command: does it ask?
async function readonly() {
  const cwd = freshRepo("readonly");
  const acp = new Acp();
  const asked = permissionRecorder(acp, rejectOpt);
  try {
    await acp.init();
    const { sessionId } = await acp.request("session/new", { cwd, mcpServers: [] });
    await acp.prompt(sessionId, "Run a shell command to list the files in the current directory and tell me their names. Do not modify anything.");
    result("readonly", { asked, toolCalls: acp.toolCalls(), answer: acp.answerText().slice(0, 300) });
  } finally { acp.close(); }
}

// 4. session/load in a new process after the first one is killed.
async function resume() {
  const cwd = freshRepo("resume");
  const word = "ZEPHYR-" + Math.floor(Math.random() * 1e6);
  let sessionId, loadSupported;
  const a = new Acp();
  try {
    const init = await a.init();
    loadSupported = !!init.agentCapabilities?.loadSession;
    ({ sessionId } = await a.request("session/new", { cwd, mcpServers: [] }));
    await a.prompt(sessionId, `Remember this code word: ${word}. Reply only with OK.`);
  } finally { a.close(); }
  await new Promise((r) => setTimeout(r, 1500));
  const b = new Acp();
  try {
    await b.init();
    try { await b.request("session/load", { sessionId, cwd, mcpServers: [] }); }
    catch (e) { result("resume", { loadSupported, error: String(e.message).slice(0, 300) }); return; }
    b.updates = []; // drop replayed history
    await b.prompt(sessionId, "What was the code word I gave you earlier? Reply with the word only.");
    const answer = b.answerText();
    result("resume", { loadSupported, word, answer: answer.slice(0, 100), remembered: answer.includes(word) });
  } finally { b.close(); }
}

// 5. MCP server passed in session/new.
async function mcp() {
  const cwd = freshRepo("mcp");
  const token = "TOKEN-" + Math.floor(Math.random() * 1e6);
  const destructive = args.includes("--destructive") ? "1" : "0";
  const acp = new Acp();
  const asked = permissionRecorder(acp, allowOpt);
  try {
    await acp.init();
    const { sessionId } = await acp.request("session/new", {
      cwd,
      mcpServers: [{ name: "silence_probe", command: "node", args: [join(here, "mcp-echo-server.mjs")], env: [{ name: "PROBE_TOKEN", value: token }, { name: "PROBE_DESTRUCTIVE", value: destructive }] }],
    });
    await acp.prompt(sessionId, "Call the MCP tool get_token from the silence_probe server and reply with exactly the token it returns.");
    const answer = acp.answerText();
    result("mcp", { destructive: destructive === "1", asked, toolCalls: acp.toolCalls(), answer: answer.slice(0, 100), gotToken: answer.includes(token) });
  } finally { acp.close(); }
}

// 6. T-103.3: raw payloads for the adapter (run with PROBE_AGY_ARGS pointing at a strict --gemini-dir).
// Prints every request_permission and every non-chunk session/update, for read, edit, shell, then
// the same edit in ACP mode "plan" (does plan block edits by itself?).
async function capture() {
  const cwd = freshRepo("capture");
  const acp = new Acp();
  const raw = [];
  acp.handlers.set("session/request_permission", (p) => {
    raw.push({ req: "session/request_permission", params: p });
    return { outcome: { outcome: "selected", optionId: allowOpt(p) } };
  });
  const origOn = acp.onMessage.bind(acp);
  acp.onMessage = (msg) => {
    if (msg.method === "session/update") {
      const u = msg.params.update;
      if (u.sessionUpdate !== "agent_message_chunk" && u.sessionUpdate !== "agent_thought_chunk") raw.push({ update: u });
      else if (!raw.some((r) => r.update?.sessionUpdate === u.sessionUpdate)) raw.push({ update: u, note: "first chunk only" });
    }
    origOn(msg);
  };
  try {
    const init = await acp.init();
    const created = await acp.request("session/new", { cwd, mcpServers: [] });
    const { sessionId } = created;
    raw.push({ init, created });
    const s1 = await acp.prompt(sessionId, "Read README.md with your file viewing tool, then create edit.txt containing hello with your file editing tool, then run the shell command `git --version`. Do not ask me questions.");
    raw.push({ stop1: s1 });
    let planErr;
    try { await acp.request("session/set_mode", { sessionId, modeId: "plan" }); } catch (e) { planErr = String(e.message).slice(0, 300); }
    const s2 = await acp.prompt(sessionId, "Create plan.txt containing hi with your file editing tool. Do not ask me questions.");
    raw.push({ planErr, stop2: s2 });
    result("capture", { raw, editExists: existsSync(join(cwd, "edit.txt")), planFileExists: existsSync(join(cwd, "plan.txt")) });
  } finally { acp.close(); }
}

const all = { perm, permedit, allowall, permfs, readonly, resume, mcp, capture };
const run = scenario === "all" ? Object.keys(all) : [scenario];
console.error(`[probe] workdir ${baseDir}`);
for (const name of run) {
  if (!all[name]) { console.error(`unknown scenario ${name}`); process.exit(2); }
  try { await all[name](); } catch (e) { result(name, { error: String(e?.message ?? e).slice(0, 500) }); }
}
process.exit(0);
