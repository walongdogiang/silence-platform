// Where a command writes, as `fileUses` reads it: permission files, read-only programs that write, targets nobody can name (T-315).
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { askModeAllows, impactOf, modeAction } from "../permissions/modes.js";
import type { ToolCall } from "../backends/types.js";
import { classify, type RiskCtx } from "./classify.js";

const ws = () => mkdtempSync(path.join(os.tmpdir(), "writes-"));
const judge = (command: string, dir = ws(), extra: Partial<RiskCtx> = {}) => classify("shell", { command }, { workspace: dir, tainted: false, mcpReadOnly: false, ...extra });
const call = { kind: "shell", name: "shell", raw: { tool: "Bash" } } as unknown as ToolCall;
const inAsk = (command: string) => askModeAllows(call, judge(command));
const inAuto = (command: string) => modeAction("auto", call, judge(command)).kind;

describe("a permission file that the text does not spell out as one word", () => {
  it.each([
    "cp e/settings.local.json .claude/",
    "cp -r e/.claude .",
    "cd .claude; cp b settings.local.json",
    "cd .claude && echo x > settings.local.json",
    "(cd .claude && sort -o settings.local.json b)",
    "pushd .claude; Set-Content settings.local.json x",
    "Copy-Item x,e/settings.local.json .claude",
    "Copy-Item e/settings.local.json -Destination .claude",
    "Get-Item e/settings.local.json | Copy-Item -Destination .claude",
    "Get-Item .claude/settings.local.json | Set-Content -Value x",
    "Get-Item .claude/settings.local.json | ForEach-Object Delete",
    "mv e/settings.local.json .claude/",
    "git mv e/settings.local.json .claude/",
    "git diff --output=.claude/settings.local.json",
    "git log --output .claude/settings.local.json",
    "sort -o .claude/settings.local.json b",
    "sort --o .claude/settings.local.json b",
    "uniq b .claude/settings.local.json",
    "uniq - .claude/settings.local.json",
    "tree -o .claude/settings.local.json",
    "find . -maxdepth 0 -fprintf .claude/settings.local.json x",
    "mv .claude old",
    "Rename-Item e .claude",
    "cp -al .claude x",
    "cp -b -S .local.json n .claude/settings",
    "New-Item -ItemType Junction -Path x -Target .claude",
    "New-Item -ItemType SymbolicLink -Path x -Value .claude",
    "cp -r e/.silence .",
    "bash -c 'cd .claude; cp b settings.local.json'",
    "bun run cp e/settings.local.json .claude/",
    "cp b .claude/settings.local.json.",
    "cp b .claude./settings.local.json",
    "cp b '.claude/settings.local.json::$DATA'",
  ])("%s is blocked", (cmd) => expect(judge(cmd).codes, cmd).toContain("POLICY_TAMPER"));

  it.each([
    "cp skills/a.md .claude/",
    "cd .claude; cp b settings.json",
    "cd .claude; cat settings.local.json",
    "mkdir -p .claude/skills",
    "mv .claude/skills/a .claude/skills/b",
    "cp -r src/app out",
    "Get-Item .claude/settings.local.json | ForEach-Object Name",
  ])("%s is not", (cmd) => expect(inAuto(cmd), cmd).toBe("allow"));

  it("a whole folder goes into .claude when that is there", () => {
    const dir = ws();
    for (const cmd of ["cp -r e .claude", "mv e .claude", "Copy-Item e .claude -Recurse"]) expect(judge(cmd, dir).codes, cmd).toContain("WRITE_UNCLEAR");
    mkdirSync(path.join(dir, ".claude"));
    for (const cmd of ["cp -r e .claude", "cp -r e/.claude/skills .claude/"]) expect(judge(cmd, dir).codes, cmd).toEqual(["WRITE_WS"]);
    expect(judge("cp -rT e .claude", dir).codes).toContain("POLICY_TAMPER");
    // An away job never looks at the disk.
    expect(judge("cp -r e .claude", dir, { away: { roots: [dir] } }).codes).toContain("WRITE_UNCLEAR");
  });

  it("the folder of another project asks, a wildcard nobody typed is no reason to refuse", () => {
    expect(judge("cp -r t/.claude test/fixture/").codes).toContain("WRITE_UNCLEAR");
    const dir = ws();
    mkdirSync(path.join(dir, ".claude"));
    writeFileSync(path.join(dir, ".claude", "settings.local.json"), "{}");
    expect(judge("mkdir -p {src,test}/{unit,e2e}", dir).codes).not.toContain("POLICY_TAMPER");
    expect(judge("git --work-tree=.claude checkout HEAD settings.local.json", dir).tier).toBe("ask");
  });

  it("names that come from a wildcard: asks, and is blocked when such a file is there", () => {
    const dir = ws();
    expect(judge("cp e/* .claude/", dir).codes).toContain("WRITE_UNCLEAR");
    expect(judge("cp $f .claude/", dir).codes).toContain("WRITE_UNCLEAR");
    expect(judge("cp -r e/. .", dir).codes).toEqual(["WRITE_WS"]);
    expect(judge("cp -r e/* .", dir).codes).toEqual(["WRITE_WS"]);
    mkdirSync(path.join(dir, "e", ".claude"), { recursive: true });
    writeFileSync(path.join(dir, "e", ".claude", "settings.local.json"), "{}");
    for (const cmd of ["cp -r e/. .", "mv e/.* ."]) expect(judge(cmd, dir).codes, cmd).toContain("POLICY_TAMPER");
    // Git Bash leaves `.claude` out of `*`, PowerShell does not.
    expect(judge("cp -r e/* .", dir).codes).toContain("WRITE_UNCLEAR");
  });

  it("everyday moves and copies run where the workspace has a permission file", () => {
    const dir = ws();
    mkdirSync(path.join(dir, ".claude"));
    mkdirSync(path.join(dir, "app"));
    writeFileSync(path.join(dir, ".claude", "settings.local.json"), "{}");
    for (const cmd of ["mv *.log logs/", "Copy-Item *.md docs -Force", "Copy-Item *.md -Destination docs", "Move-Item docs\\*.md docs\\old", "Get-ChildItem *.log | Move-Item -Destination logs", "git mv -k *.md docs/", "mv app/* app/.* .", "cp -a app/.??* .", "cp -r * dist/", "cp -r src dist/"]) {
      expect(["auto", "logged"], `${cmd} ${judge(cmd, dir).codes}`).toContain(judge(cmd, dir).tier);
    }
    expect(judge("cp -r . dist/", dir).codes).toContain("WRITE_UNCLEAR");
    // A listing does not say whether the folder is in it.
    expect(judge("Get-ChildItem -File | Move-Item -Destination old", dir).tier).toBe("ask");
    for (const cmd of ["Get-ChildItem .claude -File | Set-Content -Value x", "Get-Item b, .claude/settings.local.json | Set-Content -Value x"]) expect(["ask", "block"], cmd).toContain(judge(cmd, dir).tier);
  });

  it("git's own copy asks", () => {
    expect(judge("git checkout HEAD .claude/settings.local.json").codes).toContain("WRITE_UNCLEAR");
    expect(judge("cd ../other && git checkout -- .claude/settings.json").tier).toBe("ask");
  });

  it("deleting the folder keeps its card", () => {
    expect(judge("rm -rf .claude").codes).toEqual(["FS_DELETE"]);
  });

  it("a link that is there is followed, for a file tool too", () => {
    const dir = ws();
    mkdirSync(path.join(dir, ".claude"));
    try {
      symlinkSync(path.join(dir, ".claude"), path.join(dir, "x"), "junction");
    } catch {
      return;
    }
    expect(existsSync(path.join(dir, "x"))).toBe(true);
    expect(judge("cp b x/settings.local.json", dir).codes).toContain("POLICY_TAMPER");
    expect(judge("cp b x/settings.json", dir).codes).toEqual(["WRITE_WS"]);
    expect(classify("write", { path: "x/settings.local.json" }, { workspace: dir, tainted: false, mcpReadOnly: false }).codes).toContain("POLICY_TAMPER");
  });
});

