// The sandbox's only way out (T-280.3, docs/security/permissions.md → Sandbox). One per job, on a fixed port: the
// sandbox's port filter opens just this one below 49152, and holding it means "an away job runs on this PC".
// - CONNECT: hosts listed by exact name, port 443, with the job's password, and only when the TLS hello names the
//   same host. Without that check api.anthropic.com also reaches other sites on the same CDN.
// - GET /npm/…: the npm registry, tarball links rewritten to this address. Nothing can be published.
// - GET /gh/electron/electron/releases/download/…: Electron, redirects followed here.
// Nothing the sandbox names is written to disk.
import { randomBytes, timingSafeEqual } from "node:crypto";
import http from "node:http";
import net from "node:net";
import { Readable } from "node:stream";

/** Also in the sandbox's port filter (`native/sandbox/src/win/loopback.rs`). */
export const PROXY_PORT = 47616;
const REGISTRY = "https://registry.npmjs.org";
const HELLO_MAX = 64 * 1024;
const HELLO_WAIT_MS = 10_000;
/** Encrypted Client Hello: the name in the clear is not the one asked for. */
const ECH = 0xfe0d;

/** What the proxy let through or refused, for the job's record. */
export interface ProxyEvent {
  kind: "connect" | "npm" | "github" | "http";
  ok: boolean;
  target: string;
  why?: string;
}

export interface ProxyOptions {
  /** Hosts `CONNECT` may reach, by exact name. */
  hosts: readonly string[];
  log?: (e: ProxyEvent) => void;
  /** Tests: another port (0 = any), outgoing connections and downloads. */
  port?: number;
  connect?: (host: string) => net.Socket;
  fetchFn?: typeof fetch;
}

export interface JobProxy {
  readonly port: number;
  /** Variables that send every program in the sandbox through this proxy. */
  readonly env: Record<string, string>;
  close(): Promise<void>;
}

export interface Hello {
  /** Server name in the clear, lowercase; `null` when there is none or this is no TLS hello. */
  name: string | null;
  ech: boolean;
}

const NOT_TLS: Hello = { name: null, ech: false };

/** Read a TLS ClientHello; `undefined` when more bytes are needed. */
export function readHello(buf: Buffer): Hello | undefined {
  if (buf.length < 1) return undefined;
  if (buf[0] !== 0x16) return NOT_TLS;
  // A hello can be cut into several records: join their contents first.
  const parts: Buffer[] = [];
  let at = 0;
  let have = 0;
  let need = 4;
  while (have < need) {
    if (buf.length < at + 5) return undefined;
    if (buf[at] !== 0x16) return NOT_TLS;
    const len = buf.readUInt16BE(at + 3);
    if (len === 0) return NOT_TLS;
    if (buf.length < at + 5 + len) return undefined;
    parts.push(buf.subarray(at + 5, at + 5 + len));
    have += len;
    at += 5 + len;
    const joined = Buffer.concat(parts);
    if (joined.length >= 4) {
      if (joined[0] !== 1) return NOT_TLS; // not a ClientHello
      need = 4 + joined.readUIntBE(1, 3);
    }
  }
  const h = Buffer.concat(parts);
  const out: Hello = { name: null, ech: false };
  try {
    let p = 4 + 2 + 32;
    p += 1 + h.readUInt8(p); // session id
    p += 2 + h.readUInt16BE(p); // cipher suites
    p += 1 + h.readUInt8(p); // compression
    const end = p + 2 + h.readUInt16BE(p);
    for (p += 2; p + 4 <= end; ) {
      const type = h.readUInt16BE(p);
      const len = h.readUInt16BE(p + 2);
      p += 4;
      if (type === ECH) out.ech = true;
      if (type === 0 && h.readUInt8(p + 2) === 0) out.name = h.toString("latin1", p + 5, p + 5 + h.readUInt16BE(p + 3)).toLowerCase();
      p += len;
    }
  } catch {
    return NOT_TLS; // malformed
  }
  return out;
}

/** A package, a version of it, its tarball, or `/-/npm/v1/attestations/<name>@<version>` (pnpm 12): plain names, `%2f` only between scope and name, no `..`, no query. */
export function npmPath(url: string): string | null {
  const p = url.slice("/npm".length);
  if (p.length > 400 || !/^(\/(?:%40|@)?[A-Za-z0-9_~-][A-Za-z0-9._~+@-]*(?:%2[fF][A-Za-z0-9_~-][A-Za-z0-9._~+@-]*)?)+$/.test(p)) return null;
  return p.replace(/%40/g, "@");
}

const ELECTRON = /^\/gh(\/electron\/electron\/releases\/download\/[A-Za-z0-9][\w.+-]*\/[A-Za-z0-9][\w.+-]*)$/;

