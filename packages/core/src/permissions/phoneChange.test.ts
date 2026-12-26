// What the phone shows of a write or an edit, and when it may allow it (T-327.7).
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { neutral } from "../backends/agy/toolMap.js";
import { toToolCall } from "../backends/claude/toolMap.js";
import { type CodexFileChange, fileChangeCalls } from "../backends/codex/toolMap.js";
import type { ToolCall } from "../backends/types.js";
import { phoneApproval, unseen } from "./approval.js";
import { lineDiff, MAX_ROWS, phoneChange } from "./phoneChange.js";

const ws = (files: Record<string, string | Buffer> = {}) => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "phone-change-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
    writeFileSync(path.join(cwd, name), text);
  }
  return cwd;
};
const see = async (call: ToolCall, cwd: string, o: { bypass?: boolean; countdown?: boolean; level?: "danger" | "hard_block" } = {}) =>
  phoneApproval(call, { cwd, level: o.level ?? "caution", countdown: o.countdown ?? false, bypass: o.bypass ?? false, change: await phoneChange(call, call.cwd || cwd, unseen) });
const claude = (cwd: string, toolName: string, input: Record<string, unknown>) => toToolCall({ toolName, input, toolUseId: "1", cwd });
const write = (cwd: string, file: string, content: string) => claude(cwd, "Write", { file_path: path.join(cwd, file), content });
const edit = (cwd: string, file: string, old_string: string, new_string: string, more = {}) => claude(cwd, "Edit", { file_path: path.join(cwd, file), old_string, new_string, ...more });
const agy = (cwd: string, kind: string, rawInput: Record<string, unknown>): ToolCall => ({ callId: "1", ...neutral({ kind, name: "write_to_file", rawInput } as never), raw: { tool: "write_to_file", input: rawInput }, cwd });
const codex = (cwd: string, c: CodexFileChange, more: CodexFileChange[] = [], grantRoot?: string) => fileChangeCalls("f", [c, ...more], cwd, grantRoot)[0]!;
const lines = (n: number, name = "line") => Array.from({ length: n }, (_, i) => `${name} ${i + 1}\n`).join("");
// Put together here so that no key-shaped text is in the repo.
const PW = "hunter2" + "hunter2";

describe("lineDiff", () => {
  it("has every line of both sides once and in order, with as few changes as there are", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 400; round++) {
      const a = Array.from({ length: rnd(12) }, () => "abcd"[rnd(4)]!);
      const b = Array.from({ length: rnd(12) }, () => "abcd"[rnd(4)]!);
      const rows = lineDiff(a, b, 100)!;
      expect(rows.filter((r) => r.sign !== "+").map((r) => r.old)).toEqual(a.map((_, i) => i));
      expect(rows.filter((r) => r.sign !== "-").map((r) => r.now)).toEqual(b.map((_, i) => i));
      for (const r of rows) if (r.sign === " ") expect(a[r.old!]).toBe(b[r.now!]);
      const common = a.reduce<number[]>((row, x) => b.reduce<number[]>((next, y, j) => [...next, x === y ? row[j]! + 1 : Math.max(row[j + 1]!, next[j]!)], [0]), Array(b.length + 1).fill(0)).at(-1)!;
      expect(rows.filter((r) => r.sign === " ")).toHaveLength(common);
    }
    expect(lineDiff(["a", "b"], ["c", "d"], 3)).toBeNull();
  });
});