it("a workspace behind a link is judged by its own files, not by the folders above it", () => {
  const real = path.join(ws(), "silence", "core", "repo");
  mkdirSync(path.join(real, ".claude"), { recursive: true });
  const link = path.join(ws(), "repo");
  try {
    symlinkSync(real, link, "junction");
  } catch {
    return;
  }
  expect(judge("touch x.ts", link).codes).toEqual(["WRITE_WS"]);
  expect(judge("cp x .claude/settings.json", link).codes).toEqual(["WRITE_WS"]);
  expect(judge("cp x .claude/settings.local.json", link).codes).toContain("POLICY_TAMPER");
});

describe("a command with a read-only label that writes", () => {
  it.each(["Get-Item a | ForEach-Object Delete", "Get-Item a | ForEach-Object -ov x Delete", "Get-Item a | ForEach-Object -PipelineVariable x Delete", "Get-Item a | ForEach-Object -MemberName MoveTo -ArgumentList b"])("%s: asks in Auto too (T-341), not in Ask", (cmd) => {
    expect(inAsk(cmd), cmd).toBe(false);
    expect(inAuto(cmd), cmd).toBe("ask");
  });

  it.each(["sort -o f a", "sort a -uo f", "sort -Rbfuo f a", "sort --output=f a", "uniq a f", "uniq - f", "tree -o f", "git diff --output=f", "git show --output f", "git mv a f", "find . -fprint f", "tree -Cfao f"])(
    "%s: runs in Auto, not in Ask",
    (cmd) => {
      expect(inAsk(cmd), cmd).toBe(false);
      expect(inAuto(cmd), cmd).toBe("allow");
    },
  );

  it.each([
    "sort f", "sort -k2 -t, f", "sort -rn f | uniq -c", "sort -Unique", "uniq f", "uniq -c -f 1 f", "uniq --skip-fields 1 f", "tree -L 2 src", "git diff", "git diff a b -- src/o.ts", "git diff --output-indicator-new=+", "git remote -v", "git remote", "git remote get-url origin",
    "Get-Item a | ForEach-Object Name", "Get-Content a | ForEach-Object Trim", "Get-Content a | ForEach-Object Replace a b", "find . -name f", "Get-Content a | Sort-Object -Property x", "rg -o x src",
  ])("%s stays read-only", (cmd) => {
    expect(inAsk(cmd), cmd).toBe(true);
    expect(judge(cmd).tier, cmd).toBe("auto");
  });

  it("deleting more than files named one by one asks", () => {
    for (const cmd of ["Get-ChildItem src | ForEach-Object Delete", "Get-Item *.ts | ForEach-Object Delete", "Get-Item src | ForEach-Object Delete $true", "$x | ForEach-Object Del*"]) expect(judge(cmd).codes, cmd).toContain("FS_DELETE");
  });
});

