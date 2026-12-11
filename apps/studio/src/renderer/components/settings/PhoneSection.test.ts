import { describe, expect, it } from "vitest";
import { normalizeBase, pairingLink } from "./PhoneSection";

describe("Settings → Phone (T-015.3)", () => {
  it("keeps an http(s) address without trailing slashes", () => {
    expect(normalizeBase(" https://my-pc.tail1234.ts.net/ ")).toBe("https://my-pc.tail1234.ts.net");
    expect(normalizeBase("http://127.0.0.1:47615")).toBe("http://127.0.0.1:47615");
    expect(normalizeBase("https://host/5ilence/")).toBe("https://host/5ilence");
  });

  it("refuses what is not a plain http(s) address", () => {
    for (const bad of ["", "my-pc", "ftp://host", "javascript:alert(1)", "https://user:pw@host", "https://host/?a=1", "https://host/#x"]) expect(normalizeBase(bad), bad).toBe("");
  });

  it("puts the code in the fragment of the link", () => {
    expect(pairingLink("https://my-pc.tail1234.ts.net", "abc_DEF-123")).toBe("https://my-pc.tail1234.ts.net/#k=abc_DEF-123");
  });
});
