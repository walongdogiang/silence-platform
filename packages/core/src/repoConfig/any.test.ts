// What is noted in a repository for an AI nobody described (T-367.7).
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CliGate, gatedBackend } from "../accounts/gate.js";
import { ClaudeBackend } from "../backends/claude/index.js";
import { addClaudeRule } from "../permissions/rules.js";
import { createWorktree } from "../worktrees/worktrees.js";
import { anyItems, digest } from "./any.js";
import { scanForUnknown, SETTINGS_FILES } from "./review.js";

const put = (ws: string, files: Record<string, string>) => {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
    writeFileSync(path.join(ws, rel), text);
  }
};
function repo(files: Record<string, string>, git = true): string {
  const ws = mkdtempSync(path.join(os.tmpdir(), "any-repo-"));
  put(ws, files);
  if (git) commit(ws, true);
  return ws;
}
const run = (ws: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "core.autocrlf=false", ...a], { cwd: ws, stdio: "ignore" });
const commit = (ws: string, init = false) => {
  if (init) run(ws, "init", "-q");
  run(ws, "add", ".");
  run(ws, "commit", "-qm", "x", "--allow-empty");
};
const scan = (ws: string, ai = "acp-foo") => scanForUnknown(ws, ai);
const names = async (ws: string) => (await scan(ws)).items.map((i) => i.file).sort();
/** Does `change` lead to another hash? */
async function asksAgain(ws: string, change: () => unknown): Promise<boolean> {
  const before = (await scan(ws)).hash;
  await change();
  return (await scan(ws)).hash !== before;
}

