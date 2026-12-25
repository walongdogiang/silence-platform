// Remote clients (roadmap 4.1, T-014): the same JSON-RPC API over WebSocket, for the phone PWA that
// `tailscale serve` exposes on the user's tailnet; the same port serves that web app's files (T-015.2). Off by default; listens on 127.0.0.1 only, never the LAN.
// A client must send the token as a WebSocket subprotocol (`auth.<token>`) next to `silence.v1`; the core
// keeps only its sha256, so a process reading `remote.json` cannot use it. What a remote client may call
// is `REMOTE_ALLOW`: no permission mode, no terminal, no files, no Bypass. Of the away jobs it may
// look and stop (T-280.10), and give one, answer and go on in projects the user allowed in Studio (T-280.7, `phone/settings.ts`);
// push a result to GitHub only with the user's PIN as well (T-280.14); not take a result or throw it away. Whether it may
// write in chats, or allow a step that waits there (T-327.4; never for good), are the user's switches there too.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { lstatSync, readdirSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import path from "node:path";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { ErrorCodes, type RpcMessage, type Transport } from "./jsonrpc.js";

/** Fixed, so `tailscale serve` can point at it once. */
export const REMOTE_PORT_DEFAULT = 47615;
export const REMOTE_HOST = "127.0.0.1";
export const REMOTE_PATH = "/rpc";
export const REMOTE_PROTOCOL = "silence.v1";
const AUTH_PREFIX = "auth.";
/** Largest message a client may send (a prompt with images). */
export const REMOTE_MAX_PAYLOAD = 16 * 1024 * 1024;
/** A client that reads slower than the core writes is dropped past this, instead of growing memory. */
export const REMOTE_MAX_BUFFERED = 8 * 1024 * 1024;
/** Ping every client this often; one that has not answered the last ping by the next is dropped (T-015). */
export const REMOTE_HEARTBEAT_MS = 30_000;

/**
 * Methods a remote client may call. `session.create` only attaches to a chat already running in this
 * core and `session.prompt` refuses Bypass chats (core.ts, manager.ts).
 */
export const REMOTE_ALLOW: ReadonlySet<string> = new Set([
  "core.ping",
  "core.info",
  "session.list",
  "session.states",
  "session.create",
  "session.prompt",
  "session.abort",
  "session.answer",
  "session.permission",
  "session.history",
  "job.list",
  "job.get",
  "job.diff",
  "job.stop",
  "job.projects",
  "job.check",
  "job.start",
  "job.resume",
  "job.push_check",
  "job.push",
  "push.status",
  "push.subscribe",
  "push.unsubscribe",
  "push.test",
]);

interface RemoteConfig {
  enabled: boolean;
  /** sha256 (hex) of the token; the token itself is shown once and never stored. */
  tokenHash?: string;
}

export interface RemoteStatus {
  enabled: boolean;
  listening: boolean;
  port: number;
  /** Why it is not listening while enabled (port in use…). */
  error?: string;
}

export interface RemoteServerOptions {
  dataDir: string;
  /** Default `REMOTE_PORT_DEFAULT`; tests pass 0 for a free port. */
  port?: number;
  /**
   * The phone web app (T-015.2, `apps/studio/out/remote`): served over plain GET without the token (it holds
   * no secret); only files listed when the server starts listening. Missing = every page is a 404.
   */
  webDir?: string;
  /** Default `REMOTE_HEARTBEAT_MS`; tests pass less. */
  heartbeatMs?: number;
  /** Serve one authenticated client (attach it to the RPC server). */
  onClient: (transport: Transport) => void;
}

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest();

/** JSON over one WebSocket. `send` never throws: a gone or slow client is dropped, never the core. */
export function wsTransport(ws: WebSocket): Transport {
  const send = (msg: RpcMessage) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    let data: string;
    try {
      data = JSON.stringify(msg);
    } catch (e) {
      console.error(`[core] remote: could not serialize a message: ${(e as Error).message}`);
      return;
    }
    if (ws.bufferedAmount > REMOTE_MAX_BUFFERED) {
      ws.terminate();
      return;
    }
    ws.send(data, () => undefined);
  };
  return {
    send,
    onMessage: (cb) => {
      ws.on("message", (raw: RawData, isBinary: boolean) => {
        let msg: unknown;
        try {
          if (isBinary) throw new Error("binary");
          msg = JSON.parse(rawText(raw));
        } catch {
          send({ jsonrpc: "2.0", id: null, error: { code: ErrorCodes.ParseError, message: "parse error: send JSON text frames" } });
          return;
        }
        cb(msg);
      });
    },
    onClose: (cb) => {
      ws.on("close", () => cb());
    },
  };
}

