import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { capDiff, commitPrompt, generateCommitMessage, parseCommitMessage, type CommitOneShot } from "./commitMessage.js";
import { createWorktree, mergeWorktree } from "./worktrees.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function repo(): string {
  const root = path.join(tmp("cm-parent-"), "shop");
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

const answer = (text: string): CommitOneShot => async () => ({ text });
const mergedSubject = (root: string) => sh(root, "log", "-1", "--format=%B", "HEAD^2");

describe("AI commit message for worktree merge (T-174)", () => {
  it("uses a valid Conventional Commits message from the model", async () => {
    const root = repo();
    const w = await createWorktree(root, "shop", "forced", tmp("cm-base-"), "c1");
    writeFileSync(path.join(w.path, "a.txt"), "one\ntwo\n");
    let seen = "";
    const run: CommitOneShot = async (_s, prompt) => {
      seen = prompt;
      return { text: "```\nfeat(shop): add a second line to a.txt\n\nExtends a.txt.\n```" };
    };
    expect((await mergeWorktree(w, "Add a line", { oneShot: run })).ok).toBe(true);
    expect(mergedSubject(root)).toBe("feat(shop): add a second line to a.txt\n\nExtends a.txt.");
    expect(seen).toContain("Chat title: Add a line");
    expect(seen).toContain("+two");
  }, 120_000);

  it.each([
    ["throws", async () => { throw new Error("boom"); }],
    ["returns empty text", answer("   ")],
    ["returns a free-form sentence", answer("I changed the file")],
    ["returns a secret", answer("fix: use token=abcdefghijklmnop1234")],
  ])("falls back to the old message when the call %s", async (_n, run) => {
    const root = repo();
    const w = await createWorktree(root, "shop", "forced", tmp("cm-base-"), `f${Math.random().toString(36).slice(2, 6)}`);
    writeFileSync(path.join(w.path, "a.txt"), "one\ntwo\n");
    expect((await mergeWorktree(w, "Add a line", { oneShot: run as CommitOneShot })).ok).toBe(true);
    expect(mergedSubject(root)).toBe("5ilence: Add a line");
  }, 120_000);

  it("falls back when the call is slower than the timeout, without waiting for it", async () => {
    const slow: CommitOneShot = () => new Promise(() => {});
    const t0 = Date.now();
    expect(await generateCommitMessage(os.tmpdir(), "x", "s", "d", { oneShot: slow, timeoutMs: 50 })).toBeNull();
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("caps the diff sent to the model and says it was cut", async () => {
    expect(capDiff("abc", 10)).toBe("abc");
    const prompt = commitPrompt("t", "a.txt | 1 +", "x".repeat(500), 100);
    expect(prompt).toContain("[diff truncated: 400 more characters not shown]");
    expect(prompt.length).toBeLessThan(400);
    let seen = "";
    await generateCommitMessage(os.tmpdir(), "t", "s", "y".repeat(50_000), { oneShot: async (_s, p) => ((seen = p), { text: "fix: x" }) });
    expect(seen.length).toBeLessThan(13_000);
  });

  it("never sends secrets: secret-looking lines, files and titles are left out", async () => {
    const prompt = commitPrompt("token=abcdefghijklmnop1234", "s", "+ok\n+API_KEY=abcdefghijklmnopqrstuv\n+fine", 10_000);
    expect(prompt).not.toContain("abcdefghijklmnop");
    expect(prompt).toContain("+ok");
    expect(prompt).toContain("+fine");
    expect(prompt).toContain("Chat title: chat changes");

    const root = repo();
    const w = await createWorktree(root, "shop", "forced", tmp("cm-base-"), "c9");
    writeFileSync(path.join(w.path, "a.txt"), "one\ntwo\n");
    writeFileSync(path.join(w.path, ".env"), "DB_PASSWORD=hunter2hunter2hunter2\n");
    let seen = "";
    await mergeWorktree(w, "x", { oneShot: async (_s, p) => ((seen = p), { text: "chore: x" }) });
    expect(seen).toContain("+two");
    expect(seen).not.toContain("hunter2");
    expect(seen).not.toContain(".env");
  }, 120_000);

  it("parses only Conventional Commits first lines", () => {
    expect(parseCommitMessage("fix: handle empty list.")).toBe("fix: handle empty list");
    expect(parseCommitMessage("feat(core)!: drop old api\n\nbody")).toBe("feat(core)!: drop old api\n\nbody");
    expect(parseCommitMessage("Fixed it")).toBeNull();
    expect(parseCommitMessage(`feat: ${"a".repeat(120)}`)).toBeNull();
  });
});
