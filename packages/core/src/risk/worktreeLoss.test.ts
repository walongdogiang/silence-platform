// T-435.1: commands that take the worktrees of other chats along, where there are some. The commands are only judged, never run.
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { ToolCall } from "../backends/types.js";
import { modeAction } from "../permissions/modes.js";
import { classify } from "./classify.js";

function project(worktrees = true): string {
  const root = path.join(realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "loss-"))), "shop");
  for (const d of [".git", "pkg/src", ...(worktrees ? [".5ilence/worktrees/fix/.git"] : [])]) mkdirSync(path.join(root, d), { recursive: true });
  return root;
}
const judge = (workspace: string, command: string) => classify("shell", { command }, { workspace, tainted: false, mcpReadOnly: false });
const call = (kind: ToolCall["kind"]): ToolCall => ({ callId: "c", kind, name: kind, args: {}, raw: { tool: "Bash", input: {} }, cwd: "" });

const TAKES = [
  "git clean -ffdx", "git clean -fdX", "git clean -f -d -x", "cd pkg && git clean -ffdx ..", "git -C pkg clean -ffdx", "git stash -a", "git stash push --all", "git clean -ffd .5ilence/worktrees/fix",
  "rm -rf .", "rm -rf ./*", "mv .* old", "rm -rf .*/*", "rm -rf .*/*/x", "rm -rf $PWD", "find . -delete", "find . -name '*.ts' -delete", "find . -exec rm {} +", "Get-ChildItem -Recurse | Remove-Item -Force", "gci . -r -Filter *.ts | ri", "timeout 5 git clean -ffdx", "bash -c 'git clean -ffdx'",
];

describe("the worktrees of other chats", () => {
  const root = project();
  const bare = project(false);

  it.each(TAKES)("are not deleted without a question, also in Bypass: %s", (c) => {
    const v = judge(root, c);
    expect(v.codes).toContain("WORKTREE_LOSS");
    for (const mode of ["bypass", "auto", "manual"] as const) expect(modeAction(mode, call("shell"), v).kind).not.toBe("allow");
    expect(judge(bare, c).codes).not.toContain(c.includes(".5ilence") ? "nothing" : "WORKTREE_LOSS");
  });

  it.each(["git clean -fd", "git clean -ndx", "git stash", "git stash apply", "rm -rf pkg", "mv pkg/* pkg/.* .", "rm a.txt", "find pkg -name x", "ls -la", "git status"])("do not make other commands ask: %s", (c) => {
    expect(judge(root, c).codes).not.toContain("WORKTREE_LOSS");
  });

  it("are found under any spelling of their folder", () => {
    for (const c of ["Remove-Item .5Ilence -Recurse -Force", "rm -rf .5ilence/Worktrees", "rm -rf .5ILENCE", "mv .5Ilence old", "rm -rf ./.5I*"]) expect([c, judge(root, c).codes.includes("WORKTREE_LOSS")]).toEqual([c, true]);
    symlinkSync(path.join(root, ".5ilence"), path.join(root, "other"), "junction"); // stands in for a short name, which not every disk has
    expect(judge(root, "rm -rf other/worktrees").codes).toContain("WORKTREE_LOSS");
  });

  it("are found from a folder below the checkout and from one above", () => {
    expect(judge(path.join(root, "pkg"), "git stash -a").codes).toContain("WORKTREE_LOSS");
    expect(judge(path.dirname(root), "rm -rf shop").codes).toContain("WORKTREE_LOSS");
    expect(judge(path.dirname(root), "echo x > shop/.5ilence/worktrees/fix/a").codes).toContain("FS_OUTSIDE_WS");
  });

  it("are outside the project to the file tools, also through a link", () => {
    const at = (tool: string, p: string, workspace = root) => classify(tool, { path: p }, { workspace, tainted: false, mcpReadOnly: false }).codes;
    expect(at("edit", ".5ilence/worktrees/fix/a")).toContain("FS_OUTSIDE_WS");
    expect(at("read", path.join(root, ".5ilence/worktrees/fix/a"))).toContain("FS_OUTSIDE_WS");
    expect(at("edit", "pkg/a")).not.toContain("FS_OUTSIDE_WS");
    symlinkSync(path.join(root, ".5ilence/worktrees/fix"), path.join(root, "link"), "junction");
    expect(at("edit", "link/a")).toContain("FS_OUTSIDE_WS");
    // For the chat that works there it is the project.
    const own = path.join(root, ".5ilence/worktrees/fix");
    expect(at("edit", "a", own)).not.toContain("FS_OUTSIDE_WS");
    expect(at("edit", "../other/a", own)).toContain("FS_OUTSIDE_WS");
    expect(judge(own, "git clean -ffdx").codes).not.toContain("WORKTREE_LOSS");
  });
});
