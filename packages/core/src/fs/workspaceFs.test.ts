import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { list, MAX_IMAGE_FILE_BYTES, read, readImage, resolveInside, tree, TREE_TRUNCATED, workspaceRoot } from "./workspaceFs.js";

let base: string;
let ws: string;
let outside: string;

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "silence-fs-"));
  ws = path.join(base, "ws");
  outside = path.join(base, "outside");
  await mkdir(path.join(ws, "src"), { recursive: true });
  await mkdir(outside);
  await writeFile(path.join(ws, "a.txt"), "hello\n");
  await writeFile(path.join(ws, "src", "b.ts"), "export {};\n");
  await writeFile(path.join(outside, "secret.txt"), "nope");
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("resolveInside", () => {
  it("allows paths inside, including ones that do not exist yet", async () => {
    const root = await workspaceRoot(ws);
    expect(await resolveInside(root, "src/b.ts")).toBe(path.join(root, "src", "b.ts"));
    expect(await resolveInside(root, "new/file.txt")).toBe(path.join(root, "new", "file.txt"));
  });

  it("blocks .., absolute paths and symlinks out of the workspace", async () => {
    const root = await workspaceRoot(ws);
    await expect(resolveInside(root, "../outside/secret.txt")).rejects.toThrow(/escapes workspace/);
    await expect(resolveInside(root, "src/../../outside/secret.txt")).rejects.toThrow(/escapes workspace/);
    await expect(resolveInside(root, path.join(outside, "secret.txt"))).rejects.toThrow(/escapes workspace/);
    let linked = true;
    try {
      await symlink(outside, path.join(ws, "link"), "junction");
    } catch {
      linked = false; // no symlink rights: the check above still covers .. and absolute paths
    }
    if (linked) await expect(resolveInside(root, "link/secret.txt")).rejects.toThrow(/escapes workspace/);
  });
});

describe("read", () => {
  it("reads text inside and refuses outside", async () => {
    expect(await read(ws, "a.txt")).toBe("hello\n");
    await expect(read(ws, "../outside/secret.txt")).rejects.toThrow(/escapes workspace/);
  });
});

describe("tree", () => {
  it("lists folders and files outside git, skipping .git and node_modules", async () => {
    await mkdir(path.join(ws, "node_modules", "x"), { recursive: true });
    const lines = (await tree(ws)).split("\n");
    expect(lines).toEqual(expect.arrayContaining(["a.txt", "src", "src/b.ts"]));
    expect(lines.some((l) => l.startsWith("node_modules"))).toBe(false);
  });

  it("follows .gitignore in a repo and keeps hidden and untracked files", async () => {
    execFileSync("git", ["init", "-q"], { cwd: ws });
    await writeFile(path.join(ws, ".gitignore"), "build/\n");
    await mkdir(path.join(ws, "build"));
    await writeFile(path.join(ws, "build", "out.js"), "");
    await writeFile(path.join(ws, ".env.example"), "");
    const lines = (await tree(ws)).split("\n");
    expect(lines).toEqual(expect.arrayContaining([".gitignore", ".env.example", "a.txt", "src", "src/b.ts"]));
    expect(lines.some((l) => l.startsWith("build"))).toBe(false);
  });

  it("cuts at max with a truncated marker", async () => {
    const lines = (await tree(ws, 2)).split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe(TREE_TRUNCATED);
  });
});

describe("list", () => {
  it("lists one level, folders first, empty folder as a folder, outside git skipping .git and node_modules", async () => {
    await mkdir(path.join(ws, "empty"));
    await mkdir(path.join(ws, "node_modules", "x"), { recursive: true });
    await mkdir(path.join(ws, ".git"));
    expect(await list(ws, "")).toEqual([
      { name: "empty", dir: true },
      { name: "src", dir: true },
      { name: "a.txt", dir: false },
    ]);
    expect(await list(ws, "src")).toEqual([{ name: "b.ts", dir: false }]);
    expect(await list(ws, "empty")).toEqual([]);
  });

  it("follows .gitignore in a repo, in subfolders too, and hides .git", async () => {
    execFileSync("git", ["init", "-q"], { cwd: ws });
    await writeFile(path.join(ws, ".gitignore"), "build/\n*.log\n");
    await mkdir(path.join(ws, "build"));
    await writeFile(path.join(ws, "src", "debug.log"), "");
    await writeFile(path.join(ws, ".env.example"), "");
    const names = (await list(ws, "")).map((e) => e.name);
    expect(names).toEqual(["src", ".env.example", ".gitignore", "a.txt"]);
    expect((await list(ws, "src")).map((e) => e.name)).toEqual(["b.ts"]);
  });

  it("refuses folders outside the workspace", async () => {
    await expect(list(ws, "../outside")).rejects.toThrow(/escapes workspace/);
    await expect(list(ws, outside)).rejects.toThrow(/escapes workspace/);
  });
});

describe("readImage", () => {
  it("returns a data URL for an image", async () => {
    await writeFile(path.join(ws, "p.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const img = await readImage(ws, "p.png");
    expect(img).toEqual({ path: "p.png", mime: "image/png", bytes: 4, data_url: "data:image/png;base64,iVBORw==" });
  });

  it("refuses non-images, large files and paths outside", async () => {
    await expect(readImage(ws, "a.txt")).rejects.toThrow(/not an image/);
    await writeFile(path.join(ws, "big.png"), Buffer.alloc(MAX_IMAGE_FILE_BYTES + 1));
    await expect(readImage(ws, "big.png")).rejects.toThrow(/larger than the 5 MB limit/);
    await writeFile(path.join(outside, "x.png"), "x");
    await expect(readImage(ws, "../outside/x.png")).rejects.toThrow(/escapes workspace/);
  });
});
