import { describe, expect, it } from "vitest";
import { readLimits, switchOrder } from "./switchOrder";
import type { AiInfo } from "./types";

const NOW = 1_800_000_000_000;
const HOUR = 3600_000;
const ai = (id: string, more: Partial<AiInfo> = {}): AiInfo => ({ id, name: id.toUpperCase(), installed: true, features: { images: true, model: true }, ...more });
const use = (used: number, resets_at = NOW + HOUR) => ({ use: { at: NOW, used, resets_at } });

describe("the AIs a chat can go on with (T-415.2)", () => {
  it("most left, then not known, then out by the next reset", () => {
    const ais = ["me", "late", "none", "some", "soon", "much", "old"].map((id) => ai(id));
    const limits = { me: use(0), late: { out: { at: NOW } }, some: use(0.9), soon: { out: { at: NOW, resets_at: NOW + HOUR } }, much: use(0.25), old: use(0.5, NOW - 1) };
    expect(switchOrder(ais, "me", limits, NOW)).toEqual([
      { id: "much", name: "MUCH", left: 75 },
      { id: "some", name: "SOME", left: 10 },
      { id: "none", name: "NONE" },
      { id: "old", name: "OLD" },
      { id: "soon", name: "SOON", out: { resetsAt: NOW + HOUR } },
      { id: "late", name: "LATE", out: {} },
    ]);
  });

  it("leaves out what cannot answer, and an AI that failed to start only for a while", () => {
    const ais = [ai("gone", { installed: false }), ai("unsure", { needsVerify: true }), ai("out", { signedOut: true }), ai("failed"), ai("fine")];
    const limits = { failed: { not_ready_until: NOW + 5 } };
    expect(switchOrder(ais, "me", limits, NOW).map((x) => x.id)).toEqual(["fine"]);
    expect(switchOrder(ais, "me", limits, NOW + 5).map((x) => x.id)).toEqual(["failed", "fine"]);
  });

  it("what is used never makes an AI count as out", () => {
    expect(readLimits({ claude: use(0.95) })).toEqual({ quota: {}, use: { claude: { at: NOW, used: 0.95, resetsAt: NOW + HOUR } } });
  });
});