describe("a write or an edit on the phone", () => {
  it("is shown whole, whichever AI makes it", async () => {
    const cwd = ws({ "src/a.ts": lines(20) });
    const patch = "diff --git a/file b/file\n@@ -7,7 +7,8 @@\n line 7\n line 8\n line 9\n-line 10\n+LINE 10\n+more\n line 11\n line 12\n line 13\n";
    const change = { kind: "modified", added: 2, removed: 1, patch };
    expect(await see(edit(cwd, "src/a.ts", "line 10\n", "LINE 10\nmore\n"), cwd)).toEqual({ input: { path: path.join(cwd, "src/a.ts") }, change });
    expect(await see(codex(cwd, { path: path.join(cwd, "src/a.ts"), kind: { type: "update" }, diff: "@@ -9,3 +9,4 @@\n line 9\n-line 10\n+LINE 10\n+more\n line 11\n" }), cwd)).toMatchObject({ change });
    const added = { kind: "added", added: 2, removed: 0, patch: "diff --git a/file b/file\n@@ -0,0 +1,2 @@\n+x\n+y\n" };
    for (const call of [write(cwd, "new/b.ts", "x\ny\n"), agy(cwd, "edit", { TargetFile: path.join(cwd, "new/b.ts"), CodeContent: "x\ny\n", Overwrite: true }), codex(cwd, { path: "new/b.ts", kind: { type: "add" }, diff: "x\ny\n" })]) {
      const got = await see(call, cwd);
      expect(got).toMatchObject({ change: added });
      expect(got.computer).toBeUndefined();
    }
    const banner = await see(codex(cwd, { path: "c.txt", kind: { type: "add" }, diff: `${"+".repeat(36)}\nx\n` }), cwd);
    expect([banner.computer, banner.change!.added]).toEqual([undefined, 2]);
    const small = ws({ "a.ts": "x\ny\n" });
    const gone = await see(codex(small, { path: "a.ts", kind: { type: "delete" }, diff: "" }), small);
    expect(gone.change).toEqual({ kind: "deleted", added: 0, removed: 2, patch: "diff --git a/file b/file\n@@ -1,2 +0,0 @@\n-x\n-y\n" });
    expect(gone.computer).toBeUndefined();
  });

  it("with Windows line ends too, unless they change where nothing else does", async () => {
    const cwd = ws({ "a.ts": lines(5).replaceAll("\n", "\r\n") });
    const got = await see(edit(cwd, "a.ts", "line 2\nline 3\n", "line 2\nnew\nline 3\n"), cwd);
    expect(got.computer).toBeUndefined();
    expect(got.change).toMatchObject({ added: 1, removed: 0 });
    expect(got.change!.patch).not.toContain("\r");
    expect((await see(write(cwd, "a.ts", lines(5).replace("line 2", "x")), cwd)).computer).toBe("edit");
    expect((await see(write(cwd, "a.ts", lines(5)), cwd)).computer).toBe("edit");
  });

  it("not when it is not known for sure what the file will hold", async () => {
    const cwd = ws({ "a.ts": "a\nb\n", "bad.txt": Buffer.from([0x61, 0xff, 0x0a]) });
    const at = path.join(cwd, "a.ts");
    const cases: Array<[string, ToolCall]> = [
      ["text that is not there", edit(cwd, "a.ts", "zz", "b")],
      ["Claude may take the line break too", edit(cwd, "a.ts", "a", "")],
      ["no change", write(cwd, "a.ts", "a\nb\n")],
      ["a switch that is none", edit(cwd, "a.ts", "a", "b", { replace_all: "true" })],
      ["a notebook", claude(cwd, "NotebookEdit", { notebook_path: at, new_source: "x" })],
      ["not UTF-8", write(cwd, "bad.txt", "a\n")],
      ["a folder", write(cwd, ".", "a\n")],
      ["agy without the text", agy(cwd, "edit", { TargetFile: at, Overwrite: true })],
      ["agy with two texts", agy(cwd, "edit", { TargetFile: at, Content: "x", CodeContent: "y" })],
      ["agy, a move", agy(cwd, "move", { TargetFile: at, Destination: path.join(cwd, "b.ts") })],
      ["more files than the card names", { ...write(cwd, "c.ts", "x\n"), alsoWrites: [path.join(cwd, "d.ts")] }],
      ["Codex, a hunk that does not fit", codex(cwd, { path: "a.ts", kind: { type: "update" }, diff: "@@ -1,2 +1,2 @@\n a\n-c\n+d\n" })],
      ["Codex, no hunk", codex(cwd, { path: "a.ts", kind: { type: "update" }, diff: "x" })],
      ["Codex, a move", codex(cwd, { path: "a.ts", kind: { type: "update", move_path: "b.ts" }, diff: "@@ -1 +1 @@\n-a\n+d\n" })],
      ["Codex, a new file that is there", codex(cwd, { path: "a.ts", kind: { type: "add" }, diff: "x\n" })],
      ["Codex, a new file as a diff", codex(cwd, { path: "n.ts", kind: { type: "add" }, diff: "+x\n+y\n" })],
      ["Codex, more rights", codex(cwd, { path: "n.ts", kind: { type: "add" }, diff: "x\n" }, [], cwd)],
      ["a second stream", write(cwd, "n.ts:x", "x\n")],
    ];
    for (const [why, call] of cases) expect((await see(call, cwd)).computer, why).toBe("edit");
    const patch = codex(cwd, { path: "n.ts", kind: { type: "add" }, diff: "x\n" }, [{ path: "m.ts", kind: { type: "add" }, diff: "y\n" }]);
    expect((await see(patch, cwd)).computer, "a card for each file of a patch").toBeUndefined();
  });

  it("not outside the chat's folder, nor through a link", async () => {
    const [cwd, other] = [ws({ "scripts/x.ts": "x\n" }), ws({ "a.ts": "a\n" })];
    expect((await see(claude(cwd, "Write", { file_path: path.join(other, "b.ts"), content: "x\n" }), cwd)).computer).toBe("folder");
    symlinkSync(other, path.join(cwd, "linked"), "junction");
    symlinkSync(path.join(cwd, "scripts"), path.join(cwd, "inside"), "junction");
    for (const file of ["linked/new.ts", "linked/deep/new.ts", "linked/a.ts", "inside/y.ts"]) {
      const got = await see(write(cwd, file, "x\n"), cwd);
      expect([got.computer, got.change!.patch], file).toEqual(["folder", undefined]);
    }
  });

  it("sends nothing of a file outside the chat's folder, also when another reason keeps the card on the computer (T-361)", async () => {
    const [cwd, other] = [ws({ "a.ts": "a\n" }), ws({ "a.ts": "outside\n" })];
    symlinkSync(other, path.join(cwd, "linked"), "junction");
    const direct = claude(cwd, "Edit", { file_path: path.join(other, "a.ts"), old_string: "outside", new_string: "b" });
    const linked = edit(cwd, "linked/a.ts", "outside", "b");
    const more = (file: string) => codex(cwd, { path: file, kind: { type: "update" }, diff: "@@ -1 +1 @@\n-outside\n+b\n" }, [], other);
    const stream = write(cwd, "linked/n.ts:x", "outside\n");
    const cases: Array<[string, ToolCall, Parameters<typeof see>[2], string]> = [
      ...([["Bypass", { bypass: true }], ["a hard block", { level: "hard_block" }], ["a countdown", { countdown: true }]] as const).flatMap(([why, o]) => [
        [why, direct, o, "blocked"] as [string, ToolCall, Parameters<typeof see>[2], string],
        [`${why}, through a link`, linked, o, "blocked"] as [string, ToolCall, Parameters<typeof see>[2], string],
      ]),
      ["Codex wants more rights", more(path.join(other, "a.ts")), {}, "edit"],
      ["Codex wants more rights, through a link", more("linked/a.ts"), {}, "edit"],
      ["no other reason", direct, {}, "folder"],
      ["a second stream, through a link", stream, {}, "folder"],
    ];
    for (const [why, call, o, computer] of cases) {
      const got = await see(call, cwd, o);
      expect.soft([got.computer, got.change?.patch], why).toEqual([computer, undefined]);
      expect.soft(JSON.stringify(got.change), why).not.toContain("outside");
    }
    // In the chat's folder the change is still shown, whatever keeps the card on the computer.
    for (const o of [{ bypass: true }, { level: "hard_block" as const }, { countdown: true }]) {
      const got = await see(edit(cwd, "a.ts", "a", "b"), cwd, o);
      expect([got.computer, got.change!.patch]).toEqual(["blocked", expect.stringContaining("+b")]);
    }
    const inside = await see(codex(cwd, { path: "a.ts", kind: { type: "update" }, diff: "@@ -1 +1 @@\n-a\n+b\n" }, [], cwd), cwd);
    expect([inside.computer, inside.change!.patch]).toEqual(["edit", expect.stringContaining("+b")]);
  });

  it("not a file that runs by itself or says what is installed", async () => {
    const cwd = ws();
    const off = [".github/workflows/ci.yml", ".githooks/pre-push", ".git/hooks/post-merge", "a/.git/config", "scripts/x.mjs", ".claude/skills/a/SKILL.md", "CLAUDE.md", "docs/AGENTS.md", "package.json", "apps/web/Package.json", "pnpm-lock.yaml", "node_modules/a/index.js", "run.ps1", "vitest.config.ts", "tests/conftest.py", "CLAUDE.local.md", "AGENTS.override.md", ".agent/plugins.json", "_agents/hooks.json", ".gemini/config.json", ".cargo/config.toml", "lefthook.yaml", "docker-compose.yaml", "compose.yml", "GNUmakefile", "pom.xml"];
    for (const file of off) expect((await see(write(cwd, file, "x\n"), cwd)).computer, file).toBe("runs");
    for (const file of ["src/scripts.ts", "README.md", "src/a.test.ts", "git/a.ts"]) expect((await see(write(cwd, file, "x\n"), cwd)).computer, file).toBeUndefined();
  });

  it("nor one when the chat works inside such a folder of the repository", async () => {
    const top = ws({ ".git/HEAD": "x", ".github/workflows/a.yml": "a\n", "src/a.ts": "a\n" });
    expect((await see(write(path.join(top, ".github", "workflows"), "ci.yml", "x\n"), path.join(top, ".github", "workflows"))).computer).toBe("runs");
    expect((await see(write(path.join(top, "src"), "b.ts", "x\n"), path.join(top, "src"))).computer).toBeUndefined();
    // The folder above the repository says nothing: chats work in `.claude/worktrees/x`.
    const tree = ws({ ".git/HEAD": "x", ".claude/worktrees/x/.git": "gitdir: y", ".claude/worktrees/x/a.ts": "a\n" });
    const cwd = path.join(tree, ".claude", "worktrees", "x");
    expect((await see(write(cwd, "b.ts", "x\n"), cwd)).computer).toBeUndefined();
  });

  it("not when something in it is masked, and what it sends holds no secret", async () => {
    const key = ["-----" + "BEGIN PRIVATE KEY-----", ...Array.from({ length: 8 }, (_, i) => `FakeBody0NotAKey+/x${i}Zz09`), "-----" + "END PRIVATE KEY-----"];
    const cwd = ws({ "a.ts": "x\n", "key.txt": `${key.join("\n")}\n` });
    const one = await see(write(cwd, "a.ts", `password = "${PW}"\n`), cwd);
    expect(one.computer).toBe("secret");
    expect(one.change!.patch).toContain("[REDACTED]");
    expect(JSON.stringify(one.change)).not.toContain(PW);
    // The line that says what it is stands far above the ones that are shown.
    const middle = await see(edit(cwd, "key.txt", "x5Zz09", "y5Zz09"), cwd);
    expect(middle.computer).toBe("secret");
    expect(JSON.stringify(middle.change)).not.toContain("NotAKey");
    const named = await see(write(cwd, "keys/server.pem", "x\n"), cwd);
    expect([named.computer, named.change]).toEqual(["secret", { kind: "added", added: 1, removed: 0 }]);
    expect((await see(write(cwd, `src/token=${PW}.ts`, "x\n"), cwd)).computer).toBe("secret");
  });

  it("not when it is too long to read there", async () => {
    const cwd = ws({ "a.ts": lines(1000) });
    expect((await see(write(cwd, "fits.ts", lines(MAX_ROWS)), cwd)).computer).toBeUndefined();
    for (const call of [write(cwd, "b.ts", lines(MAX_ROWS + 1)), write(cwd, "c.ts", "x".repeat(8001)), write(cwd, "a.ts", lines(900, "other"))]) {
      const got = await see(call, cwd);
      expect(got.computer).toBe("long");
      expect(got.change!.patch).toBeUndefined();
      expect(got.change!.added).toBeGreaterThan(0);
    }
    // Many places, each small: the lines around them count.
    expect((await see(edit(cwd, "a.ts", "0\n", "0!\n", { replace_all: true }), cwd)).computer).toBe("long");
  });

  it("not with characters nobody sees, and never what is blocked", async () => {
    const cwd = ws({ "a.ts": "a\n" });
    for (const text of ["if (x) {\u202e} // ok\n", "a\u200bb\n", "a\rb\n", "isAdmin\ufe00 = 1\n", "isAdmin\ufe0f = 1\n", "a\u2800b\n", "x\u180bc\n"]) {
      const got = await see(write(cwd, "a.ts", text), cwd);
      expect(got.computer, JSON.stringify(text)).toBe("hidden");
    }
    expect((await see(write(cwd, "a\u200b.ts", "x\n"), cwd)).computer).toBe("hidden");
    expect((await see(write(cwd, "a.ts", "tab\t và chữ Việt 🎉 ✔️ 1️⃣ 👨‍💻\n"), cwd)).computer).toBeUndefined();
    for (const o of [{ level: "hard_block" as const }, { bypass: true }]) expect((await see(write(cwd, "a.ts", "x\n"), cwd, o)).computer).toBe("blocked");
    expect((await see(write(cwd, "a.ts", "x\n"), cwd, { level: "danger" })).computer).toBeUndefined();
  });
});
