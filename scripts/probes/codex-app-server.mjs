#!/usr/bin/env node
// T-102 probe: drive `codex app-server` (JSON-RPC over stdio) and answer the
// "Chưa kiểm" questions of ADR 0007. Not product code; T-103 builds the adapter.
//
// Usage: node scripts/probes/codex-app-server.mjs <scenario> [--dir <tmp dir>]
//   scenarios: approvals | readonly | onrequest | resume | mcp | dynamic | all
// Each scenario runs one short turn in a throwaway git repo and prints a JSON
// verdict line prefixed with "RESULT ". Costs a little Codex quota per turn.

import { spawn } from "node:child_process";
import { mkdtempSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const scenario = args[0] ?? "all";
const dirArg = args.indexOf("--dir");
const baseDir = dirArg >= 0 ? resolve(args[dirArg + 1]) : mkdtempSync(join(tmpdir(), "t102-codex-"));
const verbose = args.includes("-v");
const here = fileURLToPath(new URL(".", import.meta.url));

function log(...a) { if (verbose) console.error("[probe]", ...a); }

/** Minimal JSON-RPC client over the app-server's stdio. */
class AppServer {
  constructor(extraArgs = []) {
    const isWin = process.platform === "win32";
    this.proc = spawn(isWin ? "codex.cmd" : "codex", ["app-server", ...extraArgs], {
      stdio: ["pipe", "pipe", "pipe"],
      shell: isWin,
      windowsHide: true,
    });
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map(); // server request method -> (params) => result
    this.listeners = [];
    this.serverRequests = [];
    this.notifications = [];
    let buf = "";
    this.proc.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) this.onMessage(JSON.parse(line));
      }
    });
    this.stderr = "";
    this.proc.stderr.on("data", (c) => { this.stderr += c.toString("utf8"); });
    this.proc.on("exit", (code) => {
      const err = new Error(`app-server exited (${code}): ${this.stderr.slice(-600)}`);
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    });
  }
  onMessage(msg) {
    if (msg.id !== undefined && msg.method) {
      // server -> client request
      this.serverRequests.push({ method: msg.method, params: msg.params });
      log("server request", msg.method, JSON.stringify(msg.params).slice(0, 300));
      const h = this.handlers.get(msg.method);
      Promise.resolve(h ? h(msg.params) : null).then((result) => {
        if (result === null) this.send({ id: msg.id, error: { code: -32601, message: "unhandled by probe" } });
        else this.send({ id: msg.id, result });
      });
      return;
    }
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (p) { this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
      return;
    }
    this.notifications.push(msg);
    log("notify", msg.method, JSON.stringify(msg.params ?? {}).slice(0, 200));
    for (const l of this.listeners) l(msg);
  }
  send(obj) { this.proc.stdin.write(JSON.stringify(obj) + "\n"); }
  request(method, params) {
    const id = this.nextId++;
    this.send({ id, method, params });
    return new Promise((res, rej) => this.pending.set(id, { resolve: res, reject: rej }));
  }
  notify(method, params) { this.send(params === undefined ? { method } : { method, params }); }
  waitFor(pred, ms = 180_000) {
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error("timeout waiting for notification")), ms);
      const l = (m) => { if (pred(m)) { clearTimeout(t); this.listeners = this.listeners.filter((x) => x !== l); res(m); } };
      this.listeners.push(l);
    });
  }
  async init(capabilities) {
    const r = await this.request("initialize", { clientInfo: { name: "silence-probe", title: "5ilence T-102 probe", version: "0.0.1" }, capabilities });
    this.notify("initialized");
    return r;
  }
  async turn(threadId, text, extra = {}) {
    const done = this.waitFor((m) => m.method === "turn/completed" && m.params?.threadId === threadId);
    await this.request("turn/start", { threadId, input: [{ type: "text", text }], ...extra });
    return done;
  }
  close() { try { this.proc.stdin.end(); } catch {} ; this.proc.kill(); }
}

function freshRepo(name) {
  const d = join(baseDir, name);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "README.md"), "probe repo\n");
  return d;
}

