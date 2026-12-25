import { beforeEach, describe, expect, it } from "vitest";
import { ask, cancelAsking, dropOld, forgetKey, isAsking, loadKey, mayConnect, phoneKind, rpcUrl, type Store, wasRefused } from "./pairing";

const OTHER = "Z".repeat(43);

let m: Map<string, string>;
let store: Store;
beforeEach(() => {
  m = new Map();
  store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
});

/** The core's answers, one after the other; an Error: none came. */
function core(...answers: Array<[number, unknown] | Error>) {
  const asked: Array<Record<string, unknown> & { key: string }> = [];
  const post = (async (url: string, init: RequestInit) => {
    expect(url, "nothing in the address").toBe("/pair");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    asked.push(JSON.parse(String(init.body)) as { key: string });
    const a = answers.shift()!;
    if (a instanceof Error) throw a;
    return new Response(typeof a[1] === "string" ? a[1] : JSON.stringify(a[1]), { status: a[0] });
  }) as unknown as typeof fetch;
  return { post, asked };
}

describe("phone pairing (T-345)", () => {
  it("asks with a key of its own until the computer says yes", async () => {
    const c = core([202, { number: 47 }], [202, { number: 47 }], [200, { ok: true }]);
    expect(await ask(store, "iphone", c.post)).toEqual({ number: 47 });
    expect(isAsking(store), "a page loaded again goes on").toBe(true);
    expect(loadKey(store)).toBeNull();
    expect(await ask(store, "iphone", c.post)).toEqual({ number: 47 });
    const { key } = c.asked[0]!;
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await ask(store, "iphone", c.post)).toEqual({ key });
    expect(c.asked).toEqual(Array.from({ length: 3 }, () => ({ key, ask: true, device: "iphone" })));
    expect(loadKey(store)).toBe(key);
    expect(isAsking(store)).toBe(false);
  });

  it("an answer that got lost: the next try sends the same key", async () => {
    const c = core(new TypeError("network"), [502, "bad gateway"], [200, "<html>"], [200, {}], [202, {}], [400, {}], [200, { ok: true }]);
    for (let i = 0; i < 6; i++) await expect(ask(store, "other", c.post)).rejects.toThrow();
    expect(loadKey(store)).toBeNull();
    expect(await ask(store, "other", c.post)).toEqual({ key: c.asked[0]!.key });
    expect(new Set(c.asked.map((a) => a.key)).size).toBe(1);
  });

  it("each no of the computer ends the question; the next one has a new key", async () => {
    const keys = new Set<string>();
    for (const reason of ["closed", "busy", "denied", "expired"] as const) {
      const c = core([403, { reason }]);
      expect(await ask(store, "android", c.post)).toEqual({ refused: reason });
      expect(isAsking(store)).toBe(false);
      keys.add(c.asked[0]!.key);
    }
    expect(keys.size).toBe(4);
  });

  it("Cancel gives the place free, also when the computer does not answer", async () => {
    const c = core([202, { number: 47 }], new TypeError("network"));
    await ask(store, "iphone", c.post);
    await cancelAsking(store, c.post);
    expect(c.asked[1]).toEqual({ key: c.asked[0]!.key, cancel: true });
    expect(m.size).toBe(0);
    expect(await cancelAsking(store, core().post)).toBeNull();

    // Allow was faster: the phone is in, not left with a key that nobody has.
    const late = core([202, { number: 47 }], [200, { ok: true }]);
    await ask(store, "iphone", late.post);
    expect(await cancelAsking(store, late.post)).toBe(late.asked[0]!.key);
    expect(loadKey(store)).toBe(late.asked[0]!.key);
  });

  it("only the core's own no says that a key is refused", async () => {
    const c = core([200, { ok: true }], [403, { reason: "unknown" }], [403, "a proxy's page"], [404, ""], new TypeError("network"));
    expect(await mayConnect(OTHER, c.post)).toBe(true);
    expect(c.asked).toEqual([{ key: OTHER }]);
    expect(await mayConnect(OTHER, c.post)).toBe(false);
    for (let i = 0; i < 3; i++) await expect(mayConnect(OTHER, c.post)).rejects.toThrow();
  });

  it("a page whose key was refused does not take the key another page has just got", async () => {
    const { key } = (await ask(store, "iphone", core([200, { ok: true }]).post)) as { key: string };
    expect(forgetKey(store, OTHER, true)).toBe(key);
    expect(loadKey(store)).toBe(key);
    expect(wasRefused(store)).toBe(false);
    expect(forgetKey(store, key, true)).toBeNull();
    expect(loadKey(store)).toBeNull();
    expect(wasRefused(store)).toBe(true);
    await ask(store, "iphone", core([200, { ok: true }]).post);
    expect(wasRefused(store), "paired again").toBe(false);
    forgetKey(store, loadKey(store)!, false);
    expect(m.size, "unpaired by the user: nothing is left").toBe(0);
  });

  it("clears what older versions left, and says why a phone of that time is out", () => {
    m.set("silence.remote.pairing", "{}");
    dropOld(store);
    expect(m.size).toBe(0);
    m.set("silence.remote.token", OTHER);
    dropOld(store);
    expect(wasRefused(store)).toBe(true);
    expect(m.has("silence.remote.token")).toBe(false);
    expect(loadKey(store)).toBeNull();
  });

  it("knows what kind of phone it is on", () => {
    expect(phoneKind("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", 5)).toBe("iphone");
    expect(phoneKind("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBe("ipad");
    expect(phoneKind("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0)).toBe("other");
    expect(phoneKind("Mozilla/5.0 (Linux; Android 15; Pixel 9)", 5)).toBe("android");
  });

  it("talks wss behind https (tailscale serve) and ws on 127.0.0.1", () => {
    expect(rpcUrl({ protocol: "https:", host: "box.tail1234.ts.net" })).toBe("wss://box.tail1234.ts.net/rpc");
    expect(rpcUrl({ protocol: "http:", host: "127.0.0.1:47615" })).toBe("ws://127.0.0.1:47615/rpc");
  });
});
