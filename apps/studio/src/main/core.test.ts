import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

/** Fake utility process + port: `answer` decides what the core replies to each request (none = silence). */
const fake = vi.hoisted(() => {
  const s = {
    answer: (_method: string): unknown => undefined,
    exitHandlers: [] as Array<(code: number) => void>,
    killed: 0,
    port: null as null | { listeners: Array<(e: unknown) => void> },
  };
  return s;
});

vi.mock("electron", () => ({
  MessageChannelMain: class {
    port1 = {
      listeners: [] as Array<(e: unknown) => void>,
      on(event: string, cb: (e: unknown) => void) {
        if (event === "message") this.listeners.push(cb);
      },
      start() {},
      close() {},
      postMessage(msg: { id: number; method: string }) {
        const result = fake.answer(msg.method);
        if (result !== undefined) queueMicrotask(() => this.listeners.forEach((l) => l({ data: { jsonrpc: "2.0", id: msg.id, result } })));
      },
    };
    port2 = {};
    constructor() {
      fake.port = this.port1;
    }
  },
  utilityProcess: {
    fork: vi.fn(() => ({
      on: (event: string, cb: (code: number) => void) => {
        if (event === "exit") fake.exitHandlers.push(cb);
      },
      postMessage() {},
      kill: () => {
        fake.killed++;
      },
    })),
  },
}));

const { CORE_STOPPED, coreEntry, coreModuleUrl, pickCoreDir, startCore } = await import("./core");
// `startCore` loads the whole core (0.6 s of CPU, many times that on a busy machine). Loaded here, that counts against no
// test: the first one went over its 5 s, and its late start then took the exit meant for the second one (T-358).
await import(/* @vite-ignore */ coreModuleUrl());

/** Let the fake process exit with `code`. */
const exitCore = (code: number) => fake.exitHandlers.splice(0).forEach((h) => h(code));

describe("startCore (T-155)", () => {
  it("rejects a call that was waiting when the core process ends, and reports the exit", async () => {
    fake.answer = (m) => (m === "core.ping" ? "pong" : undefined);
    const exits: number[] = [];
    const core = await startCore((code) => exits.push(code));
    const waiting = core.call("session.list");
    exitCore(3);
    await expect(waiting).rejects.toThrow(`${CORE_STOPPED} (exit code 3)`);
    expect(exits).toEqual([3]);
  });

  it("fails the start at once and kills the process when the core exits before answering", async () => {
    fake.answer = () => undefined;
    fake.killed = 0;
    const exits: number[] = [];
    const starting = startCore((code) => exits.push(code));
    await vi.waitFor(() => expect(fake.exitHandlers).toHaveLength(1));
    exitCore(1);
    await expect(starting).rejects.toThrow(CORE_STOPPED);
    expect(fake.killed).toBe(1);
    expect(exits).toEqual([1]);
  });
});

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
