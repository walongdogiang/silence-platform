import http from "node:http";
import net from "node:net";
import tls from "node:tls";
import { afterEach, describe, expect, it } from "vitest";
import { npmPath, readHello, startProxy, type JobProxy, type ProxyEvent, type ProxyOptions } from "./proxy.js";

const open: Array<{ close(): unknown }> = [];
afterEach(async () => {
  for (const o of open.splice(0)) await o.close();
});

async function proxy(o: Partial<ProxyOptions> = {}) {
  const events: ProxyEvent[] = [];
  const p = await startProxy({ hosts: ["api.anthropic.com"], port: 0, log: (e) => events.push(e), ...o });
  open.push(p);
  return { p, events };
}

/** The first bytes a TLS client sends when it asks for `servername`. */
function hello(servername: string | undefined): Promise<Buffer> {
  return new Promise((ok) => {
    const s = net.createServer((c) => {
      c.on("error", () => {});
      c.once("data", (d) => {
        ok(d);
        c.destroy();
        s.close();
      });
    });
    s.listen(0, "127.0.0.1", () => tls.connect({ port: (s.address() as net.AddressInfo).port, host: "127.0.0.1", ...(servername ? { servername } : {}) }).on("error", () => {}));
  });
}

/** Put an extension in front of the others and fix the lengths. */
function withExtension(h: Buffer, type: number): Buffer {
  let p = 5 + 4 + 2 + 32;
  p += 1 + h[p]!;
  p += 2 + h.readUInt16BE(p);
  p += 1 + h[p]!;
  const ext = Buffer.from([type >> 8, type & 255, 0, 2, 1, 2]);
  const out = Buffer.concat([h.subarray(0, p + 2), ext, h.subarray(p + 2)]);
  out.writeUInt16BE(h.readUInt16BE(p) + ext.length, p);
  out.writeUInt16BE(h.readUInt16BE(3) + ext.length, 3);
  out.writeUIntBE(h.readUIntBE(6, 3) + ext.length, 6, 3);
  return out;
}

const auth = (p: JobProxy) => `Basic ${Buffer.from(new URL(p.env.HTTPS_PROXY!).username + ":" + new URL(p.env.HTTPS_PROXY!).password).toString("base64")}`;