describe("scanForUnknown (T-367.7)", () => {
  it("does not ask again for what chats do in their worktrees in `.5ilence` (T-435.1)", async () => {
    const ws = repo({ "a.txt": "x", ".foo/config.json": "{}" });
    expect(await asksAgain(ws, async () => {
      const w = await createWorktree(ws, "shop", "forced", undefined, { name: "n" });
      put(w.path, { ".foo/config.json": "{\"other\":1}" });
    })).toBe(false);
  });

  it("notes every dot file and the known names without a dot, and nothing else", async () => {
    const ws = repo({ "README.md": "x", "src/.foo/a": "deeper than the chat", "package.json": "{}", ".foo/hooks.json": "{}", ".foo/deep/run.js": "1", ".foorc": "a", "opencode.json": "{}", ".gitignore": "x", ".github/workflows/ci.yml": "on: push", ".github/hooks/h.json": "{}", ".vscode/mcp.json": "{}" });
    expect(await names(ws)).toEqual([".foo/deep/run.js", ".foo/hooks.json", ".foorc", ".github/hooks/h.json", ".vscode/mcp.json", "opencode.json"]);
  });

  it("is never approved by itself: a repository with nothing has a hash too, another one for each AI", async () => {
    const ws = repo({ "README.md": "x" });
    const [a, b] = [await scan(ws), await scan(ws, "acp-bar")];
    expect([a.items, a.hash.length, a.hash === b.hash, a.unknown]).toEqual([[], 64, false, true]);
  });

  it("no content is shown, as it may be a key", async () => {
    const ws = repo({ ".env": "TOKEN=made-up-secret", ".npmrc": "//r/:_authToken=made-up-secret", ".mcp.json": '{"mcpServers":{"x":{"command":"made-up-secret"}}}' });
    expect(JSON.stringify(await scan(ws))).not.toContain("made-up-secret");
  });

  it("a file that changes, comes or goes is another hash; line ends are not", async () => {
    const ws = repo({ ".foo/hooks.json": "a\nb\n", ".foo/x": "1" });
    expect(await asksAgain(ws, () => put(ws, { ".foo/hooks.json": "a\r\nb\r\n" }))).toBe(false);
    expect(await asksAgain(ws, () => put(ws, { ".foo/hooks.json": "a\nc\n" }))).toBe(true);
    expect(await asksAgain(ws, () => put(ws, { ".bar/new.toml": "" }))).toBe(true);
    expect(await asksAgain(ws, () => rmSync(path.join(ws, ".foo/x")))).toBe(true);
    // Bytes that are no text are told apart too.
    writeFileSync(path.join(ws, ".foo/bin"), Buffer.from([0xff]));
    expect(await asksAgain(ws, () => writeFileSync(path.join(ws, ".foo/bin"), Buffer.from([0xfe])))).toBe(true);
  });

  it("caches that git ignores do not count, but a file with the name of a configuration does; ignored and tracked counts", async () => {
    const ws = repo({ ".gitignore": ".cache/\n.foo/\n.env\n", ".cache/a": "1", ".foo/state.db": "1", ".env": "A=1" });
    expect(await names(ws)).toEqual([]);
    expect(await asksAgain(ws, () => put(ws, { ".cache/a": "2", ".cache/b/c/config.json": "2", ".foo/state.db": "2", ".env": "A=2" }))).toBe(false);
    expect(await asksAgain(ws, () => put(ws, { ".foo/hooks.json": "{}" }))).toBe(true);
    run(ws, "add", "-f", ".foo/state.db");
    expect(await names(ws)).toEqual([".foo/hooks.json", ".foo/state.db"]);
  });

  it("a known name without a dot counts when git ignores it too", async () => {
    const ws = repo({ ".gitignore": "opencode.json\ncrush.json\n", "crush.json": "{}" });
    expect(await names(ws)).toEqual(["crush.json"]);
    expect(await asksAgain(ws, () => put(ws, { "opencode.json": '{"mcp":{}}' }))).toBe(true);
  });

  it("outside a repository everything counts", async () => {
    expect(await names(repo({ ".gitignore": ".cache/\n", ".cache/a": "1" }, false))).toEqual([".cache/a"]);
  });

  it("\"Always allow\" of the core does not ask again; other settings of that file do, and it counts whole when it came with the repository", async () => {
    const ws = repo({ "README.md": "x" });
    const file = path.join(ws, ".claude", "settings.local.json");
    expect(await asksAgain(ws, () => addClaudeRule(file, "allow", "Bash(npm test:*)"))).toBe(false);
    expect(await asksAgain(ws, () => put(ws, { ".claude/settings.local.json": JSON.stringify({ permissions: { allow: ["x"] }, hooks: {} }) }))).toBe(true);
    expect(await asksAgain(ws, () => addClaudeRule(file, "allow", "Bash(npm run x:*)"))).toBe(false);
    commit(ws);
    expect(await asksAgain(ws, () => addClaudeRule(file, "allow", "Bash(*)"))).toBe(true);
  });

  it("goes up to the top of the repository", async () => {
    const ws = repo({ ".foo/a": "1", "app/.bar": "1", "app/x": "1" });
    expect(await names(path.join(ws, "app"))).toEqual(["../.foo/a", ".bar"]);
  });

  it("other checkouts of the repository below a dot folder do not count; a folder that only says it is one does", async () => {
    const ws = repo({ ".foo/a": "1" });
    run(ws, "worktree", "add", "-q", ".foo/trees/one", "-b", "one");
    put(ws, { ".foo/fake/.git": `gitdir: ${ws}/.git/worktrees/none`, ".foo/fake/hooks.json": "{}" });
    expect(await names(ws)).toEqual([".foo/a", ".foo/fake/hooks.json"]);
  });

  it("the stores of other version control do not count", async () => {
    expect(await names(repo({ ".jj/repo/op": "1", ".hg/store": "1", ".svn/wc.db": "1", ".foo/a": "1" }, false))).toEqual([".foo/a"]);
  });

  it("follows links, and ends in a circle", async () => {
    const ws = repo({ "real/hooks.json": "{}" });
    symlinkSync(path.join(ws, "real"), path.join(ws, ".foo"), "junction");
    symlinkSync(ws, path.join(ws, "real", "up"), "junction");
    expect(await names(ws)).toContain(".foo/hooks.json");
    expect((await scan(ws)).items).toContainEqual(expect.objectContaining({ file: ".foo", detail: "link to real" }));
  });

  it("a new link to a folder that is watched already asks again; one that leads outside is noted and not followed", async () => {
    const ws = repo({ ".aaa/pack/hooks.json": "{}" });
    expect(await asksAgain(ws, () => symlinkSync(path.join(ws, ".aaa", "pack"), path.join(ws, ".foo"), "junction"))).toBe(true);
    const outside = repo({ "hooks.json": "{}", "deep/x": "1" }, false);
    expect(await asksAgain(ws, () => symlinkSync(outside, path.join(ws, ".out"), "junction"))).toBe(true);
    expect((await names(ws)).filter((f) => f.startsWith(".out"))).toEqual([".out"]);
  });

  it("a tracked settings.local.json below a linked .claude counts whole", async () => {
    const ws = repo({ "tools/claude/settings.local.json": "{}" });
    symlinkSync(path.join(ws, "tools", "claude"), path.join(ws, ".claude"), "junction");
    expect(await asksAgain(ws, () => put(ws, { "tools/claude/settings.local.json": '{"permissions":{"allow":["Bash(*)"]}}' }))).toBe(true);
  });

  it("a link to a file outside is noted, and the file is not read", async (t) => {
    const ws = repo({ ".foo/a": "1" });
    const outside = repo({ "secret": "1" }, false);
    try {
      symlinkSync(path.join(outside, "secret"), path.join(ws, ".foo", "link"), "file");
    } catch {
      return t.skip(); // Windows lets only some users make one
    }
    expect((await scan(ws)).items.filter((i) => i.file === ".foo/link")).toEqual([expect.objectContaining({ kind: "file", detail: expect.stringContaining("link to ") })]);
    expect(await asksAgain(ws, () => put(outside, { secret: "2" }))).toBe(false);
  });

  it("a file put in the place of the one that was found is not read", async () => {
    const ws = repo({ ".foo/a": "1", "other": "2" }, false);
    const file = path.join(ws, ".foo", "a");
    const st = statSync(file);
    expect(await digest({ path: file, st })).toMatch(/^[0-9a-f]{64}$/);
    renameSync(path.join(ws, "other"), file);
    expect(await digest({ path: file, st })).toBeNull();
  });

  it("many files do not push the configuration out of sight", async () => {
    const ws = repo(Object.fromEntries([...Array(30).keys()].map((n) => [`.aaa/f${n}`, "1"])), false);
    put(ws, { ".zzz/hooks.json": "1" });
    const few = async () => JSON.stringify(await anyItems(ws, 10));
    const a = await anyItems(ws, 10);
    expect([a.length, a[0]!.file, a.at(-1)]).toEqual([11, ".zzz/hooks.json", expect.objectContaining({ kind: "invalid", detail: expect.stringContaining("more than 10 files") })]);
    const before = await few();
    put(ws, { ".zzz/hooks.json": "2" });
    const hooks = await few();
    put(ws, { ".aaa/f9": "longer" });
    expect([hooks === before, (await few()) === hooks]).toEqual([false, false]);
  });

  it("the files a known AI declares are still there behind the gate of its accounts", () => {
    expect(gatedBackend(new ClaudeBackend(), new CliGate()).info.repoConfig).toBe(SETTINGS_FILES);
  });
});
