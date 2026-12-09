import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { blobsAt, deleteSnapshots, diffFiles, hasSnapshot, KEEP_REWIND_SNAPSHOTS, KEEP_SNAPSHOTS, listRewindSnapshots, listSnapshots, restorePaths, snapshotRef, takeSnapshot, turnDiff } from "./snapshot.js";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();
const read = (f: string) => readFileSync(f, "utf8").replace(/\r\n/g, "\n");

function repo(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "core-snap-"));
  git(root, "init", "-q");
  git(root, "config", "core.autocrlf", "false");
  writeFileSync(path.join(root, "a.txt"), "one\n");
  writeFileSync(path.join(root, "b.txt"), "bee\n");
  git(root, "add", "-A");
  git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "init");
  return root;
}

describe("named snapshots (T-103.11)", () => {
  it("rejects names that could leave the snapshot folder", () => {
    expect(() => snapshotRef("s", "../x" as never)).toThrow();
    expect(() => snapshotRef("a/b", 1)).toThrow();
    expect(snapshotRef("s", "3-end")).toBe("refs/silence/snap/s/3-end");
    expect(snapshotRef("s", "rewind-2")).toBe("refs/silence/snap/s/rewind-2");
  });

  it("diffs start and end of a turn, with added / modified / deleted", async () => {
    const root = repo();
    await takeSnapshot(root, "s", 1);
    writeFileSync(path.join(root, "a.txt"), "two\n");
    writeFileSync(path.join(root, "new.txt"), "n\n");
    execFileSync(process.platform === "win32" ? "cmd" : "rm", process.platform === "win32" ? ["/c", "del", "b.txt"] : ["b.txt"], { cwd: root });
    await takeSnapshot(root, "s", "1-end");
    const d = await diffFiles(root, "s", 1, "1-end");
    expect(d?.sort((x, y) => x.path.localeCompare(y.path))).toEqual([
      { path: "a.txt", change: "modified" },
      { path: "b.txt", change: "deleted" },
      { path: "new.txt", change: "added" },
    ]);
    expect(await diffFiles(root, "s", "1-end")).toEqual([]);
    expect(await diffFiles(root, "s", 7)).toBeNull();
  });

  it("restores and removes only the listed paths, without touching HEAD or the index", async () => {
    const root = repo();
    mkdirSync(path.join(root, "sub"));
    await takeSnapshot(root, "s", 1);
    writeFileSync(path.join(root, "a.txt"), "two\n");
    writeFileSync(path.join(root, "b.txt"), "user edit\n");
    writeFileSync(path.join(root, "sub", "made.txt"), "ai\n");
    git(root, "add", "b.txt");
    const head = git(root, "rev-parse", "HEAD");
    const staged = git(root, "diff", "--cached", "--name-only");
    const r = await restorePaths(root, "s", 1, ["a.txt", "sub/made.txt"]);
    expect(r).toEqual({ restored: ["a.txt"], removed: ["sub/made.txt"] });
    expect(read(path.join(root, "a.txt"))).toBe("one\n");
    expect(existsSync(path.join(root, "sub", "made.txt"))).toBe(false);
    expect(read(path.join(root, "b.txt"))).toBe("user edit\n");
    expect(git(root, "rev-parse", "HEAD")).toBe(head);
    expect(git(root, "diff", "--cached", "--name-only")).toBe(staged);
  });

  it("works from a chat folder inside the repo (paths are repo-relative)", async () => {
    const root = repo();
    mkdirSync(path.join(root, "pkg"));
    writeFileSync(path.join(root, "pkg", "x.txt"), "x1\n");
    await takeSnapshot(path.join(root, "pkg"), "s", 1);
    writeFileSync(path.join(root, "pkg", "x.txt"), "x2\n");
    const d = await diffFiles(path.join(root, "pkg"), "s", 1);
    expect(d).toEqual([{ path: "pkg/x.txt", change: "modified" }]);
    await restorePaths(path.join(root, "pkg"), "s", 1, ["pkg/x.txt"]);
    expect(read(path.join(root, "pkg", "x.txt"))).toBe("x1\n");
  });

  it("reads blob ids of a snapshot and of the workspace now", async () => {
    const root = repo();
    await takeSnapshot(root, "s", 1);
    const then = await blobsAt(root, "s", ["a.txt", "zzz.txt"], 1);
    expect(then?.has("a.txt")).toBe(true);
    expect(then?.has("zzz.txt")).toBe(false);
    writeFileSync(path.join(root, "a.txt"), "changed\n");
    const now = await blobsAt(root, "s", ["a.txt"]);
    expect(now?.get("a.txt")).not.toBe(then?.get("a.txt"));
  });

  it("prunes start and end of a turn together, and keeps a few rewind snapshots", async () => {
    const root = repo();
    await takeSnapshot(root, "s", 1);
    await takeSnapshot(root, "s", "1-end");
    // Older snapshots as refs in one git call (T-183: one takeSnapshot per name took ~1 s each on Windows);
    // the takeSnapshot calls after them do the pruning under test.
    const commit = git(root, "rev-parse", snapshotRef("s", 1));
    const bulk = (names: string[]) => execFileSync("git", ["update-ref", "--stdin"], { cwd: root, input: names.map((n) => `create ${snapshotRef("s", n)} ${commit}\n`).join("") });
    bulk(Array.from({ length: KEEP_SNAPSHOTS - 1 }, (_, i) => [`${i + 2}`, `${i + 2}-end`]).flat());
    await takeSnapshot(root, "s", KEEP_SNAPSHOTS + 1);
    await takeSnapshot(root, "s", `${KEEP_SNAPSHOTS + 1}-end`);
    const turns = await listSnapshots(root, "s");
    expect(turns.length).toBe(KEEP_SNAPSHOTS);
    expect(turns[0]).toBe(2);
    expect(await hasSnapshot(root, "s", "1-end")).toBe(false);
    expect(await hasSnapshot(root, "s", "2-end")).toBe(true);
    expect(await hasSnapshot(root, "s", `${KEEP_SNAPSHOTS + 1}-end`)).toBe(true);
    bulk(Array.from({ length: KEEP_REWIND_SNAPSHOTS + 1 }, (_, i) => `rewind-${i + 1}`));
    await takeSnapshot(root, "s", `rewind-${KEEP_REWIND_SNAPSHOTS + 2}`);
    expect(await listRewindSnapshots(root, "s")).toEqual([3, 4, 5, 6, 7]);
  });
});

