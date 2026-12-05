import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ MessageChannelMain: class {}, utilityProcess: { fork: vi.fn() } }));

const { coreEntry, coreModuleUrl, pickCoreDir } = await import("./core");

const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
/** Root of the checkout this test file lives in (a worktree or the main checkout). */
const ownRoot = resolve(__dirname, "../../../..");

describe("core entry", () => {
  it("resolves the built utility entry of @silence/core", () => {
    expect(norm(coreEntry())).toMatch(/packages\/core\/dist\/host\/utility\.js$/);
  });

  // T-100: a worktree without its own node_modules used to resolve the main checkout's core.
  it("uses the core of its own checkout", () => {
    expect(norm(coreEntry())).toBe(norm(resolve(ownRoot, "packages/core/dist/host/utility.js")));
  });

  it("loads RpcClient from the same core as the forked process", () => {
    expect(norm(fileURLToPath(coreModuleUrl()))).toBe(norm(resolve(ownRoot, "packages/core/dist/index.js")));
  });

  it("falls back to package resolution when the checkout has no built core", () => {
    expect(pickCoreDir(ownRoot, () => false)).toBeNull();
    expect(norm(pickCoreDir(ownRoot, () => true) ?? "")).toBe(norm(resolve(ownRoot, "packages/core")));
  });
});
