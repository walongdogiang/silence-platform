import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendJsonl, readJsonl, rewriteJsonl } from "./jsonl.js";

/** How many more times `rename` is refused, as Windows does while something else has the target open. */
const refuse = vi.hoisted(() => ({ times: 0, code: "EPERM" }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    rename: async (from: string, to: string) => {
      if (refuse.times-- > 0) throw Object.assign(new Error(`${refuse.code}: operation not permitted, rename`), { code: refuse.code });
      return fs.rename(from, to);
    },
  };
});

describe("appendJsonl after a torn write (T-118)", () => {
  let dir: string;
  // A new path per test: the tail is checked once per file per process.
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "silence-jsonl-"));
    file = path.join(dir, "log.jsonl");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** Start from `before` (as left by a killed process), append seq 3 and 4, read back. */
  async function appendTwice(before: string): Promise<unknown[]> {
    writeFileSync(file, before);
    await appendJsonl(file, { seq: 3 });
    await appendJsonl(file, { seq: 4 });
    return readJsonl(file);
  }

  it.each([
    ["a truncated line", '{"seq":1}\n{"seq":2,"ty'],
    ["NUL bytes", '{"seq":1}\n\0\0\0\0'],
    ["a junk line ending with a newline", '{"seq":1}\n\0\0}garbage\n'],
    ["a line cut inside a multi-byte character", Buffer.from('{"seq":1}\n{"t":"é').subarray(0, -1)],
  ])("drops %s and keeps the new records", async (_name, before) => {
    expect(await appendTwice(before as string)).toEqual([{ seq: 1 }, { seq: 3 }, { seq: 4 }]);
  });

  it("drops a file that is only a torn line", async () => {
    expect(await appendTwice('{"seq":1,"ty')).toEqual([{ seq: 3 }, { seq: 4 }]);
  });

  it("keeps a complete record that is only missing its newline", async () => {
    expect(await appendTwice('{"seq":1}\n{"seq":2}')).toEqual([{ seq: 1 }, { seq: 2 }, { seq: 3 }, { seq: 4 }]);
  });

  it("leaves the bytes of a healthy file as they were", async () => {
    const before = '{"seq":1,"t":"é"}\r\n\n{"seq":2}\n';
    await appendTwice(before);
    expect(readFileSync(file, "utf8")).toBe(`${before}{"seq":3}\n{"seq":4}\n`);
  });

  it("leaves a broken line in the middle alone: reading still fails", async () => {
    await expect(appendTwice('{"seq":1}\ngarbage\n{"seq":2}\n')).rejects.toThrow("line 2 is not valid JSON");
  });
});

describe("rewriteJsonl while something else has the file open (Windows)", () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "silence-jsonl-"));
    file = path.join(dir, "log.jsonl");
    writeFileSync(file, '{"seq":1}\n{"seq":2}\n');
  });
  afterEach(() => {
    refuse.times = 0;
    rmSync(dir, { recursive: true, force: true });
  });
  const cut = () => rewriteJsonl<{ seq: number }>(file, (recs) => recs.slice(0, 1));

  it.each(["EPERM", "EBUSY", "EACCES"])("refused for a moment (%s): it is written, and an append called meanwhile goes after it", async (code) => {
    Object.assign(refuse, { times: 2, code });
    const cutting = cut();
    const appended = appendJsonl(file, { seq: 3 });
    await expect(cutting).resolves.toEqual([{ seq: 1 }]);
    await appended;
    expect(await readJsonl(file)).toEqual([{ seq: 1 }, { seq: 3 }]);
    expect(readdirSync(dir)).toEqual(["log.jsonl"]);
  });

  it("refused for good: it fails, the old file is whole, no temp file is left, and the next write goes on", async () => {
    Object.assign(refuse, { times: Infinity, code: "EPERM" });
    await expect(cut()).rejects.toThrow("EPERM");
    expect(readFileSync(file, "utf8")).toBe('{"seq":1}\n{"seq":2}\n');
    expect(readdirSync(dir)).toEqual(["log.jsonl"]);
    refuse.times = 0;
    await expect(cut()).resolves.toEqual([{ seq: 1 }]);
  });
});