describe("a write whose target is not known", () => {
  it.each(["cp a $x", "Set-Content -Path $f -Value x", "cp a dist/$name.js", "Get-Content l | ForEach-Object { New-Item $_ }", "sort -o $x f", "git mv a $x", "git diff --output $x"])("%s asks", (cmd) => {
    expect(judge(cmd).codes, cmd).toContain("WRITE_UNCLEAR");
    expect(judge(cmd).neverRemember(), cmd).toBe(true);
  });

  it.each(["f=a.ts; cp $f b.ts", "$f = 'a.ts'; Set-Content $f x", "for f in a b; do cp x $f; done", "cp $f out/", "Rename-Item a.txt $x", "mkdir -p a/{b,c}", "git checkout $branch", "ls *.ts | xargs touch", "npm test | Out-File $null"])("%s does not", (cmd) => {
    expect(judge(cmd).codes, cmd).not.toContain("WRITE_UNCLEAR");
  });

  it("a variable inside a longer word is known when the call says which shell runs it", () => {
    for (const [shell, cmd] of [["posix", "NAME=foo; mkdir -p src/$NAME"], ["posix", 'f=foo; cp a "src/$f.ts"'], ["powershell", "$f='foo'; Set-Content \"src/$f.ts\" x"]] as const) expect(judge(cmd, ws(), { shell }).codes, cmd).toEqual(["WRITE_WS"]);
    expect(judge("Copy-Item a.ts $PWD\\dist\\a.ts").codes).toEqual(["WRITE_WS"]);
  });

  it("a variable that surely leads out of the workspace is seen", () => {
    expect(judge("$d='C:/x/y'; Copy-Item a $d").codes).toContain("FS_OUTSIDE_WS");
  });

  it("may be outside the project, so the card does not call it undoable", () => {
    expect(impactOf(judge("cp a $x"), call, true)).toMatchObject({ outside_workspace: true, undoable: false });
  });

  it("the permission file by its bare name asks: an earlier call may have changed to .claude", () => {
    expect(judge("cp b settings.local.json").codes).toContain("WRITE_UNCLEAR");
    expect(judge("cat settings.local.json").codes).toEqual(["READ_CMD"]);
  });

  it("runs in an away job, the sandbox holds it", () => {
    const dir = ws();
    expect(judge("cp a $x", dir, { away: { roots: [dir] } }).codes).toContain("WRITE_UNCLEAR");
  });
});

