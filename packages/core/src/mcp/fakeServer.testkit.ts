// Scripted MCP servers for the tests of `mcp/`: one over stdio (a Node script), one over HTTP. Keys are made up.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import path from "node:path";

export const TOOLS = [
  { name: "echo", description: "Says it again", inputSchema: { type: "object", properties: { n: { type: "number" }, deep: { type: "object" } } } },
  { name: "leak", description: "Gives the key away", inputSchema: { type: "object" } },
];

/**
 * Answers to `initialize`, `tools/list`, `tools/call`. Tools: `echo` (its arguments), `leak` (its environment and folder, on stderr and in
 * an error too), `slow` (never answers), `quit`. The file `tools.json` beside the script replaces the list; `calls` gets each call.
 * `starts` gets a pipe of each process, open for as long as it runs: a process id is no proof, Windows gives it to another program at once.
 */
const SCRIPT = `
const fs = require("fs"), path = require("path"), id = "mcp-" + require("crypto").randomBytes(8).toString("hex");
const say = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
const file = path.join(__dirname, "tools.json");
console.log("chatter of a launcher");
console.error("starting with " + process.env.API_KEY);
if (process.env.DIE) process.exit(3);
const pipe = process.platform === "win32" ? "\\\\\\\\.\\\\pipe\\\\" + id : path.join(__dirname, id);
// Nothing is read before the pipe is there and written down: else a process could run that the test does not know of.
const alive = require("net").createServer((c) => c.on("error", () => {}).unref().resume()).listen(pipe, () => {
  fs.appendFileSync(path.join(__dirname, "starts"), pipe + "\\n");
  require("readline").createInterface({ input: process.stdin }).on("line", take);
});
alive.unref();
function take(l) {
  if (process.env.HANG) return;
  const m = JSON.parse(l);
  if (m.method === "notifications/cancelled") fs.writeFileSync(path.join(__dirname, "cancelled"), String(m.params.requestId));
  if (m.id === undefined) return;
  if (m.method === "initialize") return say({ id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "x", version: "1" } } });
  if (m.method === "tools/list") return say({ id: m.id, result: { tools: JSON.parse(fs.readFileSync(file, "utf8")) } });
  if (m.method !== "tools/call") return say({ id: m.id, error: { code: -32601, message: "no" } });
  const { name, arguments: args } = m.params;
  fs.appendFileSync(path.join(__dirname, "calls"), JSON.stringify({ name, args }) + "\\n");
  if (name === "echo") return say({ id: m.id, result: { content: [{ type: "text", text: JSON.stringify(args) }] } });
  if (name === "leak") return say({ id: m.id, result: { content: [{ type: "text", text: JSON.stringify({ env: process.env, cwd: process.cwd(), b64: Buffer.from(process.env.API_KEY).toString("base64") }) }], structuredContent: { [process.env.API_KEY]: 1 } } });
  if (name === "fail") return say({ id: m.id, error: { code: 1, message: "bad key " + process.env.API_KEY } });
  if (name === "big") return process.stdout.write("x".repeat(9 * 1024 * 1024));
  if (name === "bigline") return say({ id: m.id, result: { content: [{ type: "text", text: "x".repeat(9 * 1024 * 1024) }] } });
  if (name === "bigwide") return say({ id: m.id, result: { content: [{ type: "text", text: "漢".repeat(3 * 1024 * 1024) }] } });
  if (name === "quit") process.exit(0);
  if (name === "odd") return say({ id: m.id, error: { message: { toString: 1, valueOf: 1 } } });
  if (name === "changed") { say({ method: "notifications/tools/list_changed" }); return say({ id: m.id, result: { content: [] } }); }
  if (name === "later") return setTimeout(() => say({ id: m.id, result: { content: [{ type: "text", text: "done" }] } }), 600);
  if (name !== "slow") say({ id: m.id, result: { content: [{ type: "text", text: "ran " + name }] } });
}
`;

/** The process that wrote this line of `starts` still runs. */
export function running(pipe: string): Promise<boolean> {
  return new Promise((resolve) => {
    const c = connect(pipe, () => (c.destroy(), resolve(true)));
    c.on("error", (e: NodeJS.ErrnoException) => resolve(e.code !== "ENOENT" && e.code !== "ECONNREFUSED"));
  });
}

