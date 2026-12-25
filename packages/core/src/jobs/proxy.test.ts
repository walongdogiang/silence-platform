import { existsSync, mkdtempSync, readdirSync, statSync, truncateSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PackageStore } from "./packageStore.js";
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

function request(p: JobProxy, path: string, o: { method?: string; headers?: Record<string, string> } = {}): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((ok, no) => {
    http
      .request({ port: p.port, host: "127.0.0.1", path, method: o.method ?? "GET", headers: { host: `127.0.0.1:${p.port}`, ...o.headers }, agent: false }, (r) => {
        let body = "";
        r.on("data", (d) => (body += d));
        r.on("end", () => ok({ status: r.statusCode!, body, headers: r.headers }));
        r.on("error", no);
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

describe("packages kept from job to job", () => {
  /** Other work on the PC. */
  const SLOW = { timeout: 20_000 };
  const TGZ = "/npm/a/-/a-1.0.0.tgz";
  const ZIP = "/gh/electron/electron/releases/download/v45.7.0/electron-v45.7.0-win32-x64.zip";
  const newStore = () => new PackageStore(path.join(mkdtempSync(path.join(os.tmpdir(), "proxy-")), "packages"), { free: async () => 1e12 });
  const onDisk = (s: PackageStore) => (existsSync(s.dir) ? readdirSync(s.dir) : []);

  /** A download as npm and GitHub answer it. Every case that is not kept differs from this one in one thing. */
  function good(url: string, o: { status?: number; headers?: Record<string, string | undefined>; from?: string; body?: string } = {}): Response {
    const body = o.body ?? `bytes of ${url}`;
    const headers = Object.entries({ "content-type": "application/octet-stream", "content-length": String(Buffer.byteLength(body)), ...o.headers }).filter((h): h is [string, string] => h[1] !== undefined);
    const r = new Response(body, { status: o.status ?? 200, headers });
    Object.defineProperty(r, "url", { value: o.from ?? (url.startsWith("https://github.com/") ? "https://release-assets.githubusercontent.com/x?sig=1" : url) });
    return r;
  }
  function upstream(answer: (url: string) => Response | Promise<Response> = (u) => good(u)) {
    const asked: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      asked.push({ url, headers: init.headers as Record<string, string> });
      return answer(url);
    }) as unknown as typeof fetch;
    return { asked, fetchFn };
  }
  /** A real server in npm's place: sends the first half of `size` bytes, the rest never. */
  async function halfServer(size: number) {
    const s = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": size });
      res.write(Buffer.alloc(size / 2));
    });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    open.push({ close: () => (s.closeAllConnections(), s.close()) });
    const port = (s.address() as net.AddressInfo).port;
    const cut = () => s.closeAllConnections();
    return { cut, fetchFn: ((_u: string, init: RequestInit) => fetch(`http://127.0.0.1:${port}/`, init)) as unknown as typeof fetch };
  }

  it("the next job gets them without the network", async () => {
    const store = newStore();
    const net = upstream();
    const one = await proxy({ fetchFn: net.fetchFn, store });
    const first = await request(one.p, TGZ);
    expect((await request(one.p, ZIP)).status).toBe(200);
    expect(net.asked.map((a) => a.headers["accept-encoding"])).toEqual(["identity", "identity"]);
    expect(one.events.map((e) => e.stored)).toEqual([undefined, undefined]);
    await one.p.close();

    const two = await proxy({ fetchFn: net.fetchFn, store: new PackageStore(store.dir) });
    const again = await request(two.p, TGZ);
    expect(again).toMatchObject({ status: 200, body: first.body, headers: { "content-type": first.headers["content-type"], "content-length": String(first.body.length) } });
    expect((await request(two.p, ZIP)).body).toBe(`bytes of https://github.com${ZIP.slice(3)}`);
    expect(net.asked).toHaveLength(2);
    expect(two.events).toEqual([
      { kind: "npm", ok: true, target: TGZ.slice(4), stored: true },
      { kind: "github", ok: true, target: ZIP.slice(3), stored: true },
    ]);
  });

  it("asks the network when the same job asks again: the copy may have been bad", async () => {
    const store = newStore();
    let body = "bad";
    const net = upstream((u) => good(u, { body }));
    await request((await proxy({ fetchFn: net.fetchFn, store })).p, TGZ);
    body = "good";
    const { p } = await proxy({ fetchFn: net.fetchFn, store });
    expect((await request(p, TGZ)).body).toBe("bad");
    expect((await request(p, TGZ)).body).toBe("good");
    const next = await proxy({ fetchFn: (async (url: string, init: RequestInit) => (down ? Promise.reject(new Error("no network")) : net.fetchFn(url, init))) as typeof fetch, store });
    let down = false;
    expect((await request(next.p, TGZ)).body).toBe("good");
    expect(net.asked).toHaveLength(2);
    // Without a network the good copy stays.
    down = true;
    expect((await request(next.p, TGZ)).status).toBe(502);
    expect((await request((await proxy({ fetchFn: net.fetchFn, store })).p, TGZ)).body).toBe("good");
    expect(net.asked).toHaveLength(2);
  });

  it("checks a kept file once, however many ask for it at the same time", async () => {
    const store = newStore();
    const net = upstream();
    await request((await proxy({ fetchFn: net.fetchFn, store })).p, TGZ);
    const checked = vi.spyOn(store, "get");
    const { p } = await proxy({ fetchFn: net.fetchFn, store });
    const all = await Promise.all(Array.from({ length: 5 }, () => request(p, TGZ)));
    expect(new Set(all.map((r) => r.body)).size).toBe(1);
    expect(checked).toHaveBeenCalledTimes(1);
  });

  it("keeps only files of one version, and only from GET", async () => {
    const store = newStore();
    const net = upstream();
    const { p } = await proxy({ fetchFn: net.fetchFn, store });
    const passing = ["/npm/a", "/npm/a/1.0.0", "/npm/-/npm/v1/keys", "/npm/a/-/a.tgz", "/npm/a/-/a-latest.tgz", "/npm/a/b/-/a-1.0.0.tgz", "/gh/electron/electron/releases/download/latest/electron.zip"];
    for (const url of passing) expect((await request(p, url)).status, url).toBe(200);
    expect((await request(p, TGZ, { method: "HEAD" })).status).toBe(200);
    expect(onDisk(store)).toEqual([]);
    expect(net.asked.every((a) => !("accept-encoding" in a.headers) || a.url.endsWith("a-1.0.0.tgz"))).toBe(true);
    for (const url of [TGZ, "/npm/@s/a/-/a-1.0.0-beta.1.tgz", "/npm/@s%2fa/-/a-1.0.0.tgz", ZIP]) await request(p, url);
    expect(onDisk(store)).toHaveLength(4);
    const before = net.asked.length;
    await request((await proxy({ fetchFn: net.fetchFn, store })).p, TGZ, { method: "HEAD" });
    expect(net.asked).toHaveLength(before + 1);
  });

  it("keeps only a whole answer from the right place, and passes the others on", async () => {
    const cases: Array<[string, string, Parameters<typeof good>[1], boolean]> = [
      ["as it should be", TGZ, {}, true],
      ["as it should be", ZIP, {}, true],
      ["from GitHub itself", ZIP, { from: "https://github.com/x" }, true],
      ["not found", TGZ, { status: 404 }, false],
      ["a part", TGZ, { status: 206 }, false],
      ["packed", TGZ, { headers: { "content-encoding": "gzip" } }, false],
      ["no length", TGZ, { headers: { "content-length": undefined } }, false],
      ["a strange length", TGZ, { headers: { "content-length": "1e2" } }, false],
      ["shorter than said", TGZ, { headers: { "content-length": "999" } }, false],
      ["longer than said", TGZ, { headers: { "content-length": "3" } }, false],
      ["a page", TGZ, { headers: { "content-type": "text/html" } }, false],
      ["another host", ZIP, { from: "https://evil.com/githubusercontent.com/" }, false],
      ["a host that looks like it", ZIP, { from: "https://x.githubusercontent.com.evil.com/" }, false],
      ["not encrypted", ZIP, { from: "http://github.com/x" }, false],
    ];
    for (const [what, url, o, kept] of cases) {
      const store = newStore();
      const { p } = await proxy({ fetchFn: upstream((u) => good(u, o)).fetchFn, store });
      const r = await request(p, url);
      expect(r.status, what).toBe(o?.status ?? 200);
      expect(r.body, what).toContain("bytes of ");
      expect(onDisk(store).length, what).toBe(kept ? 1 : 0);
      expect(store.bytes > 0, what).toBe(kept);
    }
  });

  it("two downloads at the same time both get the file, and one copy stays", async () => {
    const store = newStore();
    let go = () => {};
    const wait = new Promise<void>((r) => (go = r));
    const net = upstream(async (u) => (await wait, good(u, { body: "x".repeat(300_000) })));
    const { p } = await proxy({ fetchFn: net.fetchFn, store });
    const both = Promise.all([request(p, TGZ), request(p, TGZ)]);
    await vi.waitFor(() => expect(net.asked).toHaveLength(2), SLOW);
    go();
    expect((await both).map((r) => r.body.length)).toEqual([300_000, 300_000]);
    const next = await proxy({ fetchFn: net.fetchFn, store });
    expect((await request(next.p, TGZ)).body).toHaveLength(300_000);
    expect(net.asked).toHaveLength(2);
    expect(onDisk(store)).toHaveLength(1);
  });

  it("downloads again what is damaged on the disk", async () => {
    const store = newStore();
    const net = upstream();
    const { body } = await request((await proxy({ fetchFn: net.fetchFn, store })).p, TGZ);
    const file = path.join(store.dir, onDisk(store)[0]!);
    truncateSync(file, statSync(file).size - 5);
    expect((await request((await proxy({ fetchFn: net.fetchFn, store })).p, TGZ)).body).toBe(body);
    expect(net.asked).toHaveLength(2);
    expect((await request((await proxy({ fetchFn: net.fetchFn, store })).p, TGZ)).body).toBe(body);
    expect(net.asked).toHaveLength(2);
  });

  it("works without a store that can be written", async () => {
    const said = vi.spyOn(console, "warn").mockImplementation(() => {});
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), "proxy-")), "file");
    writeFileSync(file, "x");
    const { p } = await proxy({ fetchFn: upstream().fetchFn, store: new PackageStore(file) });
    expect(await request(p, TGZ)).toMatchObject({ status: 200, body: expect.stringContaining("bytes of") as string });
    expect(said).toHaveBeenCalled();
    said.mockRestore();
  });

  it("keeps nothing of a download that ends early, whoever ends it", async () => {
    const SIZE = 8 * 1024 ** 2;
    const get = (url: string) => `GET ${url} HTTP/1.1\r\nHost: HOST\r\n\r\n`;
    for (const who of ["npm", "the program in the sandbox", "the proxy", "a program with two requests on one connection"] as const) {
      const store = newStore();
      const up = await halfServer(SIZE);
      const { p, events } = await proxy({ fetchFn: up.fetchFn, store });
      const s = net.connect(p.port, "127.0.0.1");
      s.on("error", () => {});
      const ended = new Promise((r) => s.once("close", r));
      const two = who.startsWith("a program with");
      // It reads nothing, so the proxy waits for room in the connection.
      s.pause();
      s.write((get(TGZ) + (two ? get("/npm/b/-/b-1.0.0.tgz") : "")).replaceAll("HOST", `127.0.0.1:${p.port}`));
      await vi.waitFor(() => expect(onDisk(store).filter((f) => f.endsWith(".tmp")), who).toHaveLength(two ? 2 : 1), SLOW);
      await new Promise((r) => setTimeout(r, 100));
      if (who === "npm") {
        s.resume();
        await new Promise((r) => setTimeout(r, 100));
        up.cut();
        await ended;
      } else if (who === "the proxy") await p.close();
      else s.destroy();
      await vi.waitFor(() => expect([onDisk(store), store.bytes], who).toEqual([[], 0]), SLOW);
      expect(events.filter((e) => !e.ok), who).toEqual([]);
    }
  });

  it("lets go of a kept file when the program that asked is gone", async () => {
    const store = newStore();
    const body = "x".repeat(8 * 1024 ** 2);
    await request((await proxy({ fetchFn: upstream((u) => good(u, { body })).fetchFn, store })).p, TGZ);
    const { p, events } = await proxy({ store });
    const s = net.connect(p.port, "127.0.0.1");
    s.on("error", () => {});
    s.pause();
    s.write(`GET ${TGZ} HTTP/1.1\r\nHost: 127.0.0.1:${p.port}\r\n\r\n`);
    await vi.waitFor(() => expect(events).toHaveLength(1), SLOW);
    s.destroy();
    // Windows keeps the name of a deleted file while somebody has it open.
    await store.forget(`https://registry.npmjs.org${TGZ.slice(4)}`);
    await vi.waitFor(() => expect(onDisk(store)).toEqual([]), SLOW);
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
