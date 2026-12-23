// node --test trial/proxy.test.mjs   (uses the network)
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { after, before, test } from "node:test";
import { createProxy, serverName } from "./proxy.mjs";

let server, base;
const events = [];
const curl = (...args) => new Promise((ok) => execFile("curl.exe", ["-sS", "--max-time", "20", "-o", "NUL", "-w", "%{http_code}", ...args], (e, out, err) => ok({ code: e?.code ?? 0, out, err })));
before(async () => {
  server = await createProxy({ port: 0, password: "pw", allow: ["api.openai.com", "example.com"], log: (e) => events.push(e) });
  base = `127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test("a listed host with a matching TLS name goes through", async () => {
  const r = await curl("-x", `http://job:pw@${base}`, "https://example.com/");
  assert.equal(r.out, "200", r.err);
});
test("another name inside the tunnel is cut (CDN fronting)", async () => {
  const r = await curl("-x", `http://job:pw@${base}`, "--connect-to", "::api.openai.com:443", "https://discord.com/");
  assert.notEqual(r.code, 0);
  assert.ok(events.some((e) => e.why === "TLS asks for discord.com"));
});
test("other hosts, other ports and a wrong password are refused", async () => {
  for (const args of [["-x", `http://job:pw@${base}`, "https://github.com/"], ["-x", `http://job:pw@${base}`, "https://example.com:8443/"], ["-x", `http://job:no@${base}`, "https://example.com/"], ["-x", `http://job:pw@${base}`, "http://example.com/"]]) {
    assert.notEqual((await curl(...args)).out, "200", args.join(" "));
  }
});
test("npm: metadata points back here, nothing can be sent", async () => {
  const meta = await (await fetch(`http://${base}/npm/is-odd`)).json();
  assert.ok(meta.versions["3.0.1"].dist.tarball.startsWith(`http://${base}/npm/`));
  assert.equal((await fetch(meta.versions["3.0.1"].dist.tarball)).status, 200);
  assert.equal((await fetch(`http://${base}/npm/is-odd`, { method: "PUT", body: "{}" })).status, 405);
});
test("a hello cut into pieces waits, garbage has no name", () => {
  assert.equal(serverName(Buffer.from([0x16, 3, 1])), undefined);
  assert.equal(serverName(Buffer.from("GET / HTTP/1.1\r\n")), null);
});