/** Rejects with `code: "EADDRINUSE"` when the port is taken. */
export function startProxy(o: ProxyOptions): Promise<JobProxy> {
  const password = randomBytes(18).toString("base64url");
  const hosts = new Set(o.hosts.map((h) => h.toLowerCase()));
  const wanted = Buffer.from(`Basic ${Buffer.from(`job:${password}`).toString("base64")}`);
  const log = o.log ?? (() => {});
  const get = o.fetchFn ?? fetch;
  const dial = o.connect ?? ((host: string) => net.connect(443, host));
  const tunnels = new Set<net.Socket>();
  let self = "";

  const authorized = (req: http.IncomingMessage) => {
    const got = Buffer.from(req.headers["proxy-authorization"] ?? "");
    return got.length === wanted.length && timingSafeEqual(got, wanted);
  };

  async function serve(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = req.url ?? "";
    const refuse = (code: number, why: string) => {
      log({ kind: "http", ok: false, target: `${req.method} ${url.slice(0, 200)}`, why });
      if (res.headersSent) return void res.destroy();
      res.writeHead(code, { "content-type": "text/plain" }).end(`5ilence sandbox: ${why}\n`);
    };
    // A page in the user's own browser can reach this port too; it always says where it comes from.
    if (req.headers.origin !== undefined || req.headers["sec-fetch-site"] !== undefined || req.headers.host !== self) return refuse(403, "not a request of the sandbox");
    if (req.method !== "GET" && req.method !== "HEAD") return refuse(405, "download only");
    const npm = url.startsWith("/npm/") ? npmPath(url) : null;
    const electron = ELECTRON.exec(url)?.[1];
    if (npm === null && !electron) return refuse(404, "nothing here");
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    try {
      const target = npm !== null ? `${REGISTRY}${npm}` : `https://github.com${electron}`;
      const r = await get(target, { method: req.method, headers: { accept: req.headers.accept ?? "*/*" }, redirect: npm !== null ? "error" : "follow", signal: gone.signal });
      log({ kind: npm !== null ? "npm" : "github", ok: r.ok, target: npm ?? electron! });
      const type = r.headers.get("content-type") ?? "application/octet-stream";
      if (npm !== null && type.includes("json")) {
        // Links to the registry would end up in the lockfile, and the sandbox cannot reach them.
        const text = (await r.text()).replaceAll(`${REGISTRY}/`, `http://${self}/npm/`);
        res.writeHead(r.status, { "content-type": type }).end(text);
        return;
      }
      res.writeHead(r.status, { "content-type": type });
      if (!r.body) return void res.end();
      Readable.fromWeb(r.body as never).on("error", () => res.destroy()).pipe(res);
    } catch (e) {
      if (gone.signal.aborted) return; // the program there did not wait for it (npm's own update check)
      const cause = (e as { cause?: { code?: string } }).cause;
      refuse(502, String(cause?.code ?? (e instanceof Error ? e.message : e)));
    }
  }

  const server = http.createServer((req, res) => void serve(req, res));
  server.on("clientError", (_e, socket) => socket.destroy());

  server.on("connect", (req, client: net.Socket, first: Buffer) => {
    tunnels.add(client);
    client.on("close", () => tunnels.delete(client));
    client.on("error", () => {});
    const target = req.url ?? "";
    const host = target.replace(/:\d+$/, "").toLowerCase();
    const refuse = (status: string, why: string) => {
      log({ kind: "connect", ok: false, target: target.slice(0, 200), why });
      client.end(`HTTP/1.1 ${status}\r\n${status.startsWith("407") ? 'Proxy-Authenticate: Basic realm="5ilence"\r\n' : ""}Content-Length: 0\r\n\r\n`);
    };
    if (!authorized(req)) return refuse("407 Proxy Authentication Required", "no password");
    if (!target.endsWith(":443") || !hosts.has(host)) return refuse("403 Forbidden", "host not on the list");
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    const cut = (why: string) => {
      log({ kind: "connect", ok: false, target: host, why });
      client.destroy();
    };
    let hello = first;
    const timer = setTimeout(() => cut("no TLS hello"), HELLO_WAIT_MS);
    client.on("close", () => clearTimeout(timer));
    const look = () => {
      const seen = readHello(hello);
      if (seen === undefined && hello.length < HELLO_MAX) return;
      clearTimeout(timer);
      client.off("data", more);
      if (seen?.ech) return cut("TLS hides the name it asks for");
      if (seen?.name !== host) return cut(`TLS asks for ${seen?.name ?? "no name"}`);
      client.pause();
      const up = dial(host);
      tunnels.add(up);
      up.on("connect", () => {
        log({ kind: "connect", ok: true, target: host });
        up.write(hello);
        client.pipe(up).pipe(client);
      });
      up.on("error", () => client.destroy());
      up.on("close", () => {
        tunnels.delete(up);
        client.destroy();
      });
      client.on("close", () => up.destroy());
    };
    const more = (d: Buffer) => {
      hello = Buffer.concat([hello, d]);
      look();
    };
    client.on("data", more);
    if (hello.length) look();
  });

  return new Promise((ok, no) => {
    server.once("error", no);
    server.listen({ port: o.port ?? PROXY_PORT, host: "127.0.0.1", exclusive: true }, () => {
      server.off("error", no);
      server.on("error", () => {});
      const port = (server.address() as net.AddressInfo).port;
      self = `127.0.0.1:${port}`;
      const through = `http://job:${password}@${self}`;
      ok({
        port,
        env: {
          HTTPS_PROXY: through,
          HTTP_PROXY: through,
          NO_PROXY: "127.0.0.1,localhost",
          npm_config_registry: `http://${self}/npm/`,
          pnpm_config_registry: `http://${self}/npm/`, // pnpm 12 reads only this one
          ELECTRON_MIRROR: `http://${self}/gh/electron/electron/releases/download/`,
        },
        close: () =>
          new Promise<void>((done) => {
            for (const s of tunnels) s.destroy();
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    });
  });
}
