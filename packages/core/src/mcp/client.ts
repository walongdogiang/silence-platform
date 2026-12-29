// The core's own MCP client (T-379): tools only, over stdio or streamable HTTP. Small and without the SDK, so that every byte that
// comes in is counted and masked in one place, and nothing follows a redirect with a key in its hand.
import { StringDecoder } from "node:string_decoder";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { findProgram, startProgram } from "../backends/acp/command.js";
import { launcherEnv } from "../jobs/proc.js";
import { masker, secretsOf, type Masker } from "./mask.js";
import { McpError, type McpServer, type McpTarget } from "./types.js";

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
/** Of one answer. */
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PAGES = 50;
/** Kept of what the program says on stderr, to tell the user why it does not start. Far longer than any key: one cut in two would not be found and masked. */
const TAIL = 256 * 1024;
/** Waiting to be read by a program that does not read. */
const MAX_UNREAD = 16 * 1024 * 1024;
/** Answers to questions of a server under way at once. */
const MAX_REPLIES = 20;

export interface Timeouts {
  /** `npx` may have to fetch the package first. */
  connect: number;
  list: number;
  call: number;
  /** Over HTTP a server has no way to say that its tools changed (no stream is kept open for that): asked again after this. */
  relist: number;
}
export const TIMEOUTS: Timeouts = { connect: 120_000, list: 30_000, call: 300_000, relist: 600_000 };

interface Msg {
  id?: number | string | null;
  method?: string;
  result?: unknown;
  error?: { code?: number; message?: unknown };
}

/** What carries the messages. `send` of a request is done once its answer went to `onMessage`, or fails. */
interface Wire {
  send(msg: object, signal: AbortSignal): Promise<void>;
  /** The version both sides agreed on. */
  agreed(version: string): void;
  close(): Promise<void>;
}

interface WireEvents {
  onMessage(m: Msg): void;
  onEnd(e: McpError): void;
  /** The connection may be of no use any more. */
  onDoubt(): void;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Hands over whole JSON messages; `false` for a line that is none. */
function deliver(text: string, on: WireEvents): boolean {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return false;
  }
  try {
    for (const m of Array.isArray(j) ? j : [j]) if (isObject(m)) on.onMessage(m as Msg);
  } catch {
    // This runs inside a stream event: an error here would end the core, and every chat with it.
    return false;
  }
  return true;
}

/** Text in pieces → whole lines. A long line is put together once, not again with every piece. */
class Lines {
  private parts: string[] = [];
  /** Bytes of the line that is not whole yet. */
  size = 0;

  push(text: string): string[] {
    const lines = text.split("\n");
    const rest = lines.pop()!;
    if (lines.length) {
      lines[0] = this.parts.join("") + lines[0];
      this.parts = [];
      this.size = 0;
    }
    this.parts.push(rest);
    this.size += Buffer.byteLength(rest);
    return lines.map((l) => l.replace(/\r$/, ""));
  }
}

