// T-435.1: a worktree lies in `.5ilence/worktrees` of the repository, with a name people can read. Real git.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AuditLog } from "../store/audit.js";
import { slugName } from "./place.js";
import { newWorktree, worktreeRecord } from "./records.js";
import { createWorktree, findWorktree, mergeWorktree, type NewWorktree, restoreWorktree, worktreeChanges } from "./worktrees.js";

const tmp = (p: string) => realpathSync.native(mkdtempSync(path.join(os.tmpdir(), p)));
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const commit = (cwd: string, file: string) => {
  writeFileSync(path.join(cwd, file), `${file}\n`);
  sh(cwd, "add", ".");
  sh(cwd, "commit", "-q", "-m", file);
};

function repo(): string {
  const root = path.join(tmp("place-"), "shop");
  mkdirSync(root);
  sh(root, "init", "-q", "-b", "main");
  sh(root, "config", "user.name", "t");
  sh(root, "config", "user.email", "t@t");
  sh(root, "config", "core.autocrlf", "false");
  commit(root, "a.txt");
  return root;
}
const at = (root: string, name: string) => path.join(root, ".5ilence", "worktrees", name);
const make = (root: string, o: NewWorktree = {}) => createWorktree(root, "shop", "forced", undefined, o);

describe("names", () => {
  it("come from the chat's words, as a folder name", () => {
    expect(slugName("Sửa lỗi Đăng nhập!")).toBe("sua-loi-dang-nhap");
    expect(slugName("first line\nsecond")).toBe("first-line");
    expect(slugName("../../etc/passwd")).toBe("etc-passwd");
    expect(slugName("one two three four five six seven eight nine ten")).toBe("one-two-three-four-five-six-seven-eight");
    expect(slugName("x".repeat(60))).toHaveLength(40);
    for (const s of ["", "  ", "修复登录", "!!!"]) expect(slugName(s)).toBe("");
    expect(["CON", "nul", "com1"].map(slugName)).toEqual(["chat-con", "chat-nul", "chat-com1"]);
    expect(slugName("Credentials")).toBe(""); // every path in such a folder would look like a secret
    expect(slugName("use ghp_abcdefghijklmnopqrstuvwxyz0123456789 please")).not.toContain("abcdefgh");
  });
});

describe("the place", { timeout: 60_000 }, () => {
  it("is in the repository, and git does not see it there", async () => {
    const root = repo();
    writeFileSync(path.join(root, ".gitignore"), "dist\n");
    sh(root, "add", ".");
    sh(root, "commit", "-q", "-m", "ignore");
    const w = await make(root, { name: "fix-login" });
    expect(w).toMatchObject({ path: at(root, "fix-login"), branch: "silence/fix-login", base: "main" });
    expect(w.start).toBeUndefined();
    writeFileSync(path.join(w.path, "new.txt"), "x\n");
    expect(sh(root, "status", "--porcelain", "--untracked-files=all")).toBe("");
    expect(readFileSync(path.join(root, ".gitignore"), "utf8")).toBe("dist\n");
    // In the worktree git sees its files as always.
    expect(sh(w.path, "status", "--porcelain")).toBe("?? new.txt");
  });

  it("takes the next number for a name in use: a folder, a branch, a worktree of before", async () => {
    const root = repo();
    mkdirSync(at(root, "x"), { recursive: true });
    sh(root, "branch", "silence/x-2");
    const w = await make(root, { name: "x", used: (d) => d.endsWith("x-3") });
    expect([path.basename(w.path), w.branch]).toEqual(["x-4", "silence/x-4"]);
    expect(path.basename((await make(root)).path)).toMatch(/^\d{8}-\d{4}-[0-9a-f]+$/);
  });

  it("gives chats that start at once a worktree each", async () => {
    const root = repo();
    const made = await Promise.all([1, 2, 3].map(() => make(root, { name: "same" })));
    expect(made.map((w) => path.basename(w.path)).sort()).toEqual(["same", "same-2", "same-3"]);
    expect(new Set(made.map((w) => w.branch)).size).toBe(3);
  });

  it("is the main checkout's, also from a worktree the user made", async () => {
    const root = repo();
    const own = path.join(tmp("place-own-"), "wt");
    sh(root, "worktree", "add", "-q", "-b", "own", own);
    expect((await make(own, { name: "n" })).path).toBe(at(root, "n"));
  });

  it("falls back to the old place where the new one leads out of the repository or is not hidden", async () => {
    const old = tmp("place-old-");
    const had = process.env.LOCALAPPDATA;
    process.env.LOCALAPPDATA = old;
    try {
      const linked = repo();
      const out = tmp("place-out-");
      symlinkSync(out, path.join(linked, ".5ilence"), "junction");
      expect((await make(linked, { name: "n" })).path).toBe(path.join(old, "silence", "worktrees", "shop", "n"));
      expect(existsSync(path.join(out, "worktrees"))).toBe(false);

      const shown = repo();
      mkdirSync(path.dirname(at(shown, "n")), { recursive: true });
      writeFileSync(at(shown, ".gitignore"), "# mine\n");
      expect((await make(shown, { name: "m" })).path).toBe(path.join(old, "silence", "worktrees", "shop", "m"));
      expect(readFileSync(at(shown, ".gitignore"), "utf8")).toBe("# mine\n");
    } finally {
      if (had === undefined) delete process.env.LOCALAPPDATA;
      else process.env.LOCALAPPDATA = had;
    }
  });

  it("does not copy other worktrees along with `.worktreeinclude`", async () => {
    const root = repo();
    writeFileSync(path.join(root, ".gitignore"), ".env\n");
    writeFileSync(path.join(root, ".worktreeinclude"), "*\n");
    writeFileSync(path.join(root, ".env"), "A=1\n");
    await make(root, { name: "one" });
    const two = await make(root, { name: "two" });
    expect(existsSync(path.join(two.path, ".env"))).toBe(true);
    expect(existsSync(path.join(two.path, ".5ilence"))).toBe(false);
  });
});

