// The way from a small bridge process, which an AI starts as its MCP server, back into the core: a named pipe (Windows) or a Unix socket
// in a private temp folder, never a network port (docs/threat-model.md). One JSON message per line. Whoever knows the token can speak;
// that is not enough to run anything, see `CoreToolPipe` (agy) and `mcp/chat.ts` (tickets).
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The bridge (outside `src`, so `src` and `dist` both reach it). */
export const BRIDGE = fileURLToPath(new URL("../../../bridge/agy-mcp-bridge.mjs", import.meta.url));

/** What one bridge may see and call. */
export interface PipeTools {
  list(): unknown[];
  /** Must not throw for what the caller sent. `signal`: the bridge is gone. */
  call(tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<object>;
}

const MAX_LINE = 4_000_000;
const MAX_UNREAD = 32 * 1024 * 1024;

export class LocalPipe {
  private server: net.Server | undefined;
  private ep: { path: string; dir?: string } | undefined;
  private readonly sockets = new Set<net.Socket>();
  /** By its token, so that a bridge cannot choose whose tools it gets. */
  private readonly served: Array<{ token: Buffer; tools: PipeTools }> = [];

  constructor(private readonly kind: string) {}

  /** Serves `tools` to whoever has the token that comes back. */
  add(tools: PipeTools): string {
    const token = randomBytes(32).toString("hex");
    this.served.push({ token: Buffer.from(token), tools });
    return token;
  }

  get path(): string {
    if (!this.ep) throw new Error("core tool pipe not listening");
    return this.ep.path;
  }

  /** The variables a bridge is started with. The core runs as Node or in Electron's utility process: without the first one, Electron would open an app. */
  env(token: string): Record<string, string> {
    return { ELECTRON_RUN_AS_NODE: "1", SILENCE_CORE_PIPE: this.path, SILENCE_CORE_TOKEN: token };
  }

  async listen(): Promise<string> {
    const id = randomBytes(12).toString("hex");
    const dir = process.platform === "win32" ? undefined : mkdtempSync(path.join(tmpdir(), `silence-${this.kind}-`));
    const at = dir ? path.join(dir, "core.sock") : `\\\\.\\pipe\\silence-${this.kind}-${id}`;
    const server = net.createServer((sock) => this.serve(sock));
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(at, () => {
          server.off("error", reject);
          resolve();
        });
      });
    } catch (e) {
      if (dir) rmSync(dir, { recursive: true, force: true });
      throw e;
    }
    // Later on nobody waits for it, and an error without a listener ends the core with every chat.
    server.on("error", (e) => console.warn(`[core] pipe for ${this.kind}: ${e.message}`));
    this.server = server;
    this.ep = { path: at, ...(dir ? { dir } : {}) };
    return at;
  }

  close(): void {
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

  private serve(sock: net.Socket): void {
    const gone = new AbortController();
    this.sockets.add(sock);
    sock.on("close", () => {
      this.sockets.delete(sock);
      gone.abort();
    });
    sock.on("error", () => {});
    sock.setEncoding("utf8");
    let buf = "";
    sock.on("data", (chunk: string) => {
      buf += chunk;
      if (buf.length > MAX_LINE) return void sock.destroy();
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        // Whatever goes wrong with one line costs this connection, not the core.
        if (line) this.onLine(sock, line, gone.signal).catch(() => sock.destroy());
      }
    });
  }

  private toolsOf(token: unknown): PipeTools | undefined {
    if (typeof token !== "string") return undefined;
    const a = Buffer.from(token);
    return this.served.find((s) => a.length === s.token.length && timingSafeEqual(a, s.token))?.tools;
  }

  private async onLine(sock: net.Socket, line: string, signal: AbortSignal): Promise<void> {
    const m = JSON.parse(line) as { id?: unknown; token?: unknown; op?: unknown; tool?: unknown; args?: unknown } | null;
    const tools = this.toolsOf(m?.token);
    if (!m || !tools) return void sock.destroy();
    const send = (body: Record<string, unknown>) => {
      // Somebody who asks and does not read would fill the memory of the core.
      if (sock.writableLength > MAX_UNREAD) return void sock.destroy();
      if (!sock.destroyed) sock.write(`${JSON.stringify({ id: m.id, ...body })}\n`);
    };
    if (m.op === "list") return send({ result: { tools: tools.list() } });
    if (m.op === "call" && typeof m.tool === "string") {
      const args = m.args && typeof m.args === "object" && !Array.isArray(m.args) ? (m.args as Record<string, unknown>) : {};
      return send({ result: await tools.call(m.tool, args, signal) });
    }
    send({ error: "unknown op" });
  }
}
