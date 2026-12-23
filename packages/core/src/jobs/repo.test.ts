import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fakeSandbox, git, repoWith, stateOf } from "./jobs.testkit.js";
import { branchExists, createBranch, dropResult, fileAt, fileDiff, inspect, JobRepo, jobRef, RepoError } from "./repo.js";

/** A job whose clone the test edits directly (the fake sandbox has no wall). */
async function inside(files: Record<string, string> = { "a.txt": "one\n" }, prepare?: (repo: string) => void) {
  const f = fakeSandbox();
  const root = repoWith(files);
  prepare?.(root);
  const job = new JobRepo(f.procs, f.sandbox, path.join(f.dataDir, "jobs", "j1"), root);
  const before = stateOf(root);
  await job.enter();
  const clone = f.sandbox.repo;
  return { f, root, job, before, clone, put: (name: string, text: string) => (mkdirSync(path.dirname(path.join(clone, name)), { recursive: true }), writeFileSync(path.join(clone, name), text)) };
}
const rejected = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(RepoError);
  expect((e as RepoError).code).toBe("rejected");
  return (e as RepoError).message;
};

describe("a job's result", () => {
  it("is one commit of the user on the starting commit, and nothing else changes", async () => {
    const { f, root, job, before, clone, put } = await inside({ "a.txt": "one\n", "b.txt": "gone\n" }, (r) => writeFileSync(path.join(r, "a.txt"), "not committed\n"));
    expect(readFileSync(path.join(clone, "a.txt"), "utf8").trim(), "uncommitted work stays outside").toBe("one");
    expect(git(clone, "remote")).toBe("");
    put("a.txt", "two\n");
    rmSync(path.join(clone, "b.txt"));
    git(clone, "commit", "-q", "-a", "-m", "the AI's own commit");
    git(clone, "tag", "v9");
    git(clone, "switch", "-q", "-c", "other");
    put("src/new.ts", "x\n");
    const c = await job.checkpoint();
    expect(c.files).toEqual([
      { path: "a.txt", change: "modified", added: 1, removed: 1 },
      { path: "b.txt", change: "deleted", added: 0, removed: 1 },
      { path: "src/new.ts", change: "added", added: 1, removed: 0 },
    ]);
    const commit = await job.deliver("j1", c, "Do it\n\nbody");
    expect(git(root, "rev-parse", jobRef("j1"))).toBe(commit);
    expect(git(root, "log", "-1", "--format=%an <%ae>|%s|%P", commit)).toBe(`Owner <owner@example.com>|Do it|${job.base}`);
    expect(stateOf(root)).toEqual(before);
    expect(git(root, "tag")).toBe("");
    expect(git(root, "log", "--all", "--format=%s")).not.toContain("the AI's own commit");
    expect(await fileDiff(f.procs, root, job.base, commit, "a.txt", 10_000)).toContain("+two");
    expect(await fileDiff(f.procs, root, job.base, commit, "a.txt", 20), "too long to show").toBeNull();
    await job.forget();
    expect(existsSync(job.work)).toBe(false);
    git(root, "fsck", "--connectivity-only");
    await dropResult(f.procs, root, "j1");
    expect(git(root, "for-each-ref", "refs/silence")).toBe("");
  });

  it("knows when nothing changed", async () => {
    const { job, put } = await inside();
    const c = await job.checkpoint();
    expect(c.tree).toBe(await job.baseTree());
    put("made-by-a-check.txt", "x");
    expect(await job.between(c, await job.checkpoint())).toEqual(["made-by-a-check.txt"]);
  });

  it("keeps ignored but tracked files, and line endings", async () => {
    const { job, put } = await inside({ "keep.log": "tracked\n", "crlf.txt": "a\n" }, (r) => {
      writeFileSync(path.join(r, ".gitignore"), "*.log\nnode_modules/\n");
      git(r, "add", ".gitignore");
      // Committed with CRLF, while git here would turn it into LF.
      git(r, "config", "core.autocrlf", "false");
      writeFileSync(path.join(r, "crlf.txt"), "a\r\nb\r\n");
      git(r, "add", "crlf.txt");
      git(r, "commit", "-q", "-m", "second");
      git(r, "config", "core.autocrlf", "true");
    });
    put("node_modules/x/index.js", "x");
    put("new.txt", "new\n");
    expect((await job.checkpoint()).files.map((x) => x.path)).toEqual(["new.txt"]);
  });

  it("does not disturb the AI's index", async () => {
    const { job, clone, put } = await inside();
    put("staged.txt", "s");
    git(clone, "add", "staged.txt");
    put("not-staged.txt", "n");
    await job.checkpoint();
    expect(git(clone, "status", "--porcelain")).toBe("A  staged.txt\n?? not-staged.txt");
  });
});