it("a path inside the workspace stays plain in every spelling", () => {
  const dir = ws();
  const bash = dir.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`);
  for (const cmd of [`touch ${bash}/x`, `cp a ${bash}/b`, `echo x > ${bash}/out.log`]) expect(judge(cmd, dir).codes, cmd).toEqual(["WRITE_WS"].concat(cmd.startsWith("echo") ? ["READ_CMD"] : []));
  // Only what the command says counts, not where the workspace is.
  const core = path.join(dir, "silence");
  mkdirSync(core);
  expect(judge("touch core/x.ts", core).codes).toEqual(["WRITE_WS"]);
});

it("deleting a file called version is no version query", () => {
  expect(judge("rm version").codes).toEqual(["FS_DELETE"]);
  expect(judge("rm --version").codes).toEqual(["VERSION"]);
  expect(judge("git stash -a").codes).toEqual(["GIT_DESTRUCTIVE"]);
  expect(judge("git stash push --al").codes).toEqual(["GIT_DESTRUCTIVE"]);
  expect(judge("git stash list --all").codes).toEqual(["GIT_LOCAL"]);
});

describe("git remote", () => {
  it.each(["git remote add x https://a.b/c", "git remote set-url origin https://a.b/c", "git remote -v remove x", "git -C sub remote rename a b"])("%s asks", (cmd) => expect(judge(cmd).codes).toEqual(["GIT_REMOTE"]));
  it("update goes over the network", () => expect(judge("git remote update").codes).toEqual(["GIT_NETWORK"]));
});

it("stays fast on hostile input", () => {
  const dir = ws();
  const at = performance.now();
  for (const cmd of [`cp ${"a,".repeat(5_000)} .claude/`, `sort ${"-o f ".repeat(5_000)}`, `cd a; ${"cp b c; ".repeat(1_000)}`, `Get-Item ${"a ".repeat(5_000)} | ForEach-Object Delete`, `find ${"a ".repeat(500)}-name x ${"-o -name y ".repeat(200)}-exec cp {} d \\;`, `cp ${Array.from({ length: 3_000 }, (_, i) => `f${i}`).join(" ")} d`]) judge(cmd, dir, { chatDir: path.join(dir + "x", "chats", "c"), coreDir: dir + "x" });
  expect(performance.now() - at).toBeLessThan(10_000);
});
