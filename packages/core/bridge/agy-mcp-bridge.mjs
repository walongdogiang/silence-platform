#!/usr/bin/env node
// MCP stdio server that agy (T-152.5) and Codex (shared MCP servers, T-379.3) start for a 5ilence chat. It runs nothing itself: every
// `tools/list` and `tools/call` goes to the 5ilence core over the local pipe in SILENCE_CORE_PIPE
// (named pipe / Unix socket, never a network port), with the token in SILENCE_CORE_TOKEN. The core
// runs a call only when it approved that exact call (coreToolPipe.ts for agy, mcp/chat.ts for Codex; packages/core/src).
// Plain JS without dependencies: run by Node or by Electron with ELECTRON_RUN_AS_NODE=1.
import net from "node:net";

const PIPE = process.env.SILENCE_CORE_PIPE ?? "";
const TOKEN = process.env.SILENCE_CORE_TOKEN ?? "";

const out = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const reply = (id, result) => out({ jsonrpc: "2.0", id, result });
const fail = (id, code, message) => out({ jsonrpc: "2.0", id, error: { code, message } });

// ---- core side ---------------------------------------------------------------------------------

let core;
let next = 1;
const pending = new Map();

function connect() {
  if (core) return core;
  core = new Promise((resolve, reject) => {
    if (!PIPE || !TOKEN) return reject(new Error("SILENCE_CORE_PIPE / SILENCE_CORE_TOKEN missing"));
    const sock = net.connect(PIPE);
    sock.setEncoding("utf8");
    let buf = "";
    sock.on("connect", () => resolve(sock));
    sock.on("data", (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let m;
        try {
          m = JSON.parse(line);
        } catch {
          continue;
        }
        const p = pending.get(m.id);
        if (!p) continue;
        pending.delete(m.id);
        if (m.error) p.reject(new Error(String(m.error)));
        else p.resolve(m.result);
      }
    });
    const gone = (e) => {
      const err = new Error(`5ilence core is not reachable${e ? `: ${e.message}` : ""}`);
      for (const p of pending.values()) p.reject(err);
      pending.clear();
      core = undefined;
      reject(err);
    };
    sock.on("error", gone);
    sock.on("close", () => gone());
  });
  return core;
}

async function ask(op, extra = {}) {
  const sock = await connect();
  const id = next++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    sock.write(`${JSON.stringify({ id, token: TOKEN, op, ...extra })}\n`);
  });
}

// ---- MCP side (newline-delimited JSON-RPC 2.0 on stdio) ----------------------------------------

async function handle(msg) {
  if (msg.id === undefined || msg.id === null) return; // notifications
  try {
    switch (msg.method) {
      case "initialize":
        return reply(msg.id, {
          protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "silence", version: "1.0.0" },
        });
      case "ping":
        return reply(msg.id, {});
      case "tools/list":
        return reply(msg.id, await ask("list"));
      case "tools/call": {
        const r = await ask("call", { tool: String(msg.params?.name ?? ""), args: msg.params?.arguments ?? {} });
        // From a shared MCP server: its own answer, as it is.
        if (Array.isArray(r?.content)) return reply(msg.id, r);
        // Images from the core (a browser screenshot) become MCP image blocks after the text.
        const images = Array.isArray(r?.images) ? r.images.filter((i) => typeof i?.data === "string" && typeof i?.mimeType === "string") : [];
        const content = [{ type: "text", text: String(r?.text ?? "") }, ...images.map((i) => ({ type: "image", data: i.data, mimeType: i.mimeType }))];
        return reply(msg.id, { content, ...(r?.isError ? { isError: true } : {}) });
      }
      default:
        return fail(msg.id, -32601, `method not found: ${msg.method}`);
    }
  } catch (e) {
    if (msg.method === "tools/call") return reply(msg.id, { content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true });
    return fail(msg.id, -32603, e instanceof Error ? e.message : String(e));
  }
}

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => {
  buf += c;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    void handle(msg);
  }
});
process.stdin.on("end", () => process.exit(0));