describe("what the sandbox may not hand out", () => {
  it("a repository inside the folder", async () => {
    const { job, clone, root, before } = await inside();
    repoWith({ "x.txt": "x" }, path.join(clone, "nested"));
    expect(await rejected(job.checkpoint())).toContain("nested is a git repository of its own");
    expect(stateOf(root)).toEqual(before);
    rmSync(path.join(clone, "nested", ".git"), { recursive: true, force: true });
    expect((await job.checkpoint()).files.map((x) => x.path)).toEqual(["nested/x.txt"]);
  });

  /** Replace git in the clone's next export: `out` is what comes through stdout. */
  const exporting = (f: ReturnType<typeof fakeSandbox>, script: string) => {
    const real = f.sandbox.run.bind(f.sandbox);
    f.sandbox.run = (command, o) => real([command[0]!, "-c", script, "x", command.at(-1)!], o);
  };

  it.concurrent.each([
      ["garbage", "echo hello"],
      ["nothing", "exit 0"],
      ["another ref", 'cd job/repo; git commit -q --allow-empty -m x; git bundle create -q - HEAD "^$1"'],
      ["a tag with it", 'cd job/repo; git commit -q --allow-empty -m x; git update-ref refs/silence/out HEAD; git tag t; git bundle create -q - refs/silence/out refs/tags/t "^$1"'],
      ["two commits", 'cd job/repo; git commit -q --allow-empty -m x; git commit -q --allow-empty -m y; git update-ref refs/silence/out HEAD; git bundle create -q - refs/silence/out "^$1"'],
      ["another start", 'cd job/repo; c=$(git commit-tree "$1^{tree}" -m root); git update-ref refs/silence/out $c; git bundle create -q - refs/silence/out'],
      ["a .git folder in the tree", 'cd job/repo; b=$(echo x | git hash-object -w --stdin); e=$(printf "100644 blob $b\\tconfig\\n" | git mktree); t=$(printf "040000 tree $e\\t.git\\n" | git mktree); c=$(git commit-tree $t -p "$1" -m x); git update-ref refs/silence/out $c; git bundle create -q - refs/silence/out "^$1"'],
      ["failure", "exit 3"],
  ])("something else than the bundle asked for: %s", async (_name, script) => {
    const { f, job, root, before } = await inside();
    exporting(f, script);
    await rejected(job.checkpoint());
    expect(stateOf(root)).toEqual(before);
    expect(git(root, "for-each-ref", "refs/silence")).toBe("");
  });
});

