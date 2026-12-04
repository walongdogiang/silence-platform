import { describe, expect, it } from "vitest";
import { isLocalUrl } from "./procs";

describe("procs", () => {
  it("only links loopback URLs", () => {
    expect(isLocalUrl("http://localhost:5173/")).toBe(true);
    expect(isLocalUrl("https://127.0.0.1:8443/app")).toBe(true);
    expect(isLocalUrl("http://[::1]:3000")).toBe(true);
    expect(isLocalUrl("http://localhost.evil.com/")).toBe(false);
    expect(isLocalUrl("http://192.168.1.2:5173/")).toBe(false);
    expect(isLocalUrl("javascript:alert(1)")).toBe(false);
  });
});
