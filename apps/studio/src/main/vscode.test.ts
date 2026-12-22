import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { fileExists, findVsCode, openInVsCode } from "./vscode";

const tmp = mkdtempSync(path.join(os.tmpdir(), "silence-vscode-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

function fakeInstall(name: string): { bin: string; program: string } {
  const bin = path.join(tmp, name, "bin");
  mkdirSync(bin, { recursive: true });
  if (process.platform === "win32") {
    writeFileSync(path.join(bin, "code.cmd"), "@echo off\n");
    const program = path.join(tmp, name, "Code.exe");
    writeFileSync(program, "");
    return { bin, program };
  }
  const program = path.join(bin, "code");
  writeFileSync(program, "#!/bin/sh\n");
  chmodSync(program, 0o755);
  return { bin, program };
}

const pathOf = (...dirs: string[]): NodeJS.ProcessEnv => ({ PATH: dirs.join(path.delimiter) });

describe("findVsCode", () => {
  it("finds the program behind `code` on PATH", () => {
    const a = fakeInstall("a");
    expect(findVsCode(pathOf(path.join(tmp, "none"), a.bin))).toBe(a.program);
  });

  it("is null without VS Code", () => {
    expect(findVsCode(pathOf(tmp))).toBeNull();
    expect(findVsCode({})).toBeNull();
  });

  it("skips relative entries and node_modules", () => {
    const planted = fakeInstall(path.join("repo", "node_modules"));
    expect(findVsCode(pathOf(planted.bin, "."))).toBeNull();
  });
});

describe("openInVsCode", () => {
  // Node stands in for VS Code: it runs `<root>/index.js`, which records the arguments it got.
  const root = path.join(tmp, "my repo & co");
  const record = path.join(tmp, "argv.json");
  mkdirSync(path.join(root, "src"), { recursive: true });
  writeFileSync(path.join(root, "index.js"), `require("fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)))`);
  writeFileSync(path.join(root, "src", "a & b.ts"), "x\n");
  writeFileSync(path.join(tmp, "outside.ts"), "x\n");

  async function argv(req: unknown): Promise<string[]> {
    rmSync(record, { force: true });
    expect(await openInVsCode(req, process.execPath)).toEqual({ ok: true });
    await expect.poll(() => existsSync(record) && readFileSync(record, "utf8").endsWith("]"), { timeout: 15_000 }).toBe(true);
    return JSON.parse(readFileSync(record, "utf8")) as string[];
  }

  it("passes the file and line as single arguments", async () => {
    const file = path.join(root, "src", "a & b.ts");
    expect(await argv({ root, path: "src/a & b.ts", line: 12 })).toEqual(["--goto", `${file}:12`]);
    expect(await argv({ root, path: file })).toEqual([file]);
  });

  it("opens the folder alone", async () => {
    expect(await argv({ root })).toEqual([]);
  });

  it("refuses paths outside the folder, missing files and bad requests", async () => {
    for (const req of [
      { root, path: "../outside.ts" },
      { root, path: path.join(tmp, "outside.ts") },
      { root, path: "src/missing.ts" },
      { root: "relative" },
      { root, path: 3 },
      null,
    ]) {
      expect((await openInVsCode(req, process.execPath)).ok).toBe(false);
    }
  });

  it("fileExists: only a file really on disk inside the folder (T-219)", async () => {
    expect(await fileExists({ root, path: "src/a & b.ts" })).toBe(true);
    expect(await fileExists({ root, path: path.join(root, "src", "a & b.ts") })).toBe(true);
    for (const req of [{ root, path: "src/missing.ts" }, { root, path: "src" }, { root, path: "../outside.ts" }, { root: "relative", path: "a" }, { root }, null]) {
      expect(await fileExists(req)).toBe(false);
    }
  });

  it("refuses without VS Code, or with one inside the folder", async () => {
    expect((await openInVsCode({ root }, null)).ok).toBe(false);
    expect((await openInVsCode({ root }, path.join(root, "index.js"))).ok).toBe(false);
  });
});
