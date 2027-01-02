import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changedDirs, WATCH_ALL, WATCH_MAX_DIRS, WorkspaceWatcher, type WatchChange } from "./watch.js";

describe("changedDirs", () => {
  it("maps changed paths to their parent folders, root as empty string", () => {
    expect(changedDirs(["a.txt", "src\\b.ts", "src/c/d.ts", "src/b.ts"])).toEqual({ dirs: ["", "src", "src/c"], git: true });
  });

  it("drops node_modules anywhere in the path", () => {
    expect(changedDirs(["node_modules/x/index.js", "pkg/node_modules/y.js"])).toEqual({ dirs: [], git: false });
    expect(changedDirs([".5ilence\\worktrees\\fix\\a.ts", ".5ilence/worktrees"])).toEqual({ dirs: [], git: false });
    expect(changedDirs([".5ilence/notes.md"])).toEqual({ dirs: [".5ilence"], git: true });
  });

  it("flags git for index/HEAD/refs but ignores the object store and logs", () => {
    expect(changedDirs([".git/objects/ab/cdef", ".git/logs/HEAD", ".git/objects"])).toEqual({ dirs: [], git: false });
    expect(changedDirs([".git/index"])).toEqual({ dirs: [], git: true });
    expect(changedDirs([".git/refs/heads/main"])).toEqual({ dirs: [], git: true });
  });

  it("turns a very large batch into the read-everything marker", () => {
    const many = Array.from({ length: WATCH_MAX_DIRS + 1 }, (_, i) => `d${i}/f.txt`);
    expect(changedDirs(many).dirs).toEqual([WATCH_ALL]);
  });

  it("ignores empty names", () => {
    expect(changedDirs(["", "./"])).toEqual({ dirs: [], git: false });
  });
});

describe("WorkspaceWatcher", () => {
  let ws: string;
  let watcher: WorkspaceWatcher;
  const changes: WatchChange[] = [];

  beforeEach(async () => {
    ws = await mkdtemp(path.join(os.tmpdir(), "silence-watch-"));
    await mkdir(path.join(ws, "src"));
    changes.length = 0;
    watcher = new WorkspaceWatcher((c) => changes.push(c), 50, () => {});
  });

  afterEach(async () => {
    watcher.stop();
    await rm(ws, { recursive: true, force: true });
  });

  async function waitFor(pred: () => boolean, ms = 3000) {
    const end = Date.now() + ms;
    while (!pred() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  }

  it("reports the folder of a new file, grouped into one change", async () => {
    await watcher.start(ws);
    await writeFile(path.join(ws, "src", "a.ts"), "1");
    await writeFile(path.join(ws, "src", "b.ts"), "2");
    await waitFor(() => changes.some((c) => c.dirs.includes("src")));
    expect(changes.some((c) => c.workspace === ws && c.dirs.includes("src"))).toBe(true);
  });

  // T-082: switching chats sends watch / unwatch / watch while the first `start` still waits.
  it("keeps only the last folder asked for, when starts and a stop overlap", async () => {
    const other = await mkdtemp(path.join(os.tmpdir(), "silence-watch-b-"));
    try {
      const first = watcher.start(ws);
      watcher.stop(ws);
      const second = watcher.start(other);
      await Promise.all([first, second]);
      expect(watcher.current).toBe(other);
      await writeFile(path.join(ws, "left.txt"), "x");
      await new Promise((r) => setTimeout(r, 300));
      expect(changes).toEqual([]);

      const third = watcher.start(ws);
      watcher.stop(ws);
      await third;
      expect(watcher.current).toBe("");
    } finally {
      watcher.stop();
      await rm(other, { recursive: true, force: true });
    }
  });

  it("stops reporting after stop, and stop for another workspace is a no-op", async () => {
    await watcher.start(ws);
    watcher.stop("/somewhere/else");
    expect(watcher.current).toBe(ws);
    watcher.stop(ws);
    expect(watcher.current).toBe("");
    await writeFile(path.join(ws, "late.txt"), "x");
    await new Promise((r) => setTimeout(r, 300));
    expect(changes).toEqual([]);
  });
});
