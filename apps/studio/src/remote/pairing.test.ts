import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dropOldToken, forgetKey, keepCode, loadKey, mayConnect, pair, parseCode, pendingCode, rpcUrl, type Store, wasRefused } from "./pairing";

const CODE = "Abc_def-123456789012345678901234567890ABCDE";
const OTHER = "Z".repeat(43);

let m: Map<string, string>;
let store: Store;
beforeEach(() => {
  m = new Map();
  store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
});
afterEach(() => void vi.useRealTimers());

/** The core's answers, one after the other; an Error: none came. */
function core(...answers: Array<[number, unknown] | Error>) {
  const asked: Array<{ url: string; code?: string; key: string }> = [];
  const post = (async (url: string, init: RequestInit) => {
    asked.push({ url, ...(JSON.parse(String(init.body)) as { code?: string; key: string }) });
    const a = answers.shift()!;
    if (a instanceof Error) throw a;
    return new Response(typeof a[1] === "string" ? a[1] : JSON.stringify(a[1]), { status: a[0] });
  }) as unknown as typeof fetch;
  return { post, asked };
}

describe("phone pairing (T-015.2, T-327.8)", () => {
  it("reads the code from a pairing link, a fragment or a bare code", () => {
    expect(parseCode(`https://box.tail1234.ts.net/#k=${CODE}`)).toBe(CODE);
    expect(parseCode(`#k=${CODE}`)).toBe(CODE);
    expect(parseCode(`  ${CODE}\n`)).toBe(CODE);
    expect(parseCode(`http://127.0.0.1:47615/#x=1&k=${encodeURIComponent(CODE)}`)).toBe(CODE);
  });

  it("refuses text that is not a code", () => {
    for (const bad of ["", "hello world", "#k=", "#k=%E0%A4%A", "#jobs", "https://example.com/", `${CODE}<script>`]) expect(parseCode(bad), bad).toBeNull();
  });

  it("trades the code for a key of its own, in the body and never in the address", async () => {
    const c = core([200, { ok: true }]);
    const r = await pair(store, CODE, c.post);
    expect(c.asked).toEqual([{ url: "/pair", code: CODE, key: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) as string }]);
    const { key } = c.asked[0]!;
    expect(key).not.toBe(CODE);
    expect(r).toEqual({ key });
    expect(loadKey(store)).toBe(key);
    expect(pendingCode(store)).toBeNull();
    expect([...m.values()].join()).not.toContain(CODE);
  });

  it("an answer that got lost: the next try sends the same key, however late", async () => {
    vi.useFakeTimers({ now: 1_000_000, toFake: ["Date"] });
    const c = core(new TypeError("network"), [502, "bad gateway"], [200, "<html>"], [200, { ok: true }]);
    for (let i = 0; i < 3; i++) await expect(pair(store, CODE, c.post)).rejects.toThrow();
    expect(loadKey(store)).toBeNull();
    expect(pendingCode(store)).toEqual({ code: CODE, left: 600_000 });
    vi.setSystemTime(1_000_000 + 900_000);
    expect(pendingCode(store)).toEqual({ code: CODE, left: -300_000 });
    expect(await pair(store, CODE, c.post)).toEqual({ key: c.asked[0]!.key });
    expect(new Set(c.asked.map((a) => a.key)).size).toBe(1);
  });

  it("a code that is refused leaves the key the phone has", async () => {
    const first = await pair(store, CODE, core([200, { ok: true }]).post);
    for (const reason of ["unknown", "expired", "used"] as const) {
      expect(await pair(store, OTHER, core([403, { reason }]).post)).toEqual({ refused: reason });
      expect(pendingCode(store)).toBeNull();
      expect({ key: loadKey(store) }).toEqual(first);
    }
  });

  it("a newer link that came during the exchange stays", async () => {
    const post = (async () => (keepCode(store, OTHER), new Response(JSON.stringify({ ok: true })))) as unknown as typeof fetch;
    await pair(store, CODE, post);
    expect(pendingCode(store)?.code).toBe(OTHER);
  });

  it("only the core's own no says that a key is refused", async () => {
    const c = core([200, { ok: true }], [403, { reason: "unknown" }], [403, "a proxy's page"], [404, ""], new TypeError("network"));
    expect(await mayConnect(OTHER, c.post)).toBe(true);
    expect(c.asked).toEqual([{ url: "/pair", key: OTHER }]);
    expect(await mayConnect(OTHER, c.post)).toBe(false);
    for (let i = 0; i < 3; i++) await expect(mayConnect(OTHER, c.post)).rejects.toThrow();
  });

  it("a page whose key was refused does not take the key another page has just got", async () => {
    const { key } = (await pair(store, CODE, core([200, { ok: true }]).post)) as { key: string };
    expect(forgetKey(store, OTHER, true)).toBe(key);
    expect(loadKey(store)).toBe(key);
    expect(wasRefused(store)).toBe(false);
    expect(forgetKey(store, key, true)).toBeNull();
    expect(loadKey(store)).toBeNull();
    expect(wasRefused(store)).toBe(true);
    await pair(store, CODE, core([200, { ok: true }]).post);
    expect(wasRefused(store), "paired again").toBe(false);
    keepCode(store, OTHER);
    forgetKey(store, loadKey(store)!, false);
    expect(m.size, "unpaired by the user: nothing is left").toBe(0);
  });

  it("a phone paired before codes ended is told that it needs a new one", async () => {
    dropOldToken(store);
    expect(wasRefused(store)).toBe(false);
    m.set("silence.remote.token", CODE);
    dropOldToken(store);
    expect(wasRefused(store)).toBe(true);
    expect(m.has("silence.remote.token")).toBe(false);
    expect(loadKey(store)).toBeNull();
  });

  it("talks wss behind https (tailscale serve) and ws on 127.0.0.1", () => {
    expect(rpcUrl({ protocol: "https:", host: "box.tail1234.ts.net" })).toBe("wss://box.tail1234.ts.net/rpc");
    expect(rpcUrl({ protocol: "http:", host: "127.0.0.1:47615" })).toBe("ws://127.0.0.1:47615/rpc");
  });
});
