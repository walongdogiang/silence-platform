// Core tools for agy (T-152.5). agy only talks MCP to servers it starts itself, so it starts a small
// stdio bridge (`packages/core/bridge/agy-mcp-bridge.mjs`) that forwards to this server over a named
// pipe (Windows) or a Unix socket in a private temp folder — never a network port (docs/threat-model.md).
//
// The decision happens earlier, when agy asks `session/request_permission` (the adapter calls
// `decide` and leaves a ticket here). A call from the bridge runs only against a matching ticket, once:
// a missing token, a missing ticket or other arguments run nothing. A refused call answers with the
// reason, so the model reads it in its turn (as on Claude and Codex) instead of agy ending the turn.
//
// agy cancels an MCP call after ~180 s (measured on 1.5.25; MCP progress does not extend it). A call
// still running after `waitMs` is parked: the answer says so, and `core_wait {id}` waits again.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { coreToolSchema } from "../shared/coreToolSchema.js";
import type { CoreTool, CoreToolImage } from "../types.js";

/** Tool agy calls to keep waiting for a parked call. Runs nothing new, so it is not judged again. */
export const WAIT_TOOL = "core_wait";

/** Under agy's ~180 s MCP deadline, with room for the round trip. */
export const DEFAULT_WAIT_MS = 150_000;

/** Images (a browser screenshot, T-152.4) ride along to the bridge, also through a parked call. */
type Result = { text: string; isError?: boolean; images?: CoreToolImage[] };
/**
 * What the core decided since the last prompt for one tool with the same arguments. Nothing in a bridge call says which
 * permission request it belongs to, so identical calls share one entry.
 */
interface Tickets {
  /** Approved arguments not used yet: each runs one call. */
  approved: Array<Record<string, unknown>>;
  /** Why the last refusal was, for a call without an approval. */
  denied?: string;
}

const WAIT_DEF = {
  name: WAIT_TOOL,
  description: "Wait for a 5ilence tool call that is still running (its answer gave the id). Call it again while it says still running.",
  inputSchema: { type: "object", properties: { id: { type: "string", description: "The id from the still-running answer." } }, required: ["id"] },
};

/** Only the parameters the tool declares (agy adds its own keys, e.g. `toolSummary`). */
function declared(tool: CoreTool, args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(tool.params).sort()) if (args[k] !== undefined) out[k] = args[k];
  return out;
}

const keyOf = (name: string, args: Record<string, unknown>) => `${name}\n${JSON.stringify(args)}`;

/** Path of a fresh local endpoint: a named pipe on Windows, a socket in a 0700 temp folder elsewhere. */
function endpoint(): { path: string; dir?: string } {
  const id = randomBytes(12).toString("hex");
  if (process.platform === "win32") return { path: `\\\\.\\pipe\\silence-agy-${id}` };
  const dir = mkdtempSync(path.join(tmpdir(), "silence-agy-"));
  return { path: path.join(dir, "core.sock"), dir };
}

export class CoreToolPipe {
  readonly token = randomBytes(32).toString("hex");
  private server: net.Server | undefined;
  private ep: { path: string; dir?: string } | undefined;
  private readonly tickets = new Map<string, Tickets>();
  private readonly parked = new Map<string, Promise<Result>>();
  private readonly sockets = new Set<net.Socket>();

  constructor(
    private readonly tools: CoreTool[],
    private readonly waitMs = DEFAULT_WAIT_MS,
  ) {}

  get path(): string {
    if (!this.ep) throw new Error("core tool pipe not listening");
    return this.ep.path;
  }

  has(name: string): boolean {
    return name === WAIT_TOOL || this.tools.some((t) => t.name === name);
  }

