import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { firstRows, parseGitPatch, type GitPatch } from "./gitPatch";

let repo = "";
const git = (args: string[], input: string | Buffer = "") => execFileSync("git", args, { cwd: repo, encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
beforeAll(() => {
  repo = mkdtempSync(path.join(os.tmpdir(), "git-patch-"));
  git(["init", "-q"]);
});
afterAll(() => rmSync(repo, { recursive: true, force: true, maxRetries: 5 }));

/** What git prints for `f` going from `before` to `after` (`null`: not there). Two processes in all: nine of them took over 5 s on a busy PC (T-324). */
function patch(before: string | Buffer | null, after: string | Buffer | null, mode = ["100644", "100644"]): string {
  const commit = (name: string, content: string | Buffer | null, m: string) => {
    const data = Buffer.from(content ?? "");
    const file = content === null ? [] : [Buffer.from(`M ${m} inline f.txt\ndata ${data.length}\n`), data, Buffer.from("\n")];
    return [Buffer.from(`reset refs/heads/${name}\ncommit refs/heads/${name}\ncommitter t <t@example.invalid> 0 +0000\ndata 0\n`), ...file];
  };
  git(["fast-import", "--quiet", "--force"], Buffer.concat([...commit("before", before, mode[0]!), ...commit("after", after, mode[1]!)]));
  return git(["diff-tree", "-r", "-p", "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv", "before", "after"]);
}

/** The new file, from the old one and what the parser read. */
function rebuild(before: string, p: GitPatch): string {
  const old = before.split("\n");
  const out: string[] = [];
  let at = 0;
  for (const h of p.hunks) {
    for (let k = 0; k < h.skippedBefore; k++) out.push(old[at++]!);
    for (const r of h.rows) {
      if (r.kind !== "add") expect(old[at++], "the row is the old file's line").toBe(r.text);
      if (r.kind !== "del") out.push(r.text);
    }
  }
  return [...out, ...old.slice(at)].join("\n");
}

const many = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`);
const swapped = many.map((l, i) => (i === 30 ? "changed" : l));

describe("parseGitPatch", () => {
  it.each([
    ["a line in the middle", many.join("\n"), swapped.join("\n")],
    ["both ends", `${many.join("\n")}\n`, `first\n${many.slice(1, -1).join("\n")}\nlast\nmore\n`],
    ["lines that look like headers", "-- old first\nkeep\n-- a/x\n", "++ new first\nkeep\n++ b/x\ndiff --git a/x b/x\n@@ -1 +1 @@\nindex 1\n"],
    ["blank lines", "a\n\n\nb\n", "a\n\nx\n\nb\n"],
    ["Windows line ends", "a\r\nb\r\n", "a\r\nc\r\n"],
    ["only the end of the file", "a\nb", "a\nb\n"],
    ["everything new at the top", "z\n", "a\nb\nz\n"],
  ])("loses and changes no line: %s", (_name, before, after) => {
    const p = parseGitPatch(patch(before, after))!;
    expect(rebuild(before, p).replace(/\n$/, "")).toBe(after.replace(/\n$/, ""));
    for (const h of p.hunks) for (const r of h.rows) if (r.newNo) expect(after.split("\n")[r.newNo - 1]).toBe(r.text);
  });

  it("new, deleted and empty files", () => {
    expect(parseGitPatch(patch(null, "a\nb\n"))).toMatchObject({ added: 2, removed: 0, hunks: [{ skippedBefore: 0 }] });
    expect(parseGitPatch(patch("a\nb\n", null))).toMatchObject({ added: 0, removed: 2 });
    expect(parseGitPatch(patch(null, ""))).toMatchObject({ hunks: [], binary: false });
  });

  it("a file that became a link: both parts", () => {
    const text = patch("one\n", "elsewhere", ["100644", "120000"]);
    expect(text.match(/^diff --git/gm)).toHaveLength(2);
    expect(parseGitPatch(text)!.hunks.flatMap((h) => h.rows.map((r) => `${r.kind} ${r.text}`))).toEqual(["del one", "add elsewhere"]);
  });

  it("binary files and changed permissions have no rows", () => {
    expect(parseGitPatch(patch(null, Buffer.from([0, 1, 2, 0])))).toMatchObject({ binary: true, hunks: [] });
    expect(parseGitPatch(patch("a\n", "a\n", ["100644", "100755"]))).toMatchObject({ binary: false, hunks: [] });
  });

  it("shows nothing rather than a part", () => {
    const whole = patch(many.join("\n"), swapped.join("\n"));
    expect(parseGitPatch(whole.slice(0, -20))).toBeNull();
    expect(parseGitPatch(`${whole}something else\n`)).toBeNull();
    expect(parseGitPatch("hello")).toBeNull();
  });

  it("firstRows counts what it leaves out", () => {
    const p = parseGitPatch(patch(null, `${many.join("\n")}\n`))!;
    expect(firstRows(p.hunks, 100)).toEqual({ hunks: p.hunks, rest: 0 });
    const cut = firstRows(p.hunks, 25);
    expect(cut.rest).toBe(35);
    expect(cut.hunks[0]!.rows).toHaveLength(25);
  });
});