async function stdioWire(t: Extract<McpTarget, { type: "stdio" }>, dir: string, mask: Masker, on: WireEvents, signal?: AbortSignal): Promise<Wire> {
  // Not the core's whole environment: other keys of the user are in there. Not the folder of a chat: `npx` prefers what a repo has in its `node_modules`.
  const env = launcherEnv(process.env);
  if (process.platform !== "win32") for (const k of ["HOME", "USER", "LANG", "TMPDIR"]) if (process.env[k]) env[k] = process.env[k];
  const program = await findProgram(t.command, env);
  if (!program) throw new McpError("program_not_found", "the program of this MCP server was not found on this PC");
  await mkdir(dir, { recursive: true });
  // npm looks in the folders above for a project otherwise.
  await writeFile(path.join(dir, "package.json"), '{"private":true}\n');
  // Stopped while the program was looked for: it must not run at all.
  if (signal?.aborted) throw new McpError("cancelled", "the call was stopped");
  let run: ReturnType<typeof startProgram>;
  try {
    run = startProgram(program, t.args, dir, env, Object.fromEntries(t.env.map((v) => [v.name, v.value])));
  } catch {
    throw new McpError("start_failed", "the MCP server could not be started: its command has characters that cannot be used");
  }
  const { proc } = run;
  let tail = "";
  let over = false;
  const why = () => {
    const text = mask(tail.trim());
    // Cut off in front, and hardly anything but keys in it: what is left could begin with half a key.
    return (tail.length >= TAIL && text.length < 2_000 ? "" : text.slice(-400)) || undefined;
  };
  const end = (code: "start_failed" | "ended", message: string) => {
    if (over) return;
    over = true;
    on.onEnd(new McpError(code, message, why()));
  };
  const flood = () => {
    if (over) return;
    over = true;
    on.onEnd(new McpError("too_big", "the MCP server sent more than 5ilence takes in one answer"));
    void run.stop().catch(() => {});
  };
  proc.on("error", () => end("start_failed", "the MCP server could not be started"));
  proc.on("exit", (code) => setImmediate(() => end("ended", `the MCP server ended by itself (exit code ${code ?? "none"})`)));
  proc.stderr?.on("error", () => {});
  proc.stderr?.on("data", (d: Buffer) => (tail = (tail + d.toString("utf8")).slice(-TAIL)));
  proc.stdout?.on("error", () => {});
  const utf8 = new StringDecoder("utf8");
  const lines = new Lines();
  proc.stdout?.on("data", (d: Buffer) => {
    if (over) return;
    // A line that is no message is chatter of a launcher.
    for (const l of lines.push(utf8.write(d))) {
      if (Buffer.byteLength(l) > MAX_BYTES) return flood();
      if (l.trim()) deliver(l, on);
    }
    if (lines.size > MAX_BYTES) flood();
  });
  return {
    async send(msg) {
      if (over) throw new McpError("ended", "the MCP server is not running");
      proc.stdin?.write(`${JSON.stringify(msg)}\n`);
      if (((proc.stdin as { writableLength?: number } | null)?.writableLength ?? 0) > MAX_UNREAD) flood();
    },
    agreed() {},
    async close() {
      over = true;
      // Before stdin is closed: once the root is gone, nobody finds what it started.
      await run.stop();
      proc.stdin?.end();
    },
  };
}