function rawText(raw: RawData): string {
  if (Array.isArray(raw)) return Buffer.concat(raw).toString("utf8");
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString("utf8");
  return raw.toString("utf8");
}

export class RemoteServer {
  private readonly file: string;
  private readonly wantedPort: number;
  private config: RemoteConfig = { enabled: false };
  private http: Server | null = null;
  private readonly wss: WebSocketServer;
  private readonly clients = new Set<WebSocket>();
  /** Clients that answered the last ping (a phone that slept or lost its network does not). */
  private readonly alive = new WeakSet<WebSocket>();
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  /** URL path → file of the web app (never joined from a request path); listed again on a miss (a rebuild). */
  private web = new Map<string, string>();
  private webListedAt = 0;
  private error: string | undefined;
  /** `set` / `start` / `stop` run one at a time. */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly o: RemoteServerOptions) {
    this.file = path.join(o.dataDir, "remote.json");
    this.wantedPort = o.port ?? REMOTE_PORT_DEFAULT;
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: REMOTE_MAX_PAYLOAD,
      handleProtocols: (protocols) => (protocols.has(REMOTE_PROTOCOL) ? REMOTE_PROTOCOL : false),
    });
  }

  /** Read `remote.json` and listen when it is enabled and has a token. */
  start(): Promise<RemoteStatus> {
    return this.serial(async () => {
      this.config = await this.load();
      if (this.config.enabled && this.config.tokenHash) await this.listen();
      return this.status();
    });
  }

  status(): RemoteStatus {
    const addr = this.http?.address() as AddressInfo | null | undefined;
    return {
      enabled: this.config.enabled,
      listening: !!addr,
      port: addr?.port ?? this.wantedPort,
      ...(this.error ? { error: this.error } : {}),
    };
  }

  /**
   * Turn remote access on or off, or make a new token (`rotate`). A new token (also the first one) is in the
   * answer once and cannot be read back. Turning off or a new token disconnects every remote client.
   */
  set(p: { enabled?: boolean; rotate?: boolean }): Promise<RemoteStatus & { token?: string }> {
    return this.serial(async () => {
      const enabled = p.enabled ?? this.config.enabled;
      let token: string | undefined;
      if (p.rotate || (enabled && !this.config.tokenHash)) {
        token = randomBytes(32).toString("base64url");
        this.config = { ...this.config, tokenHash: sha256(token).toString("hex") };
        this.disconnectAll();
      }
      this.config = { ...this.config, enabled };
      await this.save();
      if (enabled) await this.listen();
      else await this.close();
      return { ...this.status(), ...(token ? { token } : {}) };
    });
  }

  /** Stop listening and drop every client; `remote.json` is kept. */
  stop(): Promise<void> {
    return this.serial(() => this.close());
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async load(): Promise<RemoteConfig> {
    try {
      const raw = JSON.parse(await readFile(this.file, "utf8")) as Partial<RemoteConfig>;
      const tokenHash = typeof raw.tokenHash === "string" && /^[0-9a-f]{64}$/.test(raw.tokenHash) ? raw.tokenHash : undefined;
      return { enabled: raw.enabled === true, ...(tokenHash ? { tokenHash } : {}) };
    } catch {
      return { enabled: false };
    }
  }

  private async save(): Promise<void> {
    await mkdir(this.o.dataDir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(this.config, null, 2) + "\n", { mode: 0o600 });
    await rename(tmp, this.file);
  }

  private listen(): Promise<void> {
    if (this.http) return Promise.resolve();
    this.error = undefined;
    this.listWeb();
    const http = createServer((req, res) => void this.serveWeb(req, res));
    http.on("upgrade", (req, socket: Socket, head) => this.upgrade(req, socket, head));
    http.on("clientError", (_e, socket) => socket.destroy());
    return new Promise<void>((resolve) => {
      const onError = (e: NodeJS.ErrnoException) => {
        this.error = e.code === "EADDRINUSE" ? `port ${this.wantedPort} is in use` : e.message;
        console.error(`[core] remote: cannot listen on ${REMOTE_HOST}:${this.wantedPort}: ${this.error}`);
        resolve();
      };
      http.once("error", onError);
      http.listen(this.wantedPort, REMOTE_HOST, () => {
        http.off("error", onError);
        http.on("error", (e) => console.error(`[core] remote: ${e.message}`));
        this.http = http;
        this.startHeartbeat();
        resolve();
      });
    });
  }

  private listWeb(): void {
    this.web = this.o.webDir ? listWebFiles(this.o.webDir) : new Map();
    this.webListedAt = Date.now();
  }

  /** The phone web app: exact paths from `web` only, GET/HEAD, strict headers. Anything else is a 404. */
  private async serveWeb(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const pathname = (req.url ?? "/").split("?")[0]!;
      const key = pathname === "/" ? "/index.html" : pathname;
      // A rebuild while the core runs renames the hashed bundles: list again, at most every 2 s.
      if (!this.web.has(key) && Date.now() - this.webListedAt > WEB_RELIST_MS) this.listWeb();
      const file = this.web.get(key);
      if (!file) return void res.writeHead(404, BASE_HEADERS).end();
      if (req.method !== "GET" && req.method !== "HEAD") return void res.writeHead(405, { ...BASE_HEADERS, Allow: "GET, HEAD" }).end();
      const body = await readFile(file);
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, {
        ...BASE_HEADERS,
        "Content-Type": CONTENT_TYPES[ext] ?? "application/octet-stream",
        "Content-Length": body.length,
        // Hashed bundles can be cached; the page and manifest always ask again so an update shows.
        "Cache-Control": pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
        ...(ext === ".html" ? { "Content-Security-Policy": webCsp(req.headers.host) } : {}),
      });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch {
      if (!res.headersSent) res.writeHead(404, BASE_HEADERS);
      res.end();
    }
  }

  private upgrade(req: IncomingMessage, socket: Socket, head: Buffer): void {
    socket.on("error", () => socket.destroy());
    const url = req.url ?? "";
    const pathname = url.split("?")[0];
    if (pathname !== REMOTE_PATH) return refuse(socket, 404, "Not Found");
    const offered = String(req.headers["sec-websocket-protocol"] ?? "")
      .split(",")
      .map((s) => s.trim());
    if (!offered.includes(REMOTE_PROTOCOL) || !this.tokenOk(offered.find((s) => s.startsWith(AUTH_PREFIX)))) {
      return refuse(socket, 401, "Unauthorized");
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.clients.add(ws);
      this.alive.add(ws);
      ws.on("pong", () => this.alive.add(ws));
      ws.on("error", () => ws.terminate());
      ws.on("close", () => this.clients.delete(ws));
      this.o.onClient(wsTransport(ws));
    });
  }

  private tokenOk(protocol: string | undefined): boolean {
    const hash = this.config.tokenHash;
    if (!this.config.enabled || !hash || !protocol) return false;
    return timingSafeEqual(sha256(protocol.slice(AUTH_PREFIX.length)), Buffer.from(hash, "hex"));
  }

  /** A dead socket (phone asleep, network gone) never closes by itself: ping, and drop it when silent. */
  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeat = setInterval(() => {
      for (const ws of this.clients) {
        if (!this.alive.has(ws)) {
          ws.terminate();
          continue;
        }
        this.alive.delete(ws);
        try {
          ws.ping();
        } catch {
          ws.terminate();
        }
      }
    }, this.o.heartbeatMs ?? REMOTE_HEARTBEAT_MS);
    this.heartbeat.unref?.();
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }

  private disconnectAll(): void {
    for (const ws of this.clients) ws.terminate();
    this.clients.clear();
  }

  private close(): Promise<void> {
    this.stopHeartbeat();
    this.disconnectAll();
    const http = this.http;
    this.http = null;
    this.error = undefined;
    if (!http) return Promise.resolve();
    return new Promise<void>((resolve) => {
      http.close(() => resolve());
      http.closeAllConnections();
    });
  }
}