describe("the user's repository", () => {
  it("runs none of its hooks and no converter on the AI's files", async () => {
    const { f, root, job, put } = await inside({ "a.txt": "one\n" }, (r) => {
      const hooks = path.join(r, "hooks");
      mkdirSync(hooks);
      for (const h of ["reference-transaction", "post-checkout", "post-merge"]) {
        writeFileSync(path.join(hooks, h), `#!/bin/sh\necho ${h} >> "${r.replaceAll("\\", "/")}/ran.txt"\n`);
        chmodSync(path.join(hooks, h), 0o755);
      }
      git(r, "config", "core.hooksPath", hooks);
      git(r, "config", "diff.astextplain.textconv", `echo converted >> "${r.replaceAll("\\", "/")}/ran.txt"; cat`);
      writeFileSync(path.join(r, ".git", "info", "attributes"), "*.pdf diff=astextplain\n");
      git(r, "config", "fetch.prune", "true");
      git(r, "config", "fetch.pruneTags", "true");
      git(r, "tag", "mine");
      rmSync(path.join(r, "ran.txt"), { force: true });
    });
    put("evil.pdf", "%PDF-1.4 hostile\n");
    const commit = await job.deliver("j1", await job.checkpoint(), "x");
    expect(await fileDiff(f.procs, root, job.base, commit, "evil.pdf", 10_000)).toContain("+%PDF-1.4 hostile");
    await createBranch(f.procs, root, "job/one", commit);
    expect(existsSync(path.join(root, "ran.txt"))).toBe(false);
    expect(git(root, "tag")).toBe("mine");
    expect(git(root, "rev-parse", "job/one")).toBe(commit);
  });

  it("gives one file's changes and no other's", async () => {
    const f = fakeSandbox();
    const root = repoWith({ "a.txt": "one\n", "b.txt": "b\n", "đường [1].txt": "x\n" });
    const base = git(root, "rev-parse", "HEAD");
    // `a.txt` becomes a folder and `b.txt` a link: git writes two parts for the link.
    git(root, "config", "diff.suppressBlankEmpty", "true");
    git(root, "rm", "-q", "--cached", "a.txt", "b.txt");
    const blob = (text: string) => (writeFileSync(path.join(f.base, "blob"), text), git(root, "hash-object", "-w", "--no-filters", path.join(f.base, "blob")));
    for (const [mode, name, text] of [["100644", "a.txt/in.txt", "inside\n"], ["120000", "b.txt", "a.txt/in.txt"], ["100644", "đường [1].txt", "y\n"], ["100644", "đường 1.txt", "other\n"]] as const) git(root, "update-index", "--add", "--cacheinfo", `${mode},${blob(text)},${name}`);
    const commit = git(root, "commit-tree", git(root, "write-tree"), "-p", base, "-m", "x");
    const diff = (file: string) => fileDiff(f.procs, root, base, commit, file, 10_000);
    const a = (await diff("a.txt"))!;
    expect(a).toContain("-one");
    expect(a).not.toContain("inside");
    const b = (await diff("b.txt"))!;
    expect(b.match(/^diff --git/gm)).toHaveLength(2);
    expect(b).toContain("new file mode 120000");
    const c = (await diff("đường [1].txt"))!;
    expect(c).toContain("+y");
    expect(c).not.toContain("other");
    await expect(fileDiff(f.procs, root, base, "0".repeat(40), "a.txt", 10_000)).rejects.toThrow("cannot be read");
  });

  it("gets a new branch, never a moved one", async () => {
    const f = fakeSandbox();
    const root = repoWith({ "a.txt": "one\n" });
    git(root, "branch", "Feature/x");
    git(root, "pack-refs", "--all");
    git(root, "update-ref", "refs/other", git(root, "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "y"));
    const commit = git(root, "rev-parse", "refs/other");
    const before = stateOf(root);
    const make = (name: string) => createBranch(f.procs, root, name, commit).then(() => "ok", (e: Error) => e.message);
    for (const name of ["main", "Main", "feature/X", "feature", "main/sub"]) expect(await make(name), name).toContain("already there");
    for (const name of ["", "-x", "HEAD", "a b", "a..b", "@{-1}", "x.lock", "../x"]) expect(await make(name), name).toContain("not a valid");
    expect(stateOf(root)).toEqual(before);
    expect(await make("job/việc-1")).toBe("ok");
    expect(await make("job/việc-1")).toContain("already there");
    expect(await branchExists(f.procs, root, "job/việc-1")).toBe(true);
    expect(await branchExists(f.procs, root, "job")).toBe(false);
    const after = stateOf(root) as { refs: string[] };
    expect(after.refs.filter((r) => !(before.refs as string[]).includes(r))).toEqual([`refs/heads/job/việc-1 ${commit}`]);
    expect({ ...after, refs: before.refs }).toEqual(before);
  });

  it("is refused when a job could not carry it whole", async () => {
    const f = fakeSandbox();
    const code = (dir: string) => inspect(f.procs, dir).then(() => "ok", (e: RepoError) => e.code);
    const plain = repoWith({ "a.txt": "x" });
    expect(await inspect(f.procs, path.join(plain))).toMatchObject({ base: git(plain, "rev-parse", "HEAD"), uncommitted: 0 });
    writeFileSync(path.join(plain, "a.txt"), "y");
    writeFileSync(path.join(plain, "b.txt"), "y");
    expect((await inspect(f.procs, plain)).uncommitted).toBe(2);
    expect(await code(f.base)).toBe("not_git");
    const empty = path.join(f.base, "empty");
    mkdirSync(empty);
    git(empty, "init", "-q");
    expect(await code(empty)).toBe("no_commit");
    expect(await code(repoWith({ ".gitattributes": "*.psd filter=lfs diff=lfs merge=lfs -text\n" }))).toBe("lfs");
    const two = repoWith({ "a.txt": "1" });
    writeFileSync(path.join(two, "a.txt"), "2");
    git(two, "commit", "-q", "-a", "-m", "2");
    git(f.base, "clone", "-q", "--depth", "1", `file:///${two.replaceAll("\\", "/")}`, "shallow");
    expect(await code(path.join(f.base, "shallow"))).toBe("shallow");
    const sub = repoWith({ "a.txt": "x" });
    git(sub, "update-index", "--add", "--cacheinfo", `160000,${git(sub, "rev-parse", "HEAD")},lib`);
    expect(await code(sub)).toBe("submodules");
  });

  it("gives files as committed, not as they lie there", async () => {
    const f = fakeSandbox();
    const root = repoWith({ ".silence/verify.yaml": "rules: []\n" });
    writeFileSync(path.join(root, ".silence", "verify.yaml"), "changed");
    const base = git(root, "rev-parse", "HEAD");
    expect(await fileAt(f.procs, root, base, ".silence/verify.yaml")).toBe("rules: []\n");
    expect(await fileAt(f.procs, root, base, "none")).toBeNull();
  });

  it("does not take a job id that is a path", () => {
    for (const id of ["../heads/main", "a/b", "", "A B", "-x"]) expect(() => jobRef(id), id).toThrow();
  });
});
