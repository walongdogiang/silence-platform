import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, StartOptions, UserMessage } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { takeSnapshot } from "../git/snapshot.js";
import { createWorktree, discardWorktree, isDirty, isIncluded, mergeWorktree, newFileLines, parseInclude, repoRoot, unmergedFiles, worktreeChanges, worktreeName } from "./worktrees.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function repo(): string {
  const root = path.join(tmp("wt-parent-"), "shop");
  mkdirSync(root);
  sh(root, "init", "-q", "-b", "main");
  sh(root, "config", "user.name", "t");
  sh(root, "config", "user.email", "t@t");
  sh(root, "config", "core.autocrlf", "false");
  writeFileSync(path.join(root, "a.txt"), "one\n");
  sh(root, "add", ".");
  sh(root, "commit", "-q", "-m", "init");
  return root;
}

describe("worktrees", () => {
  it("matches .worktreeinclude patterns like gitignore (T-228.1)", () => {
    const rules = parseInclude("# local files\n.env\n/config/*.local.json\nsecrets/\n!secrets/keep-out.txt\n**/cache.db\n\n");
    expect(isIncluded(rules, ".env", false)).toBe(true);
    expect(isIncluded(rules, "apps/web/.env", false)).toBe(true); // no slash: any depth
    expect(isIncluded(rules, ".env.example", false)).toBe(false);
    expect(isIncluded(rules, "config/app.local.json", false)).toBe(true);
    expect(isIncluded(rules, "sub/config/app.local.json", false)).toBe(false); // anchored at the root
    expect(isIncluded(rules, "secrets", true)).toBe(true);
    expect(isIncluded(rules, "secrets", false)).toBe(false); // folders only
    expect(isIncluded(rules, "secrets/a.txt", false)).toBe(true); // inside an included folder
    expect(isIncluded(rules, "secrets/keep-out.txt", false)).toBe(false); // negated
    expect(isIncluded(rules, "a/b/cache.db", false)).toBe(true);
    expect(isIncluded(rules, "cache.db", false)).toBe(true);
  });

  it("copies the gitignored files .worktreeinclude names into a new worktree, nothing else (T-228.1)", async () => {
    const root = repo();
    writeFileSync(path.join(root, ".gitignore"), ".env\n*.log\nconfig/local.json\nsecrets/\nnode_modules/\n");
    writeFileSync(path.join(root, ".env.example"), "tracked\n");
    sh(root, "add", ".");
    sh(root, "commit", "-q", "-m", "ignore");
    writeFileSync(path.join(root, ".worktreeinclude"), ".env\n.env.example\nconfig/local.json\nsecrets/\nuntracked.txt\n");
    writeFileSync(path.join(root, ".env"), "KEY=1\n");
    writeFileSync(path.join(root, ".env.example"), "changed in the main checkout\n");
    writeFileSync(path.join(root, "debug.log"), "ignored, not listed\n");
    writeFileSync(path.join(root, "untracked.txt"), "listed but not ignored\n");
    mkdirSync(path.join(root, "config"));
    writeFileSync(path.join(root, "config", "local.json"), "{}\n");
    mkdirSync(path.join(root, "secrets", "deep"), { recursive: true });
    writeFileSync(path.join(root, "secrets", "deep", "k.pem"), "pem\n");
    mkdirSync(path.join(root, "node_modules", "x"), { recursive: true });
    writeFileSync(path.join(root, "node_modules", "x", "i.js"), "x\n");
    const w = await createWorktree(root, "shop", "forced", tmp("wt-base-"), { name: "inc" });
    expect(readFileSync(path.join(w.path, ".env"), "utf8")).toBe("KEY=1\n");
    expect(readFileSync(path.join(w.path, "config", "local.json"), "utf8")).toBe("{}\n");
    expect(readFileSync(path.join(w.path, "secrets", "deep", "k.pem"), "utf8")).toBe("pem\n");
    expect(readFileSync(path.join(w.path, ".env.example"), "utf8")).toBe("tracked\n"); // tracked: the committed copy
    expect(existsSync(path.join(w.path, "debug.log"))).toBe(false);
    expect(existsSync(path.join(w.path, "untracked.txt"))).toBe(false); // not gitignored
    expect(existsSync(path.join(w.path, "node_modules"))).toBe(false);
    expect(await isDirty(w.path)).toBe(false); // copies are ignored there too
  });

  it("copies nothing without a .worktreeinclude (T-228.1)", async () => {
    const root = repo();
    writeFileSync(path.join(root, ".gitignore"), ".env\n");
    sh(root, "add", ".");
    sh(root, "commit", "-q", "-m", "ignore");
    writeFileSync(path.join(root, ".env"), "KEY=1\n");
    const w = await createWorktree(root, "shop", "forced", tmp("wt-base-"), { name: "none" });
    expect(existsSync(path.join(w.path, ".env"))).toBe(false);
  });

  it("counts the lines of a new file like git diff: none for empty or binary", async () => {
    const d = tmp("wt-lines-");
    writeFileSync(path.join(d, "a.txt"), "one\ntwo\n");
    writeFileSync(path.join(d, "b.txt"), "no newline at end");
    writeFileSync(path.join(d, "e.txt"), "");
    writeFileSync(path.join(d, "bin.dat"), Buffer.from([1, 0, 2, 10]));
    expect(await newFileLines(path.join(d, "a.txt"))).toBe(2);
    expect(await newFileLines(path.join(d, "b.txt"))).toBe(1);
    expect(await newFileLines(path.join(d, "e.txt"))).toBe(0);
    expect(await newFileLines(path.join(d, "bin.dat"))).toBe(0);
    expect(await newFileLines(path.join(d, "missing.txt"))).toBe(0);
  });

  it("are created outside the repo on a silence/ branch and list what changed", async () => {
    const root = repo();
    const base = tmp("wt-base-");
    // git and the worktree spell paths the real way; the temp folder may not (8.3 name on the CI runner).
    expect(await repoRoot(path.join(root))).toBe(realpathSync.native(root));
    const w = await createWorktree(root, "shop", "forced", base, { name: "n1" });
    expect(w).toMatchObject({ path: path.join(realpathSync.native(base), "shop", "n1"), branch: "silence/n1", base: "main", reason: "forced" });
    expect(path.relative(root, w.path).startsWith("..")).toBe(true);
    writeFileSync(path.join(w.path, "a.txt"), "one\ntwo\n");
    writeFileSync(path.join(w.path, "new.txt"), "x\ny\nz");
    const ch = await worktreeChanges(w);
    expect(ch.files).toEqual([
      { path: "a.txt", added: 1, removed: 0 },
      { path: "new.txt", added: 3, removed: 0, isNew: true }, // a new file counts its lines (it was 0)
    ]);
    expect(await isDirty(root)).toBe(false);
    expect(worktreeName(new Date(2026, 10, 22, 9, 5), "ab12")).toBe("20261122-0905-ab12");
  });

  it("merge commits the leftovers and merges into the base branch", async () => {
    const root = repo();
    const w = await createWorktree(root, "shop", "forced", tmp("wt-base-"), { name: "n2" });
    writeFileSync(path.join(w.path, "a.txt"), "one\nfrom chat\n");
    const res = await mergeWorktree(w, "Add a line");
    expect(res.ok).toBe(true);
    expect(readFileSync(path.join(root, "a.txt"), "utf8")).toBe("one\nfrom chat\n");
    // HEAD^2: the merged side (`log -2` order is a tie with "init" when both commits share a second).
    expect([sh(root, "log", "-1", "--format=%s"), sh(root, "log", "-1", "--format=%s", "HEAD^2")]).toEqual(["Merge silence/n2 (5ilence chat)", "5ilence: Add a line"]);
  });

  it("after a merge the card counts only what changed since, and a second merge brings that in", async () => {
    const root = repo();
    const w = await createWorktree(root, "shop", "forced", tmp("wt-base-"), { name: "n5" });
    writeFileSync(path.join(w.path, "a.txt"), "ONE\n");
    expect((await mergeWorktree(w, "first")).ok).toBe(true);
    expect(await worktreeChanges(w)).toEqual({ files: [], commits: 0 });
    writeFileSync(path.join(w.path, "a.txt"), "ONE\ntwo\n");
    // Only the new line, not the already-merged rewrite of line 1 (+2 −1 before the fix).
    expect((await worktreeChanges(w)).files).toEqual([{ path: "a.txt", added: 1, removed: 0 }]);
    expect((await mergeWorktree(w, "second")).ok).toBe(true);
    expect(readFileSync(path.join(root, "a.txt"), "utf8")).toBe("ONE\ntwo\n");
    expect((await worktreeChanges(w)).files).toEqual([]);
  }, 120_000); // ~20 git calls; slow on Windows

  it("refuses to merge when the agent switched the worktree to another branch, and says which (T-166)", async () => {
    const root = repo();
    const w = await createWorktree(root, "shop", "forced", tmp("wt-base-"), { name: "n6" });
    const before = w.baseSha;
    sh(w.path, "checkout", "-q", "-b", "feature/x");
    writeFileSync(path.join(w.path, "a.txt"), "one\non another branch\n");
    const res = await mergeWorktree(w, "x");
    expect(res.ok).toBe(false);
    expect(res.message).toContain("feature/x");
    expect(w.baseSha).toBe(before);
    expect(readFileSync(path.join(root, "a.txt"), "utf8")).toBe("one\n");
  });

  it("does not report a merge when there is nothing to merge (T-166)", async () => {
    const root = repo();
    const w = await createWorktree(root, "shop", "forced", tmp("wt-base-"), { name: "n7" });
    const head = sh(root, "rev-parse", "HEAD");
    const res = await mergeWorktree(w, "x");
    expect(res.ok).toBe(false);
    expect(sh(root, "rev-parse", "HEAD")).toBe(head);
  });

  it("a conflict aborts the merge, lists the files and leaves the main checkout as it was", async () => {
    const root = repo();
    const w = await createWorktree(root, "shop", "forced", tmp("wt-base-"), { name: "n3" });
    const before = w.baseSha;
    writeFileSync(path.join(w.path, "a.txt"), "chat version\n");
    writeFileSync(path.join(root, "a.txt"), "main version\n");
    sh(root, "commit", "-q", "-am", "main edit");
    const res = await mergeWorktree(w, "x");
    expect(w.baseSha).toBe(before); // nothing went in: the card still shows the whole change
    expect(res).toMatchObject({ ok: false, conflicts: ["a.txt"] });
    expect(readFileSync(path.join(root, "a.txt"), "utf8")).toBe("main version\n");
    expect(sh(root, "status", "--porcelain")).toBe("");
  });

  /** Main and the chat both changed a.txt; the chat's worktree is in the middle of taking main in. */
  async function midMerge(name: string) {
    const root = repo();
    const w = await createWorktree(root, "shop", "forced", tmp("wt-base-"), { name });
    writeFileSync(path.join(w.path, "a.txt"), "chat version\n");
    sh(w.path, "commit", "-q", "-am", "chat edit");
    writeFileSync(path.join(root, "a.txt"), "main version\n");
    sh(root, "commit", "-q", "-am", "main edit");
    expect(() => execFileSync("git", ["merge", "main"], { cwd: w.path, stdio: "ignore" })).toThrow();
    return { root, w, head: sh(root, "rev-parse", "HEAD") };
  }

  it("leaves a merge the user has under way in the main checkout alone (T-372.6)", async () => {
    const root = repo();
    const w = await createWorktree(root, "shop", "forced", tmp("wt-base-"), { name: "u1" });
    writeFileSync(path.join(w.path, "new.txt"), "chat\n");
    sh(root, "checkout", "-q", "-b", "theirs");
    writeFileSync(path.join(root, "a.txt"), "theirs\n");
    sh(root, "commit", "-q", "-am", "theirs");
    sh(root, "checkout", "-q", "main");
    writeFileSync(path.join(root, "a.txt"), "mine\n");
    sh(root, "commit", "-q", "-am", "mine");
    expect(() => execFileSync("git", ["merge", "theirs"], { cwd: root, stdio: "ignore" })).toThrow();
    writeFileSync(path.join(root, "a.txt"), "half resolved by hand\n");
    const res = await mergeWorktree(w, "x");
    expect(res.ok).toBe(false);
    expect(res.conflicts).toBeUndefined(); // not the chat's conflict
    expect(res.message).toContain("git merge --abort");
    expect(readFileSync(path.join(root, "a.txt"), "utf8")).toBe("half resolved by hand\n");
    expect(sh(root, "rev-parse", "MERGE_HEAD")).toBe(sh(root, "rev-parse", "theirs"));
  }, 60_000);

  it("never takes in a worktree with unresolved conflicts (T-372.6)", async () => {
    const { root, w, head } = await midMerge("u2");
    expect(await unmergedFiles(w.path)).toEqual(["a.txt"]);
    expect(await mergeWorktree(w, "x")).toMatchObject({ ok: false, conflicts: ["a.txt"] });
    expect(sh(root, "rev-parse", "HEAD")).toBe(head);
    expect(await unmergedFiles(w.path)).toEqual(["a.txt"]); // still to be resolved
  }, 60_000);

  it("stops at conflict markers that were staged or committed, unless the user says they belong there (T-372.6)", async () => {
    const { root, w, head } = await midMerge("u3");
    sh(w.path, "add", "a.txt");
    expect(await mergeWorktree(w, "x")).toMatchObject({ ok: false, markers: ["a.txt"] });
    sh(w.path, "commit", "-q", "-m", "not resolved");
    expect(await mergeWorktree(w, "x")).toMatchObject({ ok: false, markers: ["a.txt"] });
    expect(sh(root, "rev-parse", "HEAD")).toBe(head);
    expect(await mergeWorktree(w, "x", undefined, { allowMarkers: ["a.txt"] })).toMatchObject({ ok: true });
  }, 60_000);

  it("does not take a heading underline for a conflict marker (T-372.6)", async () => {
    const root = repo();
    const w = await createWorktree(root, "shop", "forced", tmp("wt-base-"), { name: "u4" });
    writeFileSync(path.join(w.path, "doc.md"), "Heading\n=======\n\n<<<<<<< is how a conflict starts\n");
    expect(await mergeWorktree(w, "x")).toMatchObject({ ok: true });
  }, 60_000);

  it("refuses when git cannot take in everything the worktree has, instead of merging a part of it (T-372.6)", async () => {
    const root = repo();
    const w = await createWorktree(root, "shop", "forced", tmp("wt-base-"), { name: "u6" });
    writeFileSync(path.join(w.path, "b.txt"), "committed\n");
    sh(w.path, "add", ".");
    sh(w.path, "commit", "-q", "-m", "b");
    writeFileSync(path.join(w.path, "a.txt"), "not committed\n");
    const lock = path.join(sh(w.path, "rev-parse", "--absolute-git-dir"), "index.lock");
    writeFileSync(lock, "");
    const head = sh(root, "rev-parse", "HEAD");
    expect(await mergeWorktree(w, "x")).toMatchObject({ ok: false, message: expect.stringContaining("index.lock") });
    expect(sh(root, "rev-parse", "HEAD")).toBe(head);
  }, 60_000);

  it("finds markers in files git is told not to diff, and lets in only those the user saw (T-372.6)", async () => {
    const root = repo();
    writeFileSync(path.join(root, ".gitattributes"), "*.lock -diff\n");
    sh(root, "add", ".");
    sh(root, "commit", "-q", "-m", "attributes");
    const w = await createWorktree(root, "shop", "forced", tmp("wt-base-"), { name: "u7" });
    const marked = "<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> main\n";
    writeFileSync(path.join(w.path, "x.lock"), marked);
    writeFileSync(path.join(w.path, " b.txt"), marked);
    const res = await mergeWorktree(w, "x");
    expect(res).toMatchObject({ ok: false });
    expect([...res.markers!].sort()).toEqual([" b.txt", "x.lock"]);
    expect(await mergeWorktree(w, "x", undefined, { allowMarkers: ["x.lock"] })).toMatchObject({ ok: false, markers: [" b.txt"] });
    expect(await mergeWorktree(w, "x", undefined, { allowMarkers: res.markers })).toMatchObject({ ok: true });
  }, 60_000);

  it("does not touch the main checkout once the core is quitting (T-372.6)", async () => {
    const root = repo();
    const w = await createWorktree(root, "shop", "forced", tmp("wt-base-"), { name: "u8" });
    writeFileSync(path.join(w.path, "a.txt"), "chat\n");
    const head = sh(root, "rev-parse", "HEAD");
    expect(await mergeWorktree(w, "x", undefined, { stop: () => true })).toMatchObject({ ok: false });
    expect(sh(root, "rev-parse", "HEAD")).toBe(head);
  }, 60_000);

  it("concludes a resolved merge, also one that leaves the branch as it was (T-372.6)", async () => {
    const { root, w } = await midMerge("u5");
    writeFileSync(path.join(w.path, "a.txt"), "chat version\n");
    sh(w.path, "add", "a.txt");
    expect(await mergeWorktree(w, "x")).toMatchObject({ ok: true });
    expect(readFileSync(path.join(root, "a.txt"), "utf8")).toBe("chat version\n");
    expect(() => execFileSync("git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: w.path, stdio: "ignore" })).toThrow();
  }, 60_000);

  it("discard removes the folder and the branch", async () => {
    const root = repo();
    const w = await createWorktree(root, "shop", "forced", tmp("wt-base-"), { name: "n4" });
    await discardWorktree(w);
    expect(existsSync(w.path)).toBe(false);
    expect(sh(root, "branch", "--list", "silence/n4")).toBe("");
  });
});

describe("parallel sessions", () => {
  /** Fake backend: a turn ends only when the test says so (`finish(i)`). */
  function setup(maxConcurrent = 2, oneShot?: () => Promise<{ text: string; model: string; usage: { inputTokens: number; outputTokens: number; usd: number } }>) {
    const started: StartOptions[] = [];
    const hooks: BackendHooks[] = [];
    const sent: Array<{ i: number; m: UserMessage }> = [];
    const fake: Backend = {
      info: fakeInfo("claude"),
      start: async (o, h) => {
        const i = started.length;
        started.push(o);
        hooks.push(h);
        return { send: async (m) => void sent.push({ i, m }), interrupt: async () => {}, close: async () => {} };
      },
    };
    const core = createCoreWithSessions({ host: "test", dataDir: tmp("wt-data-"), home: tmp("wt-home-"), sessions: { backends: { claude: fake }, listExternal: async () => [], snapshot: async () => null, worktreeBase: tmp("wt-base-"), maxConcurrent, ...(oneShot ? { oneShot } : {}) } });
    const [a, b] = memoryPair();
    core.server.attach(a);
    const client = new RpcClient(b);
    const events: Array<{ sid: string; ev: Record<string, unknown> }> = [];
    client.onNotification((m, p) => m === "session.event" && events.push({ sid: (p as { session_id: string }).session_id, ev: (p as { event: Record<string, unknown> }).event }));
    const finish = (i: number) => hooks[i]!.emit({ type: "turn.end", stop: "interrupted", durationMs: 1 });
    const tick = () => new Promise((r) => setTimeout(r, 20));
    return { client, started, sent, events, finish, tick };
  }
  type Created = { session_id: string; worktree: { path: string; branch: string; reason: string } | null };

  it("Auto never splits a chat when it is made, even next to a running or dirty chat (T-228); on forces it, off never", async () => {
    const root = repo();
    const t = setup();
    const a = await t.client.call<Created>("session.create", { workspace: root });
    expect(a.worktree).toBeNull();
    expect(t.started[0]!.cwd).toBe(path.resolve(root));
    await t.client.call("session.prompt", { session_id: a.session_id, text: "go" });
    writeFileSync(path.join(root, "a.txt"), "edited\n");
    const b = await t.client.call<Created>("session.create", { workspace: root });
    expect(b.worktree).toBeNull(); // it splits later, when it first changes something
    expect((await t.client.call<Created>("session.create", { workspace: root, worktree: "off" })).worktree).toBeNull();
    const forced = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    expect(forced.worktree).toMatchObject({ reason: "forced", branch: expect.stringMatching(/^silence\//) });
    await expect(t.client.call("worktree.status", { session_id: forced.session_id })).resolves.toMatchObject({ worktree: { reason: "forced" }, files: [], commits: 0 });
  });

  it("queues turns beyond the limit and starts them when a slot frees; aborting a queued turn ends it", async () => {
    const t = setup(1);
    const ws = tmp("wt-plain-");
    const a = await t.client.call<Created>("session.create", { workspace: ws });
    const b = await t.client.call<Created>("session.create", { workspace: ws });
    const c = await t.client.call<Created>("session.create", { workspace: ws });
    await expect(t.client.call("session.prompt", { session_id: a.session_id, text: "A" })).resolves.toMatchObject({ ok: true });
    await expect(t.client.call("session.prompt", { session_id: b.session_id, text: "B" })).resolves.toMatchObject({ queued: true });
    await expect(t.client.call("session.prompt", { session_id: c.session_id, text: "C" })).resolves.toMatchObject({ queued: true });
    expect(t.events.find((e) => e.sid === b.session_id)?.ev).toMatchObject({ type: "trace", event: "queued", detail: { position: 1, limit: 1 } });
    expect(t.sent.map((x) => x.m.text)).toEqual(["A"]);
    // Studio's tray Quit counts running and queued chats (T-007).
    await expect(t.client.call("session.running")).resolves.toEqual({ count: 3, jobs: 0, commands: 0 });
    await t.client.call("session.abort", { session_id: c.session_id });
    expect(t.events.filter((e) => e.sid === c.session_id).map((e) => e.ev.type)).toEqual(["trace", "done"]);
    await expect(t.client.call("session.running")).resolves.toEqual({ count: 2, jobs: 0, commands: 0 });
    t.finish(0);
    // B starts through the queue after a few file reads and writes: wait for it, not a fixed time (T-197).
    await vi.waitFor(() => expect(t.sent.map((x) => x.m.text)).toEqual(["A", "B"]), { timeout: 10_000 });
    await expect(t.client.call("session.running")).resolves.toEqual({ count: 1, jobs: 0, commands: 0 });
    await expect(t.client.call("core.set_limit", { max: 9 })).resolves.toEqual({ max: 4 });
  });

  it("merge and discard act on the chat's worktree", async () => {
    const root = repo();
    const t = setup();
    const b = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    writeFileSync(path.join(b.worktree!.path, "a.txt"), "one\nmerged\n");
    await expect(t.client.call("worktree.merge", { session_id: b.session_id, title: "x" })).resolves.toMatchObject({ ok: true });
    expect(readFileSync(path.join(root, "a.txt"), "utf8")).toContain("merged");
    await t.client.call("worktree.discard", { session_id: b.session_id });
    expect(existsSync(b.worktree!.path)).toBe(false);
    await expect(t.client.call("session.prompt", { session_id: b.session_id, text: "x" })).rejects.toThrow(/unknown session/);
  });

  it("a chat forked from a worktree chat gets the same worktree and card; a merge from either shows in both (T-166)", async () => {
    const root = repo();
    const t = setup();
    const b = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    writeFileSync(path.join(b.worktree!.path, "a.txt"), "one\nfrom chat\n");
    const { session_id: f } = await t.client.call<{ session_id: string }>("session.fork", { session_id: b.session_id });
    await expect(t.client.call("worktree.status", { session_id: f })).resolves.toMatchObject({ worktree: { path: b.worktree!.path, branch: b.worktree!.branch, base: "main", reason: "forced" }, files: [{ path: "a.txt" }] });
    await expect(t.client.call("worktree.merge", { session_id: b.session_id, title: "x" })).resolves.toMatchObject({ ok: true });
    await expect(t.client.call("worktree.status", { session_id: f })).resolves.toMatchObject({ files: [], commits: 0 });
  }, 120_000);

  it("does not merge while a chat works in the worktree, and a message sent during a merge waits for its end (T-372.6)", async () => {
    const root = repo();
    let written = () => {};
    let asked = 0;
    const t = setup(2, () => (asked++, new Promise((r) => (written = () => r({ text: "feat: x", model: "m", usage: { inputTokens: 0, outputTokens: 0, usd: 0 } })))));
    const b = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    writeFileSync(path.join(b.worktree!.path, "a.txt"), "one\nfrom chat\n");
    const { session_id: f } = await t.client.call<{ session_id: string }>("session.fork", { session_id: b.session_id });
    const merge = () => t.client.call("worktree.merge", { session_id: b.session_id, title: "x" });
    // The fork works in the same folder.
    await t.client.call("session.prompt", { session_id: f, text: "go" });
    await expect(merge()).rejects.toThrow(/another chat is working in this worktree/);
    t.finish(1);
    await vi.waitFor(async () => expect(await t.client.call("session.running")).toMatchObject({ count: 0 }), { timeout: 10_000 });
    const sent = t.sent.length;
    const merging = merge();
    await vi.waitFor(() => expect(asked).toBe(1), { timeout: 20_000 });
    await expect(merge()).rejects.toThrow(/another merge/); // pressed twice
    const said = t.client.call("session.prompt", { session_id: f, text: "more" });
    await t.tick();
    expect(t.sent).toHaveLength(sent);
    written();
    await expect(merging).resolves.toMatchObject({ ok: true });
    await said;
    expect(t.sent.at(-1)?.m.text).toBe("more");
  }, 120_000);

  it("a merge and a discard of one worktree never overlap: one goes through, the other is refused (T-372.6)", async () => {
    const root = repo();
    const t = setup();
    const b = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    writeFileSync(path.join(b.worktree!.path, "a.txt"), "chat\n");
    const [discard, merge] = await Promise.allSettled([t.client.call("worktree.discard", { session_id: b.session_id }), t.client.call("worktree.merge", { session_id: b.session_id, title: "x" })]);
    const lost = [discard, merge].filter((r) => r.status === "rejected");
    expect(lost).toHaveLength(1);
    expect(String((lost[0] as PromiseRejectedResult).reason)).toMatch(/under way/);
    // Whichever came first did all of its work, and only that.
    expect(existsSync(b.worktree!.path)).toBe(merge.status === "fulfilled");
    expect(readFileSync(path.join(root, "a.txt"), "utf8")).toBe(merge.status === "fulfilled" ? "chat\n" : "one\n");
  }, 60_000);

  it("status tells what is in conflict in the worktree, and who shares it when asked (T-372.6, T-198)", async () => {
    const root = repo();
    const t = setup();
    const b = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    writeFileSync(path.join(b.worktree!.path, "a.txt"), "chat\n");
    sh(b.worktree!.path, "commit", "-q", "-am", "chat");
    writeFileSync(path.join(root, "a.txt"), "main\n");
    sh(root, "commit", "-q", "-am", "main");
    expect(() => execFileSync("git", ["merge", "main"], { cwd: b.worktree!.path, stdio: "ignore" })).toThrow();
    const status = (o = {}) => t.client.call<{ unmerged: string[]; shared?: string[] }>("worktree.status", { session_id: b.session_id, ...o });
    expect(await status()).toMatchObject({ unmerged: ["a.txt"] });
    expect(await status()).not.toHaveProperty("shared");
    expect(await status({ shared: true })).toMatchObject({ shared: [] });
    await t.client.call("session.fork", { session_id: b.session_id });
    expect((await status({ shared: true })).shared).toHaveLength(1);
  }, 120_000);

  it("discard never deletes a worktree another chat works in (T-196)", async () => {
    const root = repo();
    const t = setup();
    const b = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    const work = path.join(b.worktree!.path, "new.txt");
    writeFileSync(work, "work in progress\n");
    await t.client.call("session.prompt", { session_id: b.session_id, text: "fix the login\nplease" });
    t.finish(0);
    await t.tick();
    const { session_id: f } = await t.client.call<{ session_id: string }>("session.fork", { session_id: b.session_id });
    // Neither chat has a name yet: the message quotes how the other one started.
    const refused = /Another chat \(“fix the login”\) also works in this worktree\. Nothing was deleted\./;
    await expect(t.client.call("worktree.discard", { session_id: b.session_id })).rejects.toThrow(refused);
    // Nothing happened to either chat: both still see the work.
    for (const id of [b.session_id, f]) await expect(t.client.call("worktree.status", { session_id: id })).resolves.toMatchObject({ files: [{ path: "new.txt" }] });
    await expect(t.client.call("worktree.discard", { session_id: f })).rejects.toThrow(refused);
    // A closed chat still counts, as when a chat is deleted.
    await t.client.call("session.close", { session_id: f });
    await expect(t.client.call("worktree.discard", { session_id: b.session_id })).rejects.toThrow(refused);
    expect(existsSync(work)).toBe(true);
    await t.client.call("session.delete", { session_ids: [f] });
    await t.client.call("worktree.discard", { session_id: b.session_id });
    expect(existsSync(b.worktree!.path)).toBe(false);
  }, 120_000);

  // A data-loss guard must not depend on how a folder is spelled: a junction here, an 8.3 name on CI.
  it("discard sees a chat that reached the worktree by another path (T-196)", async () => {
    const root = repo();
    const t = setup();
    const b = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    const link = path.join(tmp("wt-link-"), "shop");
    symlinkSync(b.worktree!.path, link, "junction");
    const other = await t.client.call<Created>("session.create", { workspace: link, worktree: "off" });
    await t.client.call("session.close", { session_id: other.session_id });
    await expect(t.client.call("worktree.discard", { session_id: b.session_id })).rejects.toThrow(/also works in this worktree/);
    expect(existsSync(b.worktree!.path)).toBe(true);
  }, 120_000);

  type Deleted = { deleted: string[]; kept_worktrees?: Array<{ session_id: string; path: string; branch: string; reason: string }> };
  const gone = (root: string, w: { path: string; branch: string }) => !existsSync(w.path) && sh(root, "branch", "--list", w.branch) === "";

  it("deleting a chat removes its worktree and branch when nothing is left in them (T-146)", async () => {
    const root = repo();
    const t = setup();
    const b = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    const r = await t.client.call<Deleted>("session.delete", { session_ids: [b.session_id] });
    expect(r.deleted).toEqual([b.session_id]);
    expect(r.kept_worktrees ?? []).toEqual([]);
    expect(gone(root, b.worktree!)).toBe(true);
    // Merged through the merge card: its work is in the base branch, so the worktree goes too.
    const c = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    writeFileSync(path.join(c.worktree!.path, "a.txt"), "one\nmerged\n");
    await t.client.call("worktree.merge", { session_id: c.session_id, title: "x" });
    await t.client.call<Deleted>("session.delete", { session_ids: [c.session_id] });
    expect(gone(root, c.worktree!)).toBe(true);
  });

  it("deleting a chat keeps a worktree with uncommitted or unmerged work, or one another chat uses (T-146)", async () => {
    const root = repo();
    const t = setup();
    const dirty = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    writeFileSync(path.join(dirty.worktree!.path, "new.txt"), "work in progress\n");
    const unmerged = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    writeFileSync(path.join(unmerged.worktree!.path, "a.txt"), "committed\n");
    sh(unmerged.worktree!.path, "commit", "-q", "-am", "work");
    const shared = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    const other = await t.client.call<Created>("session.create", { workspace: shared.worktree!.path, worktree: "off" });
    const r = await t.client.call<Deleted>("session.delete", { session_ids: [dirty.session_id, unmerged.session_id, shared.session_id] });
    expect(r.deleted).toHaveLength(3);
    expect(r.kept_worktrees).toEqual([
      { session_id: dirty.session_id, path: dirty.worktree!.path, branch: dirty.worktree!.branch, reason: "dirty" },
      { session_id: unmerged.session_id, path: unmerged.worktree!.path, branch: unmerged.worktree!.branch, reason: "unmerged" },
      { session_id: shared.session_id, path: shared.worktree!.path, branch: shared.worktree!.branch, reason: "shared" },
    ]);
    for (const c of [dirty, unmerged, shared]) expect(gone(root, c.worktree!)).toBe(false);
    expect(readFileSync(path.join(dirty.worktree!.path, "new.txt"), "utf8")).toContain("work in progress");
    // The last chat in it goes: nothing is left there, so the worktree goes too.
    await t.client.call<Deleted>("session.delete", { session_ids: [other.session_id] });
    expect(gone(root, shared.worktree!)).toBe(true);
  });

  it("deleting a chat removes its rewind snapshots and leaves other chats' alone (T-149)", async () => {
    const root = repo();
    const t = setup();
    const here = await t.client.call<Created>("session.create", { workspace: root, worktree: "off" });
    const own = await t.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    const keep = await t.client.call<Created>("session.create", { workspace: root, worktree: "off" });
    const refs = (sid: string) => sh(root, "for-each-ref", "--format=%(refname)", `refs/silence/snap/${sid}/`);
    for (const [cwd, sid] of [[root, here.session_id], [own.worktree!.path, own.session_id], [root, keep.session_id]] as const) {
      for (const n of [1, "1-end", "rewind-1"] as const) expect(await takeSnapshot(cwd, sid, n)).not.toBeNull();
      expect(refs(sid).split("\n")).toHaveLength(3);
    }
    const r = await t.client.call<Deleted>("session.delete", { session_ids: [here.session_id, own.session_id] });
    expect(r.deleted).toHaveLength(2);
    expect(refs(here.session_id)).toBe("");
    expect(refs(own.session_id)).toBe("");
    expect(gone(root, own.worktree!)).toBe(true);
    expect(refs(keep.session_id).split("\n")).toHaveLength(3);
  }, 120_000); // 9 snapshots of real git: 8 s idle, over 30 s on a loaded machine (T-197)

  it("deleting a chat never touches a checkout 5ilence did not make (T-146)", async () => {
    const root = repo();
    const t = setup();
    const own = path.join(tmp("wt-own-"), "mine");
    sh(root, "worktree", "add", "-q", "-b", "silence/mine", own, "HEAD");
    const a = await t.client.call<Created>("session.create", { workspace: own, worktree: "off" });
    const b = await t.client.call<Created>("session.create", { workspace: root, worktree: "off" });
    const r = await t.client.call<Deleted>("session.delete", { session_ids: [a.session_id, b.session_id] });
    expect(r.deleted).toHaveLength(2);
    expect(r.kept_worktrees ?? []).toEqual([]);
    expect(existsSync(own)).toBe(true);
    expect(existsSync(root)).toBe(true);
    expect(sh(root, "branch", "--list", "silence/mine")).not.toBe("");
  });
});