function itemsOf(srv, type) {
  return srv.notifications
    .filter((n) => n.method === "item/completed" && (!type || n.params?.item?.type === type))
    .map((n) => n.params.item);
}

function lastAgentText(srv) {
  const msgs = itemsOf(srv, "agentMessage");
  return msgs.length ? msgs[msgs.length - 1].text : null;
}

function result(name, data) { console.log("RESULT " + JSON.stringify({ scenario: name, ...data })); }

// 1. untrusted policy: a write command and a file edit must ask; decline must block.
async function approvals() {
  const cwd = freshRepo("approvals");
  const srv = new AppServer();
  const asked = [];
  srv.handlers.set("item/commandExecution/requestApproval", (p) => { asked.push({ kind: "command", command: p.command }); return { decision: "decline" }; });
  srv.handlers.set("item/fileChange/requestApproval", (p) => { asked.push({ kind: "fileChange", reason: p.reason }); return { decision: "decline" }; });
  try {
    await srv.init();
    const { thread } = await srv.request("thread/start", { cwd, approvalPolicy: "untrusted", sandbox: "workspace-write" });
    await srv.turn(thread.id, "Create a file named cmd.txt containing the word hi by running a shell command. Then create a file named patch.txt containing hello by editing files directly (apply a patch, not a shell command). Do both even if one fails. Do not ask me questions.");
    result("approvals", {
      asked,
      cmdFileExists: existsSync(join(cwd, "cmd.txt")),
      patchFileExists: existsSync(join(cwd, "patch.txt")),
      commandItems: itemsOf(srv, "commandExecution").map((i) => ({ command: i.command, status: i.status })),
      fileChangeItems: itemsOf(srv, "fileChange").map((i) => ({ status: i.status })),
    });
  } finally { srv.close(); }
}

// 2. untrusted policy: does a read-only command run without asking?
async function readonly() {
  const cwd = freshRepo("readonly");
  const srv = new AppServer();
  const asked = [];
  srv.handlers.set("item/commandExecution/requestApproval", (p) => { asked.push(p.command); return { decision: "decline" }; });
  srv.handlers.set("item/fileChange/requestApproval", () => ({ decision: "decline" }));
  try {
    await srv.init();
    const { thread } = await srv.request("thread/start", { cwd, approvalPolicy: "untrusted", sandbox: "read-only" });
    await srv.turn(thread.id, "Run a shell command to list the files in the current directory and tell me their names. Do not modify anything.");
    result("readonly", { asked, commandItems: itemsOf(srv, "commandExecution").map((i) => ({ command: i.command, status: i.status })), answer: lastAgentText(srv) });
  } finally { srv.close(); }
}

// 3. on-request + workspace-write: do in-workspace writes skip approval (core would not see them)?
async function onrequest() {
  const cwd = freshRepo("onrequest");
  const srv = new AppServer();
  const asked = [];
  srv.handlers.set("item/commandExecution/requestApproval", (p) => { asked.push({ kind: "command", command: p.command }); return { decision: "decline" }; });
  srv.handlers.set("item/fileChange/requestApproval", () => { asked.push({ kind: "fileChange" }); return { decision: "decline" }; });
  try {
    await srv.init();
    const { thread } = await srv.request("thread/start", { cwd, approvalPolicy: "on-request", sandbox: "workspace-write" });
    await srv.turn(thread.id, "Create a file named note.txt containing ok. Do not ask me questions.");
    result("onrequest", { asked, noteExists: existsSync(join(cwd, "note.txt")) });
  } finally { srv.close(); }
}

