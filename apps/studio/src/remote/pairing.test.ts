import { describe, expect, it } from "vitest";
import { forgetToken, loadToken, parseToken, rpcUrl, saveToken } from "./pairing";

const TOKEN = "Abc_def-123456789012345678901234567890ABCDE";

describe("phone pairing (T-015.2)", () => {
  it("reads the token from a pairing link, a fragment or a bare code", () => {
    expect(parseToken(`https://box.tail1234.ts.net/#k=${TOKEN}`)).toBe(TOKEN);
    expect(parseToken(`#k=${TOKEN}`)).toBe(TOKEN);
    expect(parseToken(`  ${TOKEN}\n`)).toBe(TOKEN);
    expect(parseToken(`http://127.0.0.1:47615/#x=1&k=${encodeURIComponent(TOKEN)}`)).toBe(TOKEN);
  });

  it("refuses text that is not a code", () => {
    for (const bad of ["", "hello world", "#k=", "#k=%E0%A4%A", "https://example.com/", `${TOKEN}<script>`]) expect(parseToken(bad), bad).toBeNull();
  });

  it("keeps the token in the given store and drops a broken one", () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    expect(loadToken(store)).toBeNull();
    saveToken(store, TOKEN);
    expect(loadToken(store)).toBe(TOKEN);
    m.set("silence.remote.token", "not a token!");
    expect(loadToken(store)).toBeNull();
    forgetToken(store);
    expect(m.size).toBe(0);
  });

  it("talks wss behind https (tailscale serve) and ws on 127.0.0.1", () => {
    expect(rpcUrl({ protocol: "https:", host: "box.tail1234.ts.net" })).toBe("wss://box.tail1234.ts.net/rpc");
    expect(rpcUrl({ protocol: "http:", host: "127.0.0.1:47615" })).toBe("ws://127.0.0.1:47615/rpc");
  });
});