function httpWire(t: Extract<McpTarget, { type: "http" }>, on: WireEvents): Wire {
  const own = Object.fromEntries(t.headers.map((h) => [h.name, h.value]));
  let session: string | undefined;
  let version: string | undefined;
  const headers = (): Record<string, string> => ({ ...own, ...(session ? { "mcp-session-id": session } : {}), ...(version ? { "mcp-protocol-version": version } : {}) });

  async function* chunks(res: Response): AsyncGenerator<string> {
    if (!res.body) return;
    const utf8 = new StringDecoder("utf8");
    let bytes = 0;
    for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
      bytes += c.byteLength;
      if (bytes > MAX_BYTES) throw new McpError("too_big", "the MCP server sent more than 5ilence takes in one answer");
      yield utf8.write(Buffer.from(c));
    }
  }

  return {
    async send(msg, signal) {
      let res: Response;
      try {
        // A redirect is refused, on the same address too: the headers hold the key, and `fetch` takes own headers along anywhere.
        res = await fetch(t.url, { method: "POST", redirect: "manual", signal, headers: { ...headers(), "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(msg) });
      } catch (e) {
        if (signal.aborted) throw e;
        throw new McpError("unreachable", "the MCP server cannot be reached");
      }
      try {
        if (res.status >= 300 && res.status < 400) throw new McpError("redirect", "the MCP server sends 5ilence to another address; give that address instead");
        if (!res.ok) {
          // Some servers answer so to a session they lost, but it can also be about this one request: found out before the next call.
          if (res.status === 400 && session) on.onDoubt();
          if (res.status === 404 && session) on.onEnd(new McpError("ended", "the MCP server closed the session"));
          throw new McpError("http", res.status === 401 || res.status === 403 ? `the MCP server does not accept the key (HTTP ${res.status})` : `the MCP server answered with HTTP ${res.status}`);
        }
        const id = res.headers.get("mcp-session-id");
        if (id && /^[\x21-\x7e]{1,1000}$/.test(id)) session ??= id;
        if (!("id" in msg) || !("method" in msg) || res.status === 202) return;
        const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
        if (type === "application/json") {
          let text = "";
          for await (const c of chunks(res)) text += c;
          if (!deliver(text, on)) throw new McpError("bad_answer", "the MCP server sent something that is no MCP answer");
        } else if (type === "text/event-stream") {
          const lines = new Lines();
          let data: string[] = [];
          for await (const c of chunks(res)) {
            for (const l of lines.push(c)) {
              if (l.startsWith("data:")) data.push(l.slice(5).replace(/^ /, ""));
              else if (l === "" && data.length) {
                deliver(data.join("\n"), on);
                data = [];
              }
            }
          }
        } else throw new McpError("bad_answer", "the MCP server sent something that is no MCP answer");
      } catch (e) {
        if (signal.aborted || e instanceof McpError) throw e;
        throw new McpError("unreachable", "the connection to the MCP server broke off");
      } finally {
        await res.body?.cancel().catch(() => {});
      }
    },
    agreed(v) {
      version = v;
    },
    async close() {
      if (!session) return;
      await fetch(t.url, { method: "DELETE", redirect: "manual", headers: headers(), signal: AbortSignal.timeout(2_000) }).then((r) => r.body?.cancel(), () => {});
    },
  };
}

interface Waiting {
  resolve(v: unknown): void;
  reject(e: Error): void;
}

export interface CallResult {
  /** As the server sent them, masked: `{ type: "text", text }`, `{ type: "image", data, mimeType }`… */
  content: Array<Record<string, unknown>>;
  structured?: unknown;
  isError: boolean;
}

/** One open connection to one server. All that leaves it is masked. */
export class McpClient {
  private next = 1;
  private readonly waiting = new Map<number, Waiting>();
  private wire: Wire | undefined;
  private ended: McpError | undefined;
  private readonly mask: Masker;
  private readonly http: boolean;
  private saidChanged = false;
  private listedAt = 0;

  private constructor(
    target: McpTarget,
    private readonly times: Timeouts,
  ) {
    this.mask = masker(secretsOf(target));
    this.http = target.type === "http";
  }

  /** The tools may be others than those last listed. */
  get toolsChanged(): boolean {
    return this.saidChanged || (this.http && Date.now() - this.listedAt > this.times.relist);
  }

  get open(): boolean {
    return !this.ended;
  }

  static async connect(server: Pick<McpServer, "target">, dir: string, times: Timeouts = TIMEOUTS, signal?: AbortSignal): Promise<McpClient> {
    const c = new McpClient(server.target, times);
    const on: WireEvents = { onMessage: (m) => c.take(m), onEnd: (e) => c.end(e), onDoubt: () => (c.saidChanged = true) };
    c.wire = server.target.type === "stdio" ? await stdioWire(server.target, dir, c.mask, on, signal) : httpWire(server.target, on);
    try {
      const r = await c.request("initialize", { protocolVersion: VERSIONS[1], capabilities: {}, clientInfo: { name: "5ilence", version: "0.1.0" } }, times.connect, signal);
      const version = isObject(r) ? r.protocolVersion : undefined;
      if (typeof version !== "string" || !VERSIONS.includes(version)) throw new McpError("bad_answer", "the MCP server speaks a version of MCP that 5ilence does not know");
      c.wire.agreed(version);
      await c.notify("notifications/initialized", {}, times.list, signal);
      return c;
    } catch (e) {
      await c.close();
      throw e;
    }
  }

  async close(): Promise<void> {
    this.end(new McpError("ended", "the connection to the MCP server was closed"));
    await this.wire?.close().catch(() => {});
  }

  /** Every tool on every page, as sent. */
  async listTools(signal?: AbortSignal): Promise<unknown[]> {
    this.saidChanged = false;
    this.listedAt = Date.now();
    const out: unknown[] = [];
    let cursor: unknown;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await this.request("tools/list", cursor === undefined ? {} : { cursor }, this.times.list, signal, false);
      if (!isObject(r) || !Array.isArray(r.tools)) throw new McpError("bad_answer", "the MCP server sent no list of tools");
      out.push(...r.tools);
      if (typeof r.nextCursor !== "string" || !r.nextCursor) return this.mask(out);
      cursor = r.nextCursor;
    }
    throw new McpError("too_big", "the MCP server lists more tools than 5ilence takes");
  }

  /** Never tried a second time: the first may have done its work. */
  async call(tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<CallResult> {
    const r = await this.request("tools/call", { name: tool, arguments: args }, this.times.call, signal);
    if (!isObject(r)) throw new McpError("bad_answer", "the MCP server sent no result");
    return { content: Array.isArray(r.content) ? r.content.filter(isObject) : [], ...(r.structuredContent !== undefined ? { structured: r.structuredContent } : {}), isError: r.isError === true };
  }

  private async notify(method: string, params: object, ms: number, signal?: AbortSignal): Promise<void> {
    // Not `AbortSignal.timeout`: inside `any` it can be collected, and then the limit never comes (Node 20, `timeouts.test.ts`).
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), ms);
    try {
      await this.wire?.send({ jsonrpc: "2.0", method, params }, signal ? AbortSignal.any([signal, limit.signal]) : limit.signal);
    } catch (e) {
      if (signal?.aborted) throw new McpError("cancelled", "the call was stopped");
      throw e instanceof McpError ? e : new McpError("unreachable", "the MCP server cannot be reached");
    } finally {
      clearTimeout(timer);
    }
  }

  private async request(method: string, params: object, ms: number, signal?: AbortSignal, masked = true): Promise<unknown> {
    if (this.ended) throw this.ended;
    if (signal?.aborted) throw new McpError("cancelled", "the call was stopped");
    const id = this.next++;
    const stop = new AbortController();
    let quit = () => {};
    const answer = new Promise<unknown>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      const give = (e: McpError) => {
        if (!this.waiting.has(id)) return;
        reject(e);
        stop.abort();
        // The spec forbids taking `initialize` back.
        if (method !== "initialize") void this.notify("notifications/cancelled", { requestId: id, reason: e.code }, 2_000).catch(() => {});
      };
      const timer = setTimeout(() => give(new McpError("timeout", "the MCP server did not answer in time")), ms);
      const aborted = () => give(new McpError("cancelled", "the call was stopped; the MCP server may have done it already"));
      signal?.addEventListener("abort", aborted, { once: true });
      quit = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", aborted);
        this.waiting.delete(id);
        // An event stream can stay open behind the answer.
        stop.abort();
      };
      this.wire!.send({ jsonrpc: "2.0", id, method, params }, stop.signal).then(
        () => {
          // Over HTTP the answer is there by now, or it never comes.
          if (this.http) reject(new McpError("bad_answer", "the MCP server did not answer the request"));
        },
        (e: unknown) => reject(e instanceof McpError ? e : new McpError("unreachable", "the MCP server cannot be reached")),
      );
    });
    try {
      const r = await answer;
      return masked ? this.mask(r) : r;
    } finally {
      quit();
    }
  }

  private replies = 0;

  private take(m: Msg): void {
    if (m.method !== undefined) {
      if (m.method === "notifications/tools/list_changed") this.saidChanged = true;
      if (m.id === undefined || m.id === null || this.replies >= MAX_REPLIES) return;
      this.replies++;
      // A server may ask whether we are there. All else it could ask for (files, the user, a model) it does not get.
      const reply = m.method === "ping" ? { result: {} } : { error: { code: -32601, message: "not supported" } };
      void this.wire?.send({ jsonrpc: "2.0", id: m.id, ...reply }, AbortSignal.timeout(5_000)).catch(() => {}).finally(() => this.replies--);
      return;
    }
    const w = typeof m.id === "number" ? this.waiting.get(m.id) : undefined;
    if (!w) return;
    if (m.error) w.reject(new McpError("server_error", "the MCP server refused the request", typeof m.error.message === "string" ? this.mask(m.error.message).slice(0, 4_000) || undefined : undefined));
    else w.resolve(m.result);
  }

  private end(e: McpError): void {
    if (this.ended) return;
    this.ended = e;
    for (const w of [...this.waiting.values()]) w.reject(e);
  }
}