describe("whose it is", { timeout: 60_000 }, () => {
  it("is ours only with a record of this folder on this branch, until it was removed", async () => {
    const root = repo();
    const audit = new AuditLog(tmp("place-audit-"));
    const known = (d: string) => worktreeRecord(audit, d);
    const w = await newWorktree(audit, "s1", [], root, "shop", "write", undefined, { name: "n" });
    expect(await findWorktree(w.path, known)).toMatchObject({ path: w.path, branch: "silence/n", root });
    expect(await restoreWorktree(w.path, known)).toMatchObject({ base: "main", reason: "write" });
    // Other records of the same folder say nothing about whose it is.
    for (const kind of ["worktree.merge", "worktree.kept", "snapshot.remove"]) await audit.append({ session: "s1", kind, path: w.path });
    expect(await findWorktree(w.path, known)).not.toBeNull();
    sh(w.path, "switch", "-q", "-c", "other");
    expect(await findWorktree(w.path, known)).toBeNull();
    sh(w.path, "switch", "-q", "silence/n");
    await audit.append({ session: "s1", kind: "worktree.remove", path: w.path });
    expect(await findWorktree(w.path, known)).toBeNull();

    // Made by somebody else in the same place, also on a branch that looks like ours.
    sh(root, "worktree", "add", "-q", "-b", "silence/theirs", at(root, "theirs"));
    expect(await findWorktree(at(root, "theirs"), known)).toBeNull();
    // A name that was used is not given again, though the folder is gone.
    sh(root, "worktree", "remove", "--force", w.path);
    sh(root, "branch", "-D", "silence/n");
    expect(path.basename((await newWorktree(audit, "s2", [], root, "shop", "write", undefined, { name: "n" })).path)).toBe("n-2");
    expect(path.basename((await newWorktree(audit, "s3", [path.join(at(root, "z"), "pkg")], root, "shop", "write", undefined, { name: "z" })).path)).toBe("z-2");
  });

  it("leaves nothing behind when it cannot be written down", async () => {
    const root = repo();
    const audit = new AuditLog(tmp("place-audit-"));
    audit.append = async () => Promise.reject(new Error("disk full"));
    await expect(newWorktree(audit, "s", [], root, "shop", "write", undefined, { name: "n" })).rejects.toThrow("disk full");
    expect(existsSync(at(root, "n"))).toBe(false);
    expect(sh(root, "branch", "--list", "silence/n")).toBe("");
  });
});

describe("a chosen start", { timeout: 60_000 }, () => {
  it("does not count or merge the work it started from, until the base has it", async () => {
    const root = repo();
    sh(root, "switch", "-q", "-c", "ahead");
    commit(root, "others.txt");
    sh(root, "switch", "-q", "main");
    const w = await make(root, { name: "n", from: "ahead", branch: "feat/mine" });
    expect(w).toMatchObject({ branch: "feat/mine", start: sh(root, "rev-parse", "ahead") });
    commit(w.path, "mine.txt");
    expect(await worktreeChanges(w)).toEqual({ files: [{ path: "mine.txt", added: 1, removed: 0 }], commits: 1 });
    const no = await mergeWorktree(w, "t");
    expect(no).toMatchObject({ ok: false, message: expect.stringContaining("not in main yet") });
    sh(root, "merge", "-q", "--ff-only", "ahead");
    expect((await mergeWorktree(w, "t")).ok).toBe(true);
    expect(existsSync(path.join(root, "mine.txt"))).toBe(true);
    expect((await worktreeChanges(w)).commits).toBe(0);
  });

  it("from HEAD still merges after the user amended that commit", async () => {
    const root = repo();
    commit(root, "b.txt");
    const w = await make(root, { name: "n" });
    commit(w.path, "mine.txt");
    sh(root, "commit", "-q", "--amend", "-m", "better words");
    expect((await mergeWorktree(w, "t")).ok).toBe(true);
  });

  it("refuses names that are no branch, one that is there, and a start that is not", async () => {
    const root = repo();
    for (const [o, why] of [[{ branch: "-D" }, /not a branch name/], [{ branch: "a..b" }, /not a branch name/], [{ branch: "main" }, /already/], [{ from: "--all" }, /no commit/], [{ from: "nope" }, /no commit/]] as const) await expect(make(root, o)).rejects.toThrow(why);
    expect(existsSync(path.join(root, ".5ilence"))).toBe(false);
    rmSync(root, { recursive: true, force: true });
  });
});
