import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ MessageChannelMain: class {}, utilityProcess: { fork: vi.fn() } }));

const { coreEntry } = await import("./core");

describe("core entry", () => {
  it("resolves the built utility entry of @silence/core", () => {
    expect(coreEntry().replace(/\\/g, "/")).toMatch(/packages\/core\/dist\/host\/utility\.js$/);
  });
});