  async listen(): Promise<string> {
    const ep = endpoint();
    const server = net.createServer((sock) => this.serve(sock));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(ep.path, () => {
        server.off("error", reject);
        resolve();
      });
    });
    this.server = server;
    this.ep = ep;
    return ep.path;
  }

  /**
   * The core's decision for one call agy asked to run (`args` as agy sent them). A refusal takes back every
   * unused approval of the same call: agy may never have made the call approved before, and that approval must
   * not run the one just refused (T-263). Identical calls in flight are then refused too: they cannot be told apart.
   */
  ticket(name: string, args: Record<string, unknown>, decision: { allow: true } | { allow: false; reason: string }): void {
    const tool = this.tools.find((t) => t.name === name);
    if (!tool) return;
    const a = declared(tool, args);
    const k = keyOf(name, a);
    const t = this.tickets.get(k) ?? { approved: [] };
    if (decision.allow) t.approved.push(a);
    else {
      t.approved = [];
      t.denied = decision.reason;
    }
    this.tickets.set(k, t);
  }

  /** Forget unused tickets (agy gets a new prompt: the calls they were for are over). */
  dropTickets(): void {
    this.tickets.clear();
  }

  /** Forget unused tickets and parked calls (end of turn). A parked call keeps running to its end. */
  clear(): void {
    this.dropTickets();
    this.parked.clear();
  }

  close(): void {
    this.clear();
    for (const s of this.sockets) s.destroy();
    this.server?.close();
    this.server = undefined;
    if (this.ep?.dir) {
      try {
        rmSync(this.ep.dir, { recursive: true, force: true });
      } catch {
        /* temp folder: best effort */
      }
    }
  }

  /** Tool list for the bridge's `tools/list`. */
  list(): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> {
    // No `additionalProperties: false`: agy adds its own `toolSummary` to every MCP call's arguments.
    return [...this.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: { ...coreToolSchema(t), additionalProperties: true } })), WAIT_DEF];
  }

  /** One `tools/call` from the bridge. */
  async call(name: string, rawArgs: Record<string, unknown>): Promise<Result> {
    if (name === WAIT_TOOL) {
      const id = typeof rawArgs.id === "string" ? rawArgs.id : "";
      const p = this.parked.get(id);
      if (!p) return { text: `no running 5ilence call with id ${JSON.stringify(id)} (it finished and was read, or the turn ended)`, isError: true };
      return this.waitFor(id, p);
    }
    const tool = this.tools.find((t) => t.name === name);
    if (!tool) return { text: `unknown tool ${name}`, isError: true };
    const t = this.tickets.get(keyOf(name, declared(tool, rawArgs)));
    const args = t?.approved.shift();
    if (!args) return { text: t?.denied !== undefined ? `denied by 5ilence: ${t.denied}` : `not approved by 5ilence: ${name} with these arguments was not asked for`, isError: true };
    const run = tool.run(args).then(
      (r): Result => ({ text: r.text, ...(r.isError ? { isError: true } : {}), ...(r.images?.length ? { images: r.images } : {}) }),
      (e: unknown): Result => ({ text: `${name} failed: ${e instanceof Error ? e.message : String(e)}`, isError: true }),
    );
    return this.waitFor(randomBytes(6).toString("hex"), run);
  }

  private async waitFor(id: string, p: Promise<Result>): Promise<Result> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), this.waitMs)));
    const r = await Promise.race([p, late]);
    clearTimeout(timer);
    if (r) {
      this.parked.delete(id);
      return r;
    }
    this.parked.set(id, p);
    return { text: `still running (id ${id}). Call ${WAIT_TOOL} with {"id":"${id}"} to wait for its result; do not call the tool again.` };
  }

  private serve(sock: net.Socket): void {
    this.sockets.add(sock);
    sock.on("close", () => this.sockets.delete(sock));
    sock.on("error", () => {});
    sock.setEncoding("utf8");
    let buf = "";
    sock.on("data", (chunk: string) => {
      buf += chunk;
      if (buf.length > 4_000_000) return void sock.destroy();
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) void this.onLine(sock, line);
      }
    });
  }

  private tokenOk(t: unknown): boolean {
    if (typeof t !== "string") return false;
    const a = Buffer.from(t);
    const b = Buffer.from(this.token);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private async onLine(sock: net.Socket, line: string): Promise<void> {
    let m: { id?: unknown; token?: unknown; op?: unknown; tool?: unknown; args?: unknown };
    try {
      m = JSON.parse(line) as typeof m;
    } catch {
      return void sock.destroy();
    }
    if (!this.tokenOk(m.token)) return void sock.destroy();
    const send = (body: Record<string, unknown>) => {
      if (!sock.destroyed) sock.write(`${JSON.stringify({ id: m.id, ...body })}\n`);
    };
    if (m.op === "list") return send({ result: { tools: this.list() } });
    if (m.op === "call" && typeof m.tool === "string") {
      const args = m.args && typeof m.args === "object" && !Array.isArray(m.args) ? (m.args as Record<string, unknown>) : {};
      return send({ result: await this.call(m.tool, args) });
    }
    send({ error: "unknown op" });
  }
}