const WEB_RELIST_MS = 2000;

const BASE_HEADERS = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" } as const;

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

/**
 * CSP of the web app page. The WebSocket goes back to the same host (`tailscale serve` name or 127.0.0.1):
 * named explicitly because older Safari does not count ws:/wss: as 'self'.
 */
export function webCsp(host: string | undefined): string {
  const ws = host && /^[A-Za-z0-9.\-]+(:\d{1,5})?$|^\[[0-9A-Fa-f:.]+\](:\d{1,5})?$/.test(host) ? ` ws://${host} wss://${host}` : "";
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "manifest-src 'self'",
    `connect-src 'self'${ws}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** Every file under `dir` (no dotfiles, no symlinks out), keyed by URL path (`/assets/x.js`). */
export function listWebFiles(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (abs: string, url: string, depth: number) => {
    if (depth > 4) return;
    let names: string[];
    try {
      names = readdirSync(abs);
    } catch {
      return;
    }
    for (const name of names) {
      if (name.startsWith(".")) continue;
      const file = path.join(abs, name);
      let st;
      try {
        st = lstatSync(file); // a symlink is skipped, never followed out of the folder
      } catch {
        continue;
      }
      if (st.isDirectory()) walk(file, `${url}${name}/`, depth + 1);
      else if (st.isFile() && CONTENT_TYPES[path.extname(name).toLowerCase()]) out.set(`${url}${name}`, file);
    }
  };
  walk(dir, "/", 0);
  return out;
}

function refuse(socket: Socket, code: number, text: string): void {
  socket.once("finish", () => socket.destroy());
  socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}