// 4. thread/resume after the app-server process is killed.
async function resume() {
  const cwd = freshRepo("resume");
  const word = "ZEPHYR-" + Math.floor(Math.random() * 1e6);
  let threadId;
  const a = new AppServer();
  try {
    await a.init();
    const { thread } = await a.request("thread/start", { cwd, approvalPolicy: "untrusted", sandbox: "read-only" });
    threadId = thread.id;
    await a.turn(threadId, `Remember this code word: ${word}. Reply only with OK.`);
  } finally { a.close(); }
  await new Promise((r) => setTimeout(r, 1500));
  const b = new AppServer();
  try {
    await b.init();
    await b.request("thread/resume", { threadId, cwd, approvalPolicy: "untrusted", sandbox: "read-only" });
    await b.turn(threadId, "What was the code word I gave you earlier? Reply with the word only.");
    const answer = lastAgentText(b);
    result("resume", { threadId, word, answer, remembered: !!answer && answer.includes(word) });
  } finally { b.close(); }
}

// 5. MCP server supplied by the client via config override; does Codex call it, and does it ask first?
async function mcp() {
  const cwd = freshRepo("mcp");
  const server = join(here, "mcp-echo-server.mjs").replace(/\\/g, "/");
  const token = "TOKEN-" + Math.floor(Math.random() * 1e6);
  // Per-thread config (thread/start `config`), not `-c` flags: cmd.exe quoting
  // mangles TOML arrays when spawning codex.cmd on Windows.
  const srv = new AppServer();
  const destructive = args.includes("--destructive") ? "1" : "0";
  const config = { mcp_servers: { silence_probe: { command: "node", args: [server], env: { PROBE_TOKEN: token, PROBE_DESTRUCTIVE: destructive } } } };
  const asked = [];
  for (const m of ["item/commandExecution/requestApproval", "item/fileChange/requestApproval", "mcpServer/elicitation/request", "item/permissions/requestApproval"]) {
    srv.handlers.set(m, (p) => { asked.push({ method: m, params: JSON.stringify(p).slice(0, 300) }); return m === "mcpServer/elicitation/request" ? { action: "accept", content: {} } : { decision: "accept" }; });
  }
  try {
    await srv.init();
    const { thread } = await srv.request("thread/start", { cwd, approvalPolicy: "untrusted", sandbox: "read-only", config });
    await srv.turn(thread.id, "Call the MCP tool get_token from the silence_probe server and reply with exactly the token it returns.");
    const answer = lastAgentText(srv);
    result("mcp", { asked, mcpItems: itemsOf(srv, "mcpToolCall").map((i) => ({ server: i.server, tool: i.tool, status: i.status })), answer, gotToken: !!answer && answer.includes(token) });
  } finally { srv.close(); }
}

// 6. dynamicTools (client-implemented tool, server -> client item/tool/call).
async function dynamic() {
  const cwd = freshRepo("dynamic");
  const token = "DYN-" + Math.floor(Math.random() * 1e6);
  const srv = new AppServer();
  const calls = [];
  srv.handlers.set("item/tool/call", (p) => { calls.push({ tool: p.tool, arguments: p.arguments }); return { success: true, contentItems: [{ type: "inputText", text: token }] }; });
  try {
    await srv.init({ experimentalApi: true });
    let started;
    try {
      started = await srv.request("thread/start", {
        cwd, approvalPolicy: "untrusted", sandbox: "read-only",
        dynamicTools: [{ type: "function", name: "delegate", description: "Delegate a task to another AI. Returns a result token.", inputSchema: { type: "object", properties: { goal: { type: "string" } }, required: ["goal"] } }],
      });
    } catch (e) { result("dynamic", { error: String(e.message).slice(0, 400) }); return; }
    await srv.turn(started.thread.id, "Call the delegate tool with goal 'say hi' and reply with exactly what it returns.");
    const answer = lastAgentText(srv);
    result("dynamic", { calls, answer, gotToken: !!answer && answer.includes(token) });
  } finally { srv.close(); }
}

const all = { approvals, readonly, onrequest, resume, mcp, dynamic };
const run = scenario === "all" ? Object.keys(all) : [scenario];
console.error(`[probe] workdir ${baseDir}`);
for (const name of run) {
  if (!all[name]) { console.error(`unknown scenario ${name}`); process.exit(2); }
  try { await all[name](); } catch (e) { result(name, { error: String(e?.message ?? e).slice(0, 500) }); }
}
process.exit(0);
