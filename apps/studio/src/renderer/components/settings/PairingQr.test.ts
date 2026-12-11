import { describe, expect, it } from "vitest";
import { qrModules, qrPath } from "./PairingQr";

/** The 7×7 finder pattern: dark ring, light ring, dark 3×3 core. */
function finderAt(m: boolean[][], r0: number, c0: number): boolean {
  for (let r = 0; r < 7; r++)
    for (let c = 0; c < 7; c++) {
      const ring = r === 0 || r === 6 || c === 0 || c === 6;
      const core = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      if (m[r0 + r]![c0 + c] !== (ring || core)) return false;
    }
  return true;
}

describe("pairing QR code (T-189)", () => {
  const link = "https://my-pc.tail1234.ts.net/#k=t5ls4oPaEzlGJSDKUczcQSQmUbjJUl5CEuW-jRaQaXE";

  it("encodes a pairing link as a square QR code with its three finder patterns", () => {
    const m = qrModules(link);
    const n = m.length;
    // Version 1..40 → 21..177 modules, 4 per version.
    expect((n - 17) % 4).toBe(0);
    expect(n).toBeGreaterThanOrEqual(21);
    expect(m.every((row) => row.length === n)).toBe(true);
    expect(finderAt(m, 0, 0)).toBe(true);
    expect(finderAt(m, 0, n - 7)).toBe(true);
    expect(finderAt(m, n - 7, 0)).toBe(true);
  });

  it("is the same for the same link and differs for another code", () => {
    expect(qrModules(link)).toEqual(qrModules(link));
    expect(qrModules(link)).not.toEqual(qrModules(link.replace("t5ls", "AAAA")));
  });

  it("draws one square per dark module, offset by the quiet zone", () => {
    const m = [
      [true, false],
      [false, true],
    ];
    expect(qrPath(m)).toBe("M4 4h1v1h-1zM5 5h1v1h-1z");
  });
});