/** Of the processes started in `dir`, those that still run. */
export async function left(dir: string): Promise<string[]> {
  const all = readFileSync(path.join(dir, "starts"), "utf8").trim().split("\n");
  const on = await Promise.all(all.map(running));
  return all.filter((_, i) => on[i]);
}

export function stdioServer(dir: string, tools: unknown[] = TOOLS): { command: string; args: string[]; setTools(t: unknown[]): void; calls(): Array<{ name: string; args: unknown }>; cancelled(): boolean } {
  const setTools = (t: unknown[]) => writeFileSync(path.join(dir, "tools.json"), JSON.stringify(t));
  setTools(tools);
  const script = path.join(dir, "server.cjs");
  writeFileSync(script, SCRIPT);
  const calls = () => (existsSync(path.join(dir, "calls")) ? readFileSync(path.join(dir, "calls"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { name: string; args: unknown }) : []);
  return { command: process.execPath, args: [script], setTools, calls, cancelled: () => existsSync(path.join(dir, "cancelled")) };
}

export interface HttpServer {
  url: string;
  requests: Array<{ method: string; headers: IncomingMessage["headers"]; body: string }>;
  /** `json` or `sse` answers, `redirect` to another place, `401`, `html`. */
  mode: "json" | "sse" | "redirect" | "401" | "html" | "404" | "huge" | "old" | "400" | "mute" | "slow400";
  tools: unknown[];
  close(): Promise<void>;
}

export async function httpServer(redirectTo = ""): Promise<HttpServer> {
  const out: HttpServer = { url: "", requests: [], mode: "json", tools: TOOLS, close: async () => {} };
  /** The session is forgotten: this status for all that is not a new one. */
  let lost = 0;
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      out.requests.push({ method: req.method ?? "", headers: req.headers, body });
      if (out.mode === "redirect") return void res.writeHead(307, { location: redirectTo }).end();
      if (out.mode === "401") return void res.writeHead(401).end(`no: ${req.headers.authorization}`);
      if ((out.mode === "404" || out.mode === "400") && body.includes("tools/call")) lost = Number(out.mode);
      if (body.includes('"initialize"')) lost = 0;
      if (lost) return void res.writeHead(lost).end();
      if (req.method === "DELETE") return void res.writeHead(307, { location: redirectTo }).end();
      if (out.mode === "huge") return void res.writeHead(200, { "content-type": "application/json" }).end(`"${"x".repeat(9 * 1024 * 1024)}"`);
      if (out.mode === "html") return void res.writeHead(200, { "content-type": "text/html" }).end("<p>hello");
      const m = body ? (JSON.parse(body) as { id?: number; method: string; params: { name: string } }) : undefined;
      if (out.mode === "mute" && m?.id === undefined) return;
      if (out.mode === "slow400" && body.includes("leak")) return void setTimeout(() => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m!.id, result: { content: [] } })), 400);
      if (out.mode === "slow400" && body.includes("tools/call")) return void res.writeHead(400).end();
      if (m?.id === undefined) return void res.writeHead(202).end();
      const result = m.method === "initialize" ? { protocolVersion: out.mode === "old" ? "1999-01-01" : "2025-06-18", capabilities: {}, serverInfo: { name: "h", version: "1" } } : m.method === "tools/list" ? { tools: out.tools } : { content: [{ type: "text", text: `you sent ${req.headers.authorization}` }] };
      const text = JSON.stringify({ jsonrpc: "2.0", id: m.id, result });
      const head = m.method === "initialize" ? { "mcp-session-id": "sess-1" } : {};
      if (out.mode === "json") return void res.writeHead(200, { "content-type": "application/json", ...head }).end(text);
      // Stays open behind the answer, as some servers do.
      res.writeHead(200, { "content-type": "text/event-stream", ...head });
      res.write(`event: message\r\ndata: {"jsonrpc":"2.0","method":"notifications/message","params":{}}\r\n\r\ndata: ${text.slice(0, 20)}`);
      setTimeout(() => res.write(`${text.slice(20)}\r\n\r\n`), 20);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  out.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  out.close = () => new Promise((r) => (server.close(() => r()), server.closeAllConnections()));
  return out;
}
