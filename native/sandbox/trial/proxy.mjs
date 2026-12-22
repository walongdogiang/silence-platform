// The sandbox's only way out (trial version; the real one belongs in packages/core).
//   node trial/proxy.mjs --port 47616 --password x --allow api.anthropic.com,... [--log file]
// - CONNECT: only to hosts listed by exact name, port 443, and only when the TLS hello names the
//   same host. Without that check, api.openai.com also reaches discord.com on the same CDN.
// - GET /npm/…  the npm registry, tarball links rewritten to this address. Nothing can be published.
// - GET /gh/<owner>/<repo>/releases/download/…  GitHub release files (Electron), redirects followed here.
import http from "node:http";
import net from "node:net";
import { appendFileSync } from "node:fs";
import { Readable } from "node:stream";
import { timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";

const HELLO_MAX = 64 * 1024;
const HELLO_WAIT_MS = 10_000;

/** Host in a TLS ClientHello: a name, `null` when there is none, `undefined` when more bytes are needed. */
export function serverName(buf) {
  if (buf.length < 1) return undefined;
  if (buf[0] !== 0x16) return null; // not a TLS handshake
  // A hello can be cut into several records: join their contents first.
  const parts = [];
  let at = 0, have = 0, need = 4;
  while (have < need) {
    if (buf.length < at + 5) return undefined;
    if (buf[at] !== 0x16) return null;
    const len = buf.readUInt16BE(at + 3);
    if (buf.length < at + 5 + len) return undefined;
    parts.push(buf.subarray(at + 5, at + 5 + len));
    have += len;
    at += 5 + len;
    const joined = Buffer.concat(parts);
    if (joined.length >= 4) {
      if (joined[0] !== 1) return null; // not a ClientHello
      need = 4 + joined.readUIntBE(1, 3);
    }
  }
  const h = Buffer.concat(parts);
  try {
    let p = 4 + 2 + 32;
    p += 1 + h[p]; // session id
    p += 2 + h.readUInt16BE(p); // cipher suites
    p += 1 + h[p]; // compression
    const end = p + 2 + h.readUInt16BE(p);
    for (p += 2; p + 4 <= end; ) {
      const type = h.readUInt16BE(p), len = h.readUInt16BE(p + 2);
      p += 4;
      if (type === 0 && h[p + 2] === 0) return h.toString("latin1", p + 5, p + 5 + h.readUInt16BE(p + 3)).toLowerCase();
      p += len;
    }
  } catch {
    /* malformed */
  }
  return null;
}

export function createProxy({ port, password, allow, log = () => {} }) {
  const hosts = new Set(allow.map((h) => h.toLowerCase()));
  const wanted = Buffer.from(`Basic ${Buffer.from(`job:${password}`).toString("base64")}`);
  const authorized = (req) => {
    const got = Buffer.from(req.headers["proxy-authorization"] ?? "");
    return got.length === wanted.length && timingSafeEqual(got, wanted);
  };

  const server = http.createServer(async (req, res) => {
    const refuse = (code, why) => {
      log({ kind: "http", ok: false, method: req.method, url: req.url, why });
      res.writeHead(code, { "content-type": "text/plain" }).end(`5ilence sandbox: ${why}\n`);
    };
    if (/^https?:/i.test(req.url)) return refuse(403, "plain http is closed");
    if (req.method !== "GET" && req.method !== "HEAD") return refuse(405, "download only");
    const self = `http://127.0.0.1:${server.address().port}`;
    try {
      if (req.url.startsWith("/npm/")) {
        const path = req.url.slice(4);
        const r = await fetch(`https://registry.npmjs.org${path}`, { method: req.method, headers: { accept: req.headers.accept ?? "*/*" } });
        log({ kind: "npm", ok: r.ok, path });
        const type = r.headers.get("content-type") ?? "application/octet-stream";
        if (type.includes("json")) {
          const text = (await r.text()).replaceAll("https://registry.npmjs.org/", `${self}/npm/`);
          return res.writeHead(r.status, { "content-type": type }).end(text);
        }
        res.writeHead(r.status, { "content-type": type });
        return r.body ? Readable.fromWeb(r.body).on("error", () => res.destroy()).pipe(res) : res.end();
      }
      const gh = /^\/gh(\/[\w.-]+\/[\w.-]+\/releases\/download\/[\w.+-]+\/[\w.+-]+)$/.exec(req.url);
      if (gh) {
        const r = await fetch(`https://github.com${gh[1]}`, { method: req.method });
        log({ kind: "github", ok: r.ok, path: gh[1] });
        res.writeHead(r.status, { "content-type": "application/octet-stream" });
        return r.body ? Readable.fromWeb(r.body).on("error", () => res.destroy()).pipe(res) : res.end();
      }
    } catch (e) {
      return refuse(502, String(e?.cause?.code ?? e));
    }
    refuse(404, "nothing here");
  });

  server.on("connect", (req, client, first) => {
    client.on("error", () => {});
    const [host, p] = [req.url.replace(/:\d+$/, "").toLowerCase(), req.url.match(/:(\d+)$/)?.[1]];
    const refuse = (status, why) => {
      log({ kind: "connect", ok: false, host: req.url, why });
      client.end(`HTTP/1.1 ${status}\r\n${status.startsWith("407") ? 'Proxy-Authenticate: Basic realm="5ilence"\r\n' : ""}Content-Length: 0\r\n\r\n`);
    };
    if (!authorized(req)) return refuse("407 Proxy Authentication Required", "no password");
    if (p !== "443" || !hosts.has(host)) return refuse("403 Forbidden", "host not on the list");
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    let hello = first;
    const cut = (why) => {
      log({ kind: "connect", ok: false, host, why });
      client.destroy();
    };
    const timer = setTimeout(() => cut("no TLS hello"), HELLO_WAIT_MS);
    const look = () => {
      const name = serverName(hello);
      if (name === undefined && hello.length < HELLO_MAX) return;
      clearTimeout(timer);
      client.off("data", more);
      if (name !== host) return cut(`TLS asks for ${name ?? "no name"}`);
      client.pause();
      const up = net.connect(443, host, () => {
        log({ kind: "connect", ok: true, host });
        up.write(hello);
        client.pipe(up).pipe(client);
      });
      up.on("error", () => client.destroy());
      client.on("close", () => up.destroy());
    };
    const more = (d) => {
      hello = Buffer.concat([hello, d]);
      look();
    };
    client.on("data", more);
    if (hello.length) look();
  });
  return new Promise((ok, no) => server.once("error", no).listen(port, "127.0.0.1", () => ok(server)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const opt = (name, or) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : or);
  const file = opt("log");
  const server = await createProxy({
    port: Number(opt("port", "47616")),
    password: opt("password", ""),
    allow: opt("allow", "").split(",").filter(Boolean),
    log: (e) => (file ? appendFileSync(file, `${JSON.stringify({ t: new Date().toISOString(), ...e })}\n`) : console.log(JSON.stringify(e))),
  });
  console.log(`listening on 127.0.0.1:${server.address().port}`);
}
