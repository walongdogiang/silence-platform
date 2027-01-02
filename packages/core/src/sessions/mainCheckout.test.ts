// T-435.1: the chat's worktree lies inside the main checkout, which stays off limits. Paths only, nothing is run.
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { ToolCall } from "../backends/types.js";
import { type Moved, touchesMain } from "./mainCheckout.js";

const main = path.resolve("/proj/shop");
const own = path.join(main, ".5ilence", "worktrees", "fix");
const chat = (o: Partial<Moved> = {}): Moved => ({ cwd: own, splitFrom: main, linked: { top: own, main, there: main }, ...o });
const sh = (command: string, tool = "Bash"): ToolCall => ({ callId: "c", kind: "shell", name: "shell", args: { command }, raw: { tool, input: { command } }, cwd: own });
const edit = (p: string): ToolCall => ({ callId: "c", kind: "edit", name: "edit", args: { path: p }, raw: { tool: "Edit", input: {} }, cwd: own });
const u = (p: string) => p.replace(/\\/g, "/");

describe("touchesMain", () => {
  it.each([
    "npm test", "echo x > a.txt", "cd src && cat ../a.txt", "cd packages/core/src && cat ../../../README.md", "(cd src && ls); cat a.txt", "git diff main..HEAD", "git log -1",
    `cat "${u(own)}/a.txt"`, `cd ${u(own)} && npm test`, `cd "${own}"; npm test`, "node -e \"require('./x/../y')\"", "curl https://a.b/c/../../../../d", "echo ...", "sed 's/../x/' a.txt",
  ])("leaves the chat's own worktree alone: %s", async (c) => {
    expect(await touchesMain(chat(), sh(c))).toBe(false);
  });

  it.each([
    "cd ../../..", "cd ../../.. && npm run build", "cd .. && cd .. && cd .. && ls", "cd ..; cd ../..; rm a", "echo x > ../../../a.txt", "cat ../../../src/a", "git -C ../../.. status", "git -C ../.. -C .. add .",
    "cp a.txt ../../../", "node -e \"require('../../../x')\"", "cat src/../../../../a", "npm --prefix ../../.. run x", "npm --prefix=../../.. run x", "cat $X/../a", "cat $(git rev-parse --git-common-dir)/../a",
    `echo x > ${u(main)}/a.txt`, `cat ${u(own)}/../../../a.txt`, `cat "${u(own)}/../../../a.txt"`, `ls ${u(own)}-2`, `cd ${u(main)}`, `bash -c 'cd ../../.. && rm a'`, "(cd ../../.. && touch x)",
  ])("keeps it off the main checkout: %s", async (c) => {
    expect(await touchesMain(chat(), sh(c))).toBe(true);
  });

  it.runIf(process.platform === "win32")("knows the checkout as Git Bash and PowerShell write it", async () => {
    const bash = (p: string) => u(p).replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`);
    expect(await touchesMain(chat(), sh(`echo x > ${bash(main)}/a`))).toBe(true);
    expect(await touchesMain(chat(), sh(`echo x > ${bash(own)}/a`))).toBe(false);
    expect(await touchesMain(chat(), sh("Set-Location ..\\..\\..; Get-ChildItem", "PowerShell"))).toBe(true);
    expect(await touchesMain(chat(), sh("Set-Location src; Get-Content ..\\a.txt", "PowerShell"))).toBe(false);
  });

  it("needs not know where an earlier command left the shell", async () => {
    // From any folder of the worktree: nothing that climbs as far as the main checkout, and no way out of the worktree.
    for (const c of ["echo x > ../../../../../src/a", "cat ../../../../README.md", "cd ..", "cd ../..", "cd ../other", "cd src && cd ../..", "pushd ..", `cd "${u(path.dirname(own))}"`, `cd "${u(path.dirname(main))}"`, "cat ../shop/a", "cp a ../../proj/shop/a", "python x.py > ../../../out", "git -C .. reset --hard" /* git finds the main checkout from there */]) {
      expect([c, await touchesMain(chat(), sh(c))]).toEqual([c, true]);
    }
    for (const c of ["cat ../a.txt", "cat ../../package.json", "cd src && npm test && cd ..", "pushd src && ls && popd", "cd -", "popd", `cd "${own}"`, `cd "${u(own)}/packages/core/src" && cat ../../../README.md`, "cd src/a/b && cat ../../../README.md", "git commit -m 'fix popd'", `ls ${u(path.resolve("/other/x"))}`]) {
      expect([c, await touchesMain(chat(), sh(c))]).toEqual([c, false]);
    }
  });

  it("judges edits by where they land", async () => {
    for (const p of ["a.txt", path.join(own, "a.txt"), "src/../a.txt"]) expect(await touchesMain(chat(), edit(p))).toBe(false);
    for (const p of ["../../../a.txt", path.join(main, "a.txt"), "../other/a.txt"]) expect(await touchesMain(chat(), edit(p))).toBe(true);
  });

  it("works for a chat in a subfolder, and for a worktree in the old place", async () => {
    const sub = chat({ cwd: path.join(own, "pkg"), splitFrom: path.join(main, "pkg") });
    expect(await touchesMain(sub, { ...sh("cat ../a.txt"), cwd: sub.cwd })).toBe(false);
    expect(await touchesMain(sub, { ...sh("cat ../../../../a.txt"), cwd: sub.cwd })).toBe(true);
    const old = path.resolve("/data/worktrees/shop/n1");
    const far = chat({ cwd: old, linked: { top: old, main, there: main } });
    expect(await touchesMain(far, { ...sh("cat ../x"), cwd: old })).toBe(false);
    expect(await touchesMain(far, { ...sh(`cat ${u(main)}/a`), cwd: old })).toBe(true);
  });
});