/** CONNECT, then send `bytes`; resolves with the status line and what came back until the end. */
function tunnel(p: JobProxy, target: string, bytes: Buffer | null, password: string | null = auth(p)): Promise<{ status: string; body: string }> {
  return new Promise((ok) => {
    const s = net.connect(p.port, "127.0.0.1", () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${password ? `Proxy-Authorization: ${password}\r\n` : ""}\r\n`));
    let got = "";
    let sent = false;
    s.on("error", () => {});
    s.on("data", (d) => {
      got += d.toString("latin1");
      if (!sent && bytes && got.startsWith("HTTP/1.1 200")) {
        sent = true;
        s.write(bytes);
      }
    });
    s.on("close", () => ok({ status: got.split("\r\n")[0]!, body: got.split("\r\n\r\n").slice(1).join("") }));
  });
}

function request(p: JobProxy, path: string, o: { method?: string; headers?: Record<string, string> } = {}): Promise<{ status: number; body: string }> {
  return new Promise((ok, no) => {
    http
      .request({ port: p.port, host: "127.0.0.1", path, method: o.method ?? "GET", headers: { host: `127.0.0.1:${p.port}`, ...o.headers }, agent: false }, (r) => {
        let body = "";
        r.on("data", (d) => (body += d));
        r.on("end", () => ok({ status: r.statusCode!, body }));
      })
      .on("error", no)
      .end();
  });
}

describe("TLS hello", () => {
  it("reads the name, whole or in pieces", async () => {
    const h = await hello("api.anthropic.com");
    expect(readHello(h)).toEqual({ name: "api.anthropic.com", ech: false });
    expect(readHello(h.subarray(0, 40))).toBeUndefined();
    expect(readHello(await hello(undefined))?.name ?? null).toBeNull();
    expect(readHello(Buffer.from("GET / HTTP/1.1\r\n"))).toEqual({ name: null, ech: false });
    expect(readHello(withExtension(h, 0xfe0d))).toEqual({ name: "api.anthropic.com", ech: true });
    expect(readHello(withExtension(h, 0x1234))).toEqual({ name: "api.anthropic.com", ech: false });
  });
});

describe("CONNECT", () => {
  /** Stands for the real host: says what it got and ends. */
  async function upstream() {
    const dialed: string[] = [];
    const s = net.createServer((c) => {
      c.on("error", () => {});
      c.once("data", (d) => c.end(`got ${d.length}`));
    });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    open.push(s);
    return { dialed, connect: (host: string) => (dialed.push(host), net.connect((s.address() as net.AddressInfo).port, "127.0.0.1")) };
  }

  it("lets a listed host through when TLS names it", async () => {
    const up = await upstream();
    const { p } = await proxy({ connect: up.connect });
    const h = await hello("api.anthropic.com");
    expect(await tunnel(p, "api.anthropic.com:443", h)).toEqual({ status: "HTTP/1.1 200 Connection Established", body: `got ${h.length}` });
    expect(up.dialed).toEqual(["api.anthropic.com"]);
  });

  it("refuses everything else and never dials", async () => {
    const up = await upstream();
    const { p, events } = await proxy({ connect: up.connect });
    const good = await hello("api.anthropic.com");
    expect((await tunnel(p, "api.anthropic.com:443", good, null)).status).toContain("407");
    expect((await tunnel(p, "api.anthropic.com:443", good, "Basic am9iOng=")).status).toContain("407");
    for (const t of ["example.com:443", "api.anthropic.com.evil.com:443", "x.api.anthropic.com:443", "api.anthropic.com:22", "127.0.0.1:443"]) expect((await tunnel(p, t, good)).status, t).toContain("403");
    expect((await tunnel(p, "api.anthropic.com:443", await hello("discord.com"))).body).toBe("");
    expect((await tunnel(p, "api.anthropic.com:443", withExtension(good, 0xfe0d))).body).toBe("");
    expect((await tunnel(p, "api.anthropic.com:443", Buffer.from("GET / HTTP/1.1\r\n\r\n"))).body).toBe("");
    expect(up.dialed).toEqual([]);
    expect(events.map((e) => e.why)).toContain("TLS asks for discord.com");
    expect(events.map((e) => e.why)).toContain("TLS hides the name it asks for");
  });
});

describe("downloads", () => {
  function fakeNet(answer: (url: string) => Response) {
    const asked: Array<{ url: string; method: string; redirect: unknown }> = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      asked.push({ url, method: init.method!, redirect: init.redirect });
      return answer(url);
    }) as unknown as typeof fetch;
    return { asked, fetchFn };
  }

  it("rewrites tarball links and passes files on", async () => {
    const net = fakeNet((u) => (u.endsWith(".tgz") ? new Response("bytes", { headers: { "content-type": "application/octet-stream" } }) : Response.json({ dist: { tarball: "https://registry.npmjs.org/a/-/a-1.0.0.tgz" } })));
    const { p } = await proxy({ fetchFn: net.fetchFn });
    expect(JSON.parse((await request(p, "/npm/a")).body).dist.tarball).toBe(`http://127.0.0.1:${p.port}/npm/a/-/a-1.0.0.tgz`);
    expect((await request(p, "/npm/a/-/a-1.0.0.tgz")).body).toBe("bytes");
    expect((await request(p, "/gh/electron/electron/releases/download/v45.7.0/electron-v45.7.0-win32-x64.zip")).status).toBe(200);
    expect(net.asked.map((a) => a.url)).toEqual(["https://registry.npmjs.org/a", "https://registry.npmjs.org/a/-/a-1.0.0.tgz", "https://github.com/electron/electron/releases/download/v45.7.0/electron-v45.7.0-win32-x64.zip"]);
    expect(net.asked.map((a) => a.redirect)).toEqual(["error", "error", "follow"]);
  });

  it("sends nothing out and asks for nothing else", async () => {
    const net = fakeNet(() => new Response("x"));
    const { p } = await proxy({ fetchFn: net.fetchFn });
    for (const method of ["PUT", "POST", "DELETE"]) expect((await request(p, "/npm/a", { method })).status, method).toBe(405);
    for (const path of ["/npm/../x", "/npm/a/../../x", "/npm/a?x=1", "/npm/a%5c..%5cb", "/npm/a:b", "/npm/a%00", "/npm/", "/gh/evil/tool/releases/download/v1/x.exe", "/", "/npmx/a"]) expect((await request(p, path)).status, path).toBe(404);
    expect((await request(p, "http://example.com/")).status).toBe(404);
    // The user's own browser: another site's page, or a name that points here.
    expect((await request(p, "/npm/a", { headers: { origin: "https://evil.com" } })).status).toBe(403);
    expect((await request(p, "/npm/a", { headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
    expect((await request(p, "/npm/a", { headers: { host: "evil.com" } })).status).toBe(403);
    expect(net.asked).toEqual([]);
  });

  it("knows package paths", () => {
    for (const ok of ["/npm/react", "/npm/@types%2fnode", "/npm/@types/node", "/npm/%40types%2Fnode", "/npm/@types/node/-/node-22.9.0.tgz", "/npm/a/1.0.0-beta.1+x", "/npm/-/npm/v1/keys", "/npm/-/npm/v1/attestations/@shikijs/themes@4.6.1", "/npm/-/npm/v1/attestations/magic-string@0.30.21"]) expect(npmPath(ok), ok).not.toBeNull();
    for (const no of ["/npm/..", "/npm/a/..", "/npm/.a", "/npm/a//b", "/npm/a%2f..%2fb", "/npm/a%2f%2e%2e", "/npm/a b", `/npm/${"a".repeat(500)}`]) expect(npmPath(no), no).toBeNull();
  });
});

describe("the port", () => {
  it("says when it is taken, and closes with its tunnels", async () => {
    const { p } = await proxy();
    await expect(startProxy({ hosts: [], port: p.port })).rejects.toMatchObject({ code: "EADDRINUSE" });
    const s = net.connect(p.port, "127.0.0.1");
    await new Promise((r) => s.once("connect", r));
    s.on("error", () => {});
    s.write(`CONNECT api.anthropic.com:443 HTTP/1.1\r\nHost: x\r\nProxy-Authorization: ${auth(p)}\r\n\r\n`);
    await new Promise((r) => s.once("data", r));
    const ended = new Promise((r) => s.once("close", r));
    await p.close();
    await ended;
    const again = await startProxy({ hosts: [], port: p.port });
    await again.close();
  });
});
