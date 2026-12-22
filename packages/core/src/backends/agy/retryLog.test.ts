import { describe, expect, it } from "vitest";
import { lastRetry, noCapacity, parseRetry } from "./retryLog.js";

/** Lines agy 1.6.0 logged on 2026-12-22. */
const line = (n: number, wait: string) => `I1222 16:45:01.257913     304 machine_generate.go:599] Run: attempt ${n} failed (transport error (Unavailable, HTTP 503): No capacity available for model gemini-helium-high on the server: UNAVAILABLE (code 503): No capacity available for model gemini-helium-high on the server), retrying in ${wait}`;

describe("agy's retry log", () => {
  it("reads the last refusal", () => {
    expect(parseRetry([line(1, "4s"), "I1222 other", line(2, "59.442127324s"), ""].join("\r\n"))).toEqual({
      attempt: 2,
      code: 503,
      why: "No capacity available for model gemini-helium-high on the server",
      model: "gemini-helium-high",
    });
    expect(parseRetry("I1222 nothing here\n")).toBeUndefined();
  });

  it("calls it no capacity only at the second 503", () => {
    expect(noCapacity(parseRetry(line(1, "4s")))).toBeUndefined();
    expect(noCapacity(parseRetry(line(2, "59s")))).toContain("gemini-helium-high");
    expect(noCapacity(parseRetry(line(2, "59s").replaceAll("503", "429")))).toBeUndefined();
    expect(noCapacity(undefined)).toBeUndefined();
  });

  it("no log, no process id: no reason, no error", () => {
    expect(lastRetry("C:/no/such/folder", 12)).toBeUndefined();
    expect(lastRetry("C:/no/such/folder", undefined)).toBeUndefined();
  });
});
