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
    const w = await createWorktree(root, "shop", "forced", tmp("cm-base-"), { name: "c1" });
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
    const w = await createWorktree(root, "shop", "forced", tmp("cm-base-"), { name: `f${Math.random().toString(36).slice(2, 6)}` });
    writeFileSync(path.join(w.path, "a.txt"), "one\ntwo\n");
    expect((await mergeWorktree(w, "Add a line", { oneShot: run as CommitOneShot })).ok).toBe(true);
    expect(mergedSubject(root)).toBe("5ilence: Add a line");
  }, 120_000);

  it("falls back when the call is slower than the timeout, without waiting for it", async () => {
    const slow: CommitOneShot = () => new Promise(() => {});
    const t0 = Date.now();
    expect(await generateCommitMessage("x", "s", "d", { oneShot: slow, timeoutMs: 50 })).toBeNull();
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("caps the diff sent to the model and says it was cut", async () => {
    expect(capDiff("abc", 10)).toBe("abc");
    const prompt = commitPrompt("t", "a.txt | 1 +", "x".repeat(500), 100);
    expect(prompt).toContain("[diff truncated: 400 more characters not shown]");
    expect(prompt.length).toBeLessThan(400);
    let seen = "";
    await generateCommitMessage("t", "s", "y".repeat(50_000), { oneShot: async (_s, p) => ((seen = p), { text: "fix: x" }) });
    expect(seen.length).toBeLessThan(13_000);
  });

  describe("private keys in the diff", () => {
    // Fake blocks, put together here so that no key-shaped text is in the repo.
    const body = (seed: string) => [...(seed.repeat(20).match(/.{1,64}/g) ?? []).slice(0, 5), `${seed.slice(0, 13)}==`];
    const OLD = body("FakeOldNotAKey0+/");
    const NEW = body("FakeNewNotAKey1+/");
    const block = (label: string, lines: string[]) => [`-----${"BEGIN"} ${label}-----`, ...lines, `-----${"END"} ${label}-----`];
    const hunk = (...lines: string[]) => ["diff --git a/config.yaml b/config.yaml", "--- a/config.yaml", "+++ b/config.yaml", "@@ -1,9 +1,9 @@", ...lines].join("\n");
    const signed = (sign: string, lines: string[], indent = "") => lines.map((l) => sign + indent + l);

    it.each([
      ["added", signed("+", block("PRIVATE KEY", NEW))],
      ["removed", signed("-", block("RSA PRIVATE KEY", OLD))],
      ["added in YAML", signed("+", block("OPENSSH PRIVATE KEY", NEW), "    ")],
      ["replaced between the same BEGIN and END lines", [` ${block("PRIVATE KEY", [])[0]}`, ...signed("-", OLD), ...signed("+", NEW), ` ${block("PRIVATE KEY", [])[1]}`]],
      ["added with CRLF", signed("+", block("PRIVATE KEY", NEW)).map((l) => `${l}\r`)],
    ])("sends no line of a key that was %s", (_n, lines) => {
      const prompt = commitPrompt("t", "config.yaml | 9 +", hunk(" name: shop", ...lines, "+port: 8080"));
      expect(prompt).not.toMatch(/Fake|NotAKey/);
      expect(prompt).toContain(" name: shop");
      expect(prompt).toContain("+port: 8080");
    });

    it("sends no piece of a key that the size cap cuts in two", () => {
      const diff = hunk(...signed("+", block("PRIVATE KEY", NEW)), "+port: 8080");
      for (let max = 1; max <= diff.length; max += 7) expect(commitPrompt("t", "s", diff, max)).not.toMatch(/Fake|NotAKey/);
    });

    it("keeps a public key readable", () => {
      const diff = hunk(...signed("-", block("PUBLIC KEY", OLD)), ...signed("+", block("PUBLIC KEY", NEW)), "+port: 8080");
      expect(commitPrompt("t", "s", diff)).toContain(diff);
    });

    it("masks the key on a real merge, in a file the name filter does not catch", async () => {
      const root = repo();
      writeFileSync(path.join(root, "config.yaml"), `${["old: |", ...block("PRIVATE KEY", OLD).map((l) => `  ${l}`)].join("\n")}\n`);
      sh(root, "add", ".");
      sh(root, "commit", "-q", "-m", "config");
      const w = await createWorktree(root, "shop", "forced", tmp("cm-base-"), { name: "c10" });
      writeFileSync(path.join(w.path, "config.yaml"), `${["new: |", ...block("PRIVATE KEY", NEW).map((l) => `  ${l}`), "port: 8080"].join("\n")}\n`);
      let seen = "";
      expect((await mergeWorktree(w, "Change the key", { oneShot: async (_s, p) => ((seen = p), { text: "chore: change the key" }) })).ok).toBe(true);
      expect(seen).not.toMatch(/Fake|NotAKey/);
      expect(seen).toContain("+port: 8080");
      expect(mergedSubject(root)).toBe("chore: change the key");
    }, 120_000);
  });

  it("never sends secrets: secret-looking lines, files and titles are left out", async () => {
    const prompt = commitPrompt("token=abcdefghijklmnop1234", "s", "+ok\n+API_KEY=abcdefghijklmnopqrstuv\n+fine", 10_000);
    expect(prompt).not.toContain("abcdefghijklmnop");
    expect(prompt).toContain("+ok");
    expect(prompt).toContain("+fine");
    expect(prompt).toContain("Chat title: chat changes");

    // T-313: by the name in quotes, in an address, and what only the logs mask. Fake.
    const pw = "hunter2" + "hunter2";
    const code = ["+  password: getPassword(),", "+  token: string;", "+Use Bearer authentication"];
    const lines = [`+  "password": "${pw}",`, `-  url: postgres://app:${pw}@db.local/shop`, `+  "password": "${"qwe" + "rty"}"`, `+  password: ${pw}`, `+curl -H "Authorization: Bearer ${"xy" + "z"}"`];
    const sent = commitPrompt("t", "s", [...code, ...lines].join("\n"));
    expect(sent).not.toMatch(/hunter2|qwerty|xyz/);
    expect(sent.split("[line removed: looks like a secret]")).toHaveLength(lines.length + 1);
    for (const l of code) expect(sent).toContain(l);
    for (const l of lines) expect(commitPrompt(l, "s", "d")).toContain("Chat title: chat changes");
    expect(commitPrompt("Use Bearer authentication", "s", "d")).toContain("Chat title: Use Bearer authentication");

    // Wherever the cap falls, and no time for what is cut off.
    const diff = lines.join("\n");
    for (let max = 0; max <= diff.length; max++) expect(commitPrompt("t", "s", diff, max)).not.toMatch(/hunter|qwerty|xyz/);
    const t0 = performance.now();
    commitPrompt("t", "s", `+const token = getToken(user, 1);\n`.repeat(480_000));
    expect(performance.now() - t0).toBeLessThan(2000); // 16 MB, 0.1 s here; 7 s when every line is looked at

    const root = repo();
    const w = await createWorktree(root, "shop", "forced", tmp("cm-base-"), { name: "c9" });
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
