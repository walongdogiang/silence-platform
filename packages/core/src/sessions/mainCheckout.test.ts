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

  it("counts from the folders earlier commands went to", async () => {
    const s = chat();
    const climb = "echo x > ../../../../../src/a";
    expect(await touchesMain(s, sh(climb))).toBe(false); // above the checkout: the Risk Engine's business
    expect(await touchesMain(s, sh("cd packages/core && ls"))).toBe(false);
    expect(await touchesMain(s, sh(climb))).toBe(true);
    const t = chat();
    expect(await touchesMain(t, sh("cd .."))).toBe(false);
    expect(await touchesMain(t, sh("cd ../.."))).toBe(true);
  });

  it("lets harmless commands through after a `cd` that was refused, or that went down and up again", async () => {
    const plain = ["npm test", "ls", "cat a.txt", "echo x > a.txt", "cd src && ls", `cd "${own}" && npm test`];
    const s = chat();
    expect(await touchesMain(s, sh("cd ../../.. && npm run build"))).toBe(true);
    for (const c of plain) expect([c, await touchesMain(s, sh(c))]).toEqual([c, false]);
    const t = chat();
    for (const c of ["cd packages/core && ls", "cd ../..", ...plain, "cd packages/core", "cd ../.. && cat a.txt", ...plain]) expect([c, await touchesMain(t, sh(c))]).toEqual([c, false]);
  });

  it("follows the shell step by step, each sub-agent by itself", async () => {
    const s = chat();
    for (const c of ["cd ..", "ls", "cd .."]) expect(await touchesMain(s, sh(c))).toBe(false);
    expect(await touchesMain(s, sh("cat a.txt"))).toBe(true); // `.5ilence/a.txt` is the main checkout's
    expect(await touchesMain(s, sh("cd .."))).toBe(true);
    const t = chat();
    await touchesMain(t, sh("cd packages/core"));
    await touchesMain(t, { ...sh(`cd "${own}/src"`), parentCallId: "sub" });
    expect(await touchesMain(t, sh("echo x > ../../../../../src/a"))).toBe(true);
  });

  it("does not rely on a `cd` that may have failed, was refused later, or went back", async () => {
    const climb = "echo x > ../../../../../src/a"; // the main checkout's, from packages/core
    for (const back of ["cd -", "popd", `cd "${own}" && ls`, `cd "${own}/gone"; ls`]) {
      const s = chat();
      expect(await touchesMain(s, sh("cd packages/core && ls"))).toBe(false);
      await touchesMain(s, sh(back));
      expect([back, await touchesMain(s, sh(climb))]).toEqual([back, true]);
    }
    const s = chat();
    await touchesMain(s, sh("cd packages/core"));
    await touchesMain(s, sh("cd -"));
    for (const c of ["npm test", "cat a.txt", "ls src"]) expect(await touchesMain(s, sh(c))).toBe(false);
  });

  it("takes no `..` while nobody knows where the shell is, until it goes to a known folder", async () => {
    const s = chat();
    expect(await touchesMain(s, sh("cd $X"))).toBe(false);
    expect(await touchesMain(s, sh("npm test"))).toBe(false);
    expect(await touchesMain(s, sh("cat ../../../../../a"))).toBe(true);
    expect(await touchesMain(s, sh(`cd "${own}" && ls`))).toBe(false);
    expect(await touchesMain(s, sh("cat src/../a.txt"))).toBe(false);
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