describe("temporary index seeded from the repo's index (T-178)", () => {
  it("sees a same-size edit made right after the index was written (racy git)", async () => {
    const root = repo();
    git(root, "add", "-A"); // rewrites the index now
    writeFileSync(path.join(root, "a.txt"), "two\n"); // same size as "one\n", same second
    await takeSnapshot(root, "s", 1);
    expect(git(root, "show", `${snapshotRef("s", 1)}:a.txt`)).toBe("two");
  });

  it("sees edits to files marked assume-unchanged or skip-worktree", async () => {
    const root = repo();
    git(root, "update-index", "--assume-unchanged", "a.txt");
    git(root, "update-index", "--skip-worktree", "b.txt");
    writeFileSync(path.join(root, "a.txt"), "changed a\n");
    writeFileSync(path.join(root, "b.txt"), "changed b\n");
    await takeSnapshot(root, "s", 1);
    expect(git(root, "show", `${snapshotRef("s", 1)}:a.txt`)).toBe("changed a");
    expect(git(root, "show", `${snapshotRef("s", 1)}:b.txt`)).toBe("changed b");
  });

  it("gives the same tree as an empty index, new and deleted files included, and leaves the repo's index alone", async () => {
    const root = repo();
    writeFileSync(path.join(root, "a.txt"), "edited\n");
    writeFileSync(path.join(root, "new.txt"), "n\n");
    execFileSync(process.platform === "win32" ? "cmd" : "rm", process.platform === "win32" ? ["/c", "del", "b.txt"] : ["b.txt"], { cwd: root });
    const before = git(root, "status", "--porcelain");
    await takeSnapshot(root, "s", 1);
    const gd = git(root, "rev-parse", "--absolute-git-dir");
    const idx = path.join(gd, "fresh.idx");
    const env = { ...process.env, GIT_INDEX_FILE: idx };
    execFileSync("git", ["add", "-A", "--", "."], { cwd: root, env, stdio: "pipe" });
    const fresh = execFileSync("git", ["write-tree"], { cwd: root, env }).toString().trim();
    expect(git(root, "rev-parse", `${snapshotRef("s", 1)}^{tree}`)).toBe(fresh);
    expect(git(root, "status", "--porcelain")).toBe(before);
  });
});

describe("turnDiff (T-103.8)", () => {
  it("only this turn's changes, new files included, with line counts", async () => {
    const root = repo();
    writeFileSync(path.join(root, "a.txt"), "one\nuncommitted before the turn\n");
    await takeSnapshot(root, "s", 4);
    writeFileSync(path.join(root, "b.txt"), "bee\nturn line\n");
    writeFileSync(path.join(root, "new.ts"), "export const x = 1;\n");
    const d = await turnDiff(root, "s", 4, 100_000);
    expect(d?.files.sort((x, y) => x.path.localeCompare(y.path))).toEqual([
      { path: "b.txt", added: 1, removed: 0 },
      { path: "new.ts", added: 1, removed: 0 },
    ]);
    expect(d?.diff).toContain("+turn line");
    expect(d?.diff).toContain("+export const x = 1;");
    expect(d?.diff).not.toContain("uncommitted before the turn");
    expect(d?.cut).toBe(false);
    const short = await turnDiff(root, "s", 4, 20);
    expect(short?.cut).toBe(true);
    expect(short?.diff.length).toBe(20);
  }, 60_000);

  it("null without a start snapshot or outside git", async () => {
    const root = repo();
    expect(await turnDiff(root, "s", 9, 1000)).toBeNull();
    expect(await turnDiff(mkdtempSync(path.join(os.tmpdir(), "core-nogit-")), "s", 1, 1000)).toBeNull();
  }, 60_000);

  it("deletes every snapshot of one chat only; 0 outside git, a missing folder or a bad id (T-149)", async () => {
    const root = repo();
    for (const n of [1, "1-end", "rewind-1"] as const) await takeSnapshot(root, "a", n);
    await takeSnapshot(root, "ab", 1);
    expect(await deleteSnapshots(root, "a")).toBe(3);
    expect(await hasSnapshot(root, "a", 1)).toBe(false);
    expect(await listSnapshots(root, "ab")).toEqual([1]);
    expect(await deleteSnapshots(root, "a")).toBe(0);
    expect(await deleteSnapshots(root, "../ab")).toBe(0);
    expect(await deleteSnapshots(mkdtempSync(path.join(os.tmpdir(), "core-nogit-")), "a")).toBe(0);
    expect(await deleteSnapshots(path.join(os.tmpdir(), "core-missing-folder-t149"), "a")).toBe(0);
  }, 60_000);
});
