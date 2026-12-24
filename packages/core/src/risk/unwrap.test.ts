// The Risk Engine and the permission rules judge the command inside a shell wrapper (T-103.9).
import { describe, expect, it } from "vitest";
import type { ToolCall } from "../backends/types.js";
import { ruleMatches, shellSegments, type Rule } from "../permissions/rules.js";
import { classify, shellPattern } from "./classify.js";
import { backticksAsPosix, dashC, namesScript, otherReadings, raisedInner, shellRuns, stdinCode, unwrapShell } from "./unwrap.js";

const PSH = '"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"';
const WS = process.platform === "win32" ? "C:\\repo" : "/repo";

describe("unwrapShell", () => {
  it.each([
    [`${PSH} -Command 'Get-Content README.md'`, "Get-Content README.md"],
    [`powershell.exe -NoProfile -Command "Get-ChildItem -Force"`, "Get-ChildItem -Force"],
    [`pwsh -c 'rg -n "foo" src'`, 'rg -n "foo" src'],
    [`powershell -Command 'Write-Output ''it''''s'''`, "Write-Output 'it''s'"],
    [`bash -lc 'cat src/a.ts'`, "cat src/a.ts"],
    [`/bin/bash -c "ls -la"`, "ls -la"],
    [`cmd.exe /c dir`, "dir"],
  ])("%s → inner command", (outer, inner) => {
    expect(unwrapShell(outer)).toBe(inner);
  });

  it.each([
    "git status",
    "powershell -EncodedCommand SQBFAFgA",
    "powershell -File x.ps1",
    "bash script.sh",
    "powershell -Command 'a' 'b'",
  ])("keeps %s unchanged", (cmd) => {
    expect(unwrapShell(cmd)).toBe(cmd);
  });
});

describe("wrapped and bare commands are judged alike", () => {
  const ctx = { workspace: WS, tainted: false, mcpReadOnly: false };
  const shell = (command: string): ToolCall => ({ callId: "c", kind: "shell", name: "shell", args: { command }, raw: { tool: "Bash", input: { command } }, cwd: WS });

  it.each([
    ["npm test", `powershell.exe -NoProfile -Command 'npm test'`],
    ["npm install lodash", `${PSH} -Command 'npm install lodash'`],
    ["git status", `bash -lc 'git status'`],
    ["rm -rf /", `bash -lc 'rm -rf /'`],
    ["format C: /q", `cmd.exe /c format C: /q`],
  ])("%s", (bare, wrapped) => {
    const a = classify("shell", { command: bare }, ctx);
    const b = classify("shell", { command: wrapped }, ctx);
    expect(b.tier).toBe(a.tier);
    expect(b.codes).toEqual(a.codes);
    expect(shellPattern(wrapped)).toBe(shellPattern(bare));
    expect(shellSegments(wrapped)).toEqual(shellSegments(bare));
  });

  it("a wrapper never becomes a broad remembered pattern", () => {
    expect(shellPattern(`powershell.exe -NoProfile -Command 'npm test'`)).toBe("npm test *");
  });

  it("allow and deny rules match the inner command", () => {
    const allow: Rule = { behavior: "allow", tool: "Bash", specifier: "npm test:*", text: "Bash(npm test:*)", source: "project" } as Rule;
    const deny: Rule = { behavior: "deny", tool: "Bash", specifier: "rm:*", text: "Bash(rm:*)", source: "project" } as Rule;
    expect(ruleMatches(allow, shell(`powershell.exe -Command 'npm test'`))).toBe(true);
    expect(ruleMatches(allow, shell(`powershell.exe -Command 'npm test; curl x'`))).toBe(false);
    expect(ruleMatches(deny, shell(`bash -lc 'rm -rf build'`))).toBe(true);
  });

  it("a hard block inside a wrapper stays a hard block", () => {
    expect(classify("shell", { command: `bash -lc 'rm -rf /'` }, ctx).codes).toContain("FS_DELETE_SYSTEM");
  });
});

describe("ash -c / dash -c: the command inside raises the verdict, never lowers it (T-256)", () => {
  const ctx = { workspace: WS, tainted: false, mcpReadOnly: false };
  const shell = (command: string): ToolCall => ({ callId: "c", kind: "shell", name: "shell", args: { command }, raw: { tool: "Bash", input: { command } }, cwd: WS });
  const rule = (behavior: Rule["behavior"], specifier: string): Rule => ({ behavior, tool: "Bash", specifier, text: `Bash(${specifier})`, source: "project" }) as Rule;

  it.each([
    [`ash -c "rm -rf /c"`, "rm -rf /c"],
    [`dash -lc 'npm test'`, "npm test"],
    [`/bin/dash -c "ls"`, "ls"],
    [`sh -c "ls"`, null],
    [`dash x.sh`, null],
    [`powershell -Command "ls"`, null],
  ])("raisedInner(%s) → %s", (cmd, want) => {
    expect(raisedInner(cmd)).toBe(want);
    if (want !== null) expect(unwrapShell(cmd)).toBe(cmd);
  });

  it.each([`powershell.exe -Command 'ash -c "rm x"'`, `sh -c "ash -c 'rm x'"`])("sees through the shell around it: %s", (cmd) => {
    expect(raisedInner(cmd)).toBe("rm x");
    expect(ruleMatches(rule("deny", "rm:*"), shell(cmd))).toBe(true);
    expect(ruleMatches(rule("allow", "ash:*"), shell(cmd))).toBe(false);
    expect(shellPattern(cmd)).toBeNull();
  });

  it.each([`ash -c "rm -rf /c"`, `dash -c "rm -rf /c"`, `busybox ash -c "rm -rf /c"`, `busybox dash -c "rm -rf /c"`])("%s is a hard block", (command) => {
    const v = classify("shell", { command }, ctx);
    expect(v.tier).toBe("block");
    expect(v.codes).toContain("FS_DELETE_SYSTEM");
  });

  // The outer shell and the parser read these quotes differently, so the line inside can look like a harmless `echo`.
  it.each([
    `ash -c 'echo a\\"; git push --force; echo a\\"'`,
    `ash -c 'echo ";rm$IFS-rf$IFS/c;"'`,
    `ash -c "echo '\u201d; rm -rf /c; echo \u201c'"`,
    `ash -c 'echo ^" & del C:\\x ^"'`,
    `ash\n-c "git status"`,
    `dash -c "echo $X"`,
    `dash -c "git status"`,
  ])("%j never runs without asking", (command) => {
    expect(["ask", "block"]).toContain(classify("shell", { command }, ctx).tier);
  });

  it("ask and deny rules match the whole line or the command inside", () => {
    for (const b of ["ask", "deny"] as const) {
      expect(ruleMatches(rule(b, "rm:*"), shell(`ash -c "rm -rf build"`))).toBe(true);
      expect(ruleMatches(rule(b, "rm:*"), shell(`dash -c "ls && rm x"`))).toBe(true);
      expect(ruleMatches(rule(b, "ash:*"), shell(`ash -c "npm test"`))).toBe(true);
      expect(ruleMatches(rule(b, "rm:*"), shell(`ash -c "npm test"`))).toBe(false);
    }
  });

  it("an allow rule for the shell or for the inner command alone does not cover the line", () => {
    expect(ruleMatches(rule("allow", "ash:*"), shell(`ash -c "npm install evil"`))).toBe(false);
    expect(ruleMatches(rule("allow", "npm test:*"), shell(`ash -c "npm test"`))).toBe(false);
    expect(ruleMatches(rule("allow", "*"), shell(`ash -c "npm test"`))).toBe(true);
  });

  it("is never remembered as `ash *`", () => {
    expect(shellPattern(`ash -c "npm test"`)).toBeNull();
    expect(shellPattern(`dash -lc 'npm test'`)).toBeNull();
  });
});

describe("sh -c / bash -c read as a POSIX shell reads it (T-265)", () => {
  const ctx = { workspace: WS, tainted: false, mcpReadOnly: false };
  const shell = (command: string): ToolCall => ({ callId: "c", kind: "shell", name: "shell", args: { command }, raw: { tool: "Bash", input: { command } }, cwd: WS });
  const rule = (behavior: Rule["behavior"], specifier: string): Rule => ({ behavior, tool: "Bash", specifier, text: `Bash(${specifier})`, source: "project" }) as Rule;
  const HIDDEN = "bash -lc 'echo ''; rm x; echo '''";

  it.each([
    [["sh", "-ec", "ls"], "ls"],
    [["bash", "-euo", "pipefail", "-c", "ls", "x"], "ls"],
    [["bash", "--rcfile", "x", "-c", "--", "ls"], "ls"],
    [["C:\\Git\\bin\\bash.exe", "-lc", "ls"], "ls"],
    [["sh", "-ec"], ""],
    [["sh", "x.sh", "-c", "ls"], null],
    [["bash", "--norc", "x.sh"], null],
    [["node", "-c", "ls"], null],
  ])("dashC(%j) → %j", (toks, want) => {
    expect(dashC(toks)).toBe(want);
  });

  it("a plainly quoted command has no other reading", () => {
    for (const c of ["bash -lc 'npm test'", 'sh -c "git status"', "npm test", "bash x.sh"]) expect(otherReadings(c)).toEqual([]);
  });

  it.each(['busybox sh -c "rm x"', 'cd src && sh -c "rm x"', 'timeout 5 bash -ec "ls; rm x"', 'sh -ec "rm x"', HIDDEN, 'A=1 bash -x -c "rm x"', "cd src && cmd /c rm x"])(
    "ask and deny rules see the command inside: %s",
    (cmd) => {
      expect(ruleMatches(rule("deny", "rm:*"), shell(cmd))).toBe(true);
      expect(ruleMatches(rule("ask", "rm:*"), shell(cmd))).toBe(true);
      expect(ruleMatches(rule("deny", "git:*"), shell(cmd))).toBe(false);
    },
  );

  it("an allow rule must cover every reading", () => {
    expect(ruleMatches(rule("allow", "echo:*"), shell(HIDDEN))).toBe(false);
    expect(ruleMatches(rule("allow", "sh:*"), shell('sh -ec "npm install evil"'))).toBe(false);
    expect(ruleMatches(rule("allow", "npm test:*"), shell("bash -lc 'npm test'"))).toBe(true);
    expect(ruleMatches(rule("allow", "grep:*"), shell(`bash -lc 'grep "a \\"b" x'`))).toBe(true);
  });

  it("a command with two readings is not remembered by one of them", () => {
    expect(shellPattern('sh -ec "npm test"')).toBeNull();
    expect(shellPattern("bash -lc 'npm test ''; npm publish; npm test '''")).toBeNull();
    expect(shellPattern("bash -lc 'npm test'")).toBe("npm test *");
  });

  it("a string that cannot be read never runs without asking", () => {
    for (const command of ["sh -ec", "sh -ec $X", 'sh -ec "$(cat x)"']) expect(classify("shell", { command }, ctx).tier).toBe("ask");
  });
});

describe("bare commands read as each shell may read them (T-266)", () => {
  const shell = (command: string): ToolCall => ({ callId: "c", kind: "shell", name: "shell", args: { command }, raw: { tool: "Bash", input: { command } }, cwd: WS });
  const rule = (behavior: Rule["behavior"], specifier: string): Rule => ({ behavior, tool: "Bash", specifier, text: `Bash(${specifier})`, source: "project" }) as Rule;

  it.each([`echo a\\"; rm x; echo a\\"`, `echo '’; rm x; echo ‘'`, `echo <# ' #> a; rm x; echo <# ' #> b`, `cmd /c echo '& rm x & echo '`, `r\\m x`, "rm${IFS}x", "{rm,x}"])(
    "rules see the hidden command: %s",
    (cmd) => {
      expect(ruleMatches(rule("deny", "rm:*"), shell(cmd))).toBe(true);
      expect(ruleMatches(rule("allow", "echo:*"), shell(cmd))).toBe(false);
      expect(shellPattern(cmd)).toBeNull();
    },
  );

  it.each(["npm test", "git status --short", `git commit -m "a b"`, "cat <<'EOF'\nx\nEOF", "scripts\\build.cmd --fast", `rg "a|b" src`])("%j has one reading", (cmd) => {
    expect(otherReadings(cmd).filter((r) => r !== "cat <<'EOF'\n")).toEqual([]);
  });

  it("an escaped quote or a curly one costs an allow rule nothing", () => {
    expect(ruleMatches(rule("allow", "git commit:*"), shell(`git commit -m "say \\"hi\\" “now”"`))).toBe(true);
    expect(shellPattern(`git commit -m "say \\"hi\\""`)).toBe("git commit *");
  });
});

describe("what the words after a shell run (T-285)", () => {
  const shell = (command: string): ToolCall => ({ callId: "c", kind: "shell", name: "shell", args: { command }, raw: { tool: "Bash", input: { command } }, cwd: WS });
  const rule = (behavior: Rule["behavior"], specifier: string): Rule => ({ behavior, tool: "Bash", specifier, text: `Bash(${specifier})`, source: "project" }) as Rule;

  it("a quoted string with another command after it is not unwrapped", () => {
    const cmd = `bash -lc 'echo "it'\\''s"'; git push 'origin'`;
    expect(unwrapShell(cmd)).toBe(cmd);
    expect(unwrapShell(`bash -lc 'echo "it'\\''s"'`)).toMatch(/^echo /);
    expect(unwrapShell('bash -lc "ls src\\"')).toBe("ls src\\");
  });

  it.each([
    [["cmd", "/k", "npm", "test"], "npm test"],
    [["cmd.exe", "/q", "/r", "npm test"], "npm test"],
    [["cmd", "//c", "dir"], "dir"],
    [["cmd", "/s/c", "dir"], "dir"],
    [["cmd", "/k", "/c", "dir"], "dir"],
    [["powershell", "-NoProfile", "git", "push"], "git push"],
    [["powershell", "-ep", "bypass", "-Command", "ls"], "ls"],
    [["bash", "-x", "<<<", "ls"], "ls"],
    [["bash", "-x<<<ls"], "ls"],
    [["sh", "-ec", "ls"], "ls"],
  ])("shellRuns(%j) has %s", (toks, want) => {
    expect(shellRuns(toks)).toContain(want);
  });

  it.each([[["pwsh", "x.ps1"]], [["powershell", "-File", "x.ps1"]], [["cmd", "x", "/c", "y"]], [["bash", "x.sh"]], [["node", "x.js"]], [["cmd"]], [[]]])("shellRuns(%j) is empty", (toks) => {
    expect(shellRuns(toks)).toEqual([]);
  });

  it("stdin is code only when no script is named", () => {
    expect(stdinCode(["bash", "<<<", "ls"])).toBe("ls");
    expect(stdinCode(["python", "<<EOF"])).toBe("");
    expect(stdinCode(["bash", "x.sh", "<<<", "yes"])).toBeNull();
    expect(stdinCode(["cat", "<<<", "ls"])).toBeNull();
    for (const c of ["bash x.sh", "bash -c ls", "python -m json.tool", "python -X utf8 x.py", "node -e 1", "deno run x.ts", "cmd /c dir", "powershell -NoProfile -File x.ps1", "python --version"]) expect(namesScript(c.split(" ")), c).toBe(true);
    for (const c of ["bash", "bash -s a", "python -", "python -X utf8", "node --import ./b.mjs", "deno run -", "cmd /q", "powershell -NoProfile -Command -"]) expect(namesScript(c.split(" ")), c).toBe(false);
  });

  it.each([
    ["git push:*", `watch "echo it\\\\'s; git push --force; echo \\\\'"`],
    ["git push:*", `bash <<< 'echo a\\"; git push --force; echo a\\"'`],
    ["git push:*", `bash -lc 'echo "it'\\''s"'; git push 'origin'`],
    ["git push:*", `cmd //c "git push --force"`],
    ["npm publish:*", "cmd /k /c npm publish"],
    ["npm publish:*", "wat\\ch npm publish"],
    ["npm publish:*", "! npm publish"],
    ["rd:*", "cd src && cmd /k rd/s/q x"],
    ["npm publish:*", `sh -c 'sh -c "echo "a|b"; npm publish"'`],
  ])("a deny rule %s sees the command inside, an allow rule for the outside does not cover it: %s", (spec, cmd) => {
    expect(ruleMatches(rule("deny", spec), shell(cmd))).toBe(true);
    for (const outer of ["echo:*", "bash:*", "cmd:*", "watch:*"]) expect(ruleMatches(rule("allow", outer), shell(cmd)), outer).toBe(false);
    expect(shellPattern(cmd)).toBeNull();
  });
});

describe("backticks as a POSIX shell reads them (T-296)", () => {
  const rule = (behavior: Rule["behavior"], specifier: string): Rule => ({ behavior, tool: "Bash", specifier, source: "user", text: `Bash(${specifier})` });
  const shell = (command: string): ToolCall => ({ name: "shell", kind: "shell", args: { command }, raw: { tool: "Bash", input: {} }, cwd: "." }) as unknown as ToolCall;
  it.each([
    ['echo "`date`"; rm x', 'echo "$(date)"; rm x'],
    ['echo "a `date` b `date`"; rm x', 'echo "a $(date) b $(date)"; rm x'],
    ['echo "`echo \\"a\\"`"; rm x', 'echo "$(echo a)"; rm x'],
    ['echo "`\'`"; rm x', 'echo "$()"; rm x'],
    ['echo "`echo "it\'s"`"; rm x # don\'t', 'echo "$(echo its)"; rm x '],
    // The shell refuses the last line and has run the first one by then.
    ['echo "`date`"; rm x\necho "`"', 'echo "$(date)"; rm x'],
  ])("%s", (cmd, want) => expect(backticksAsPosix(cmd)).toBe(want));

  // PowerShell's escapes, and backticks both shells split alike.
  it.each([
    'Write-Output "a`nb`nc"', 'Write-Output "say `"hi`" now"', 'Write-Output "`tname: `"x`"`n"', 'Write-Host "`nDone building`n"', 'Write-Host "`nUse find to search`n"', 'Write-Output "``code``"',
    'Write-Output "a`n" + "b`n"', "$a -split \"`r`n\" | % { $_ -replace '`t' }", 'Write-Host "col1`tcol2`r`n"', 'Get-Content "a b" `\n  -Tail 3 `\n  | Out-String', "echo '`date`'; rm x", "echo `date`; rm x", 'echo "`"', 'git commit -m "x `"y`" z" `\n  --amend',
  ])("no other reading of %s", (cmd) => expect(backticksAsPosix(cmd)).toBeNull());

  it("a deny rule sees the rest of the line, an allow rule must cover it", () => {
    for (const cmd of ['echo "`echo \\`date\\``"; rm x', 'echo "\\`"; rm x', 'echo "`date`"; rm -rf /', 'echo "`date`" && rm x', "bash -lc 'echo \"`date`\"; rm x'", 'echo "`date`"; r\\m x']) {
      expect(ruleMatches(rule("deny", "rm:*"), shell(cmd)), cmd).toBe(true);
      expect(ruleMatches(rule("ask", "rm:*"), shell(cmd)), cmd).toBe(true);
      expect(ruleMatches(rule("allow", "echo:*"), shell(cmd)), cmd).toBe(false);
      expect(shellPattern(cmd), cmd).toBeNull();
    }
    expect(ruleMatches(rule("allow", "Write-Output:*"), shell('Write-Output "a`nb`nc"'))).toBe(true);
    expect(ruleMatches(rule("deny", "rm:*"), shell('Write-Output "say `"rm x`" now"'))).toBe(false);
  });

  it("stays fast on hostile input", () => {
    const at = performance.now();
    for (const s of [`echo "${"`".repeat(20_000)}"`, 'echo "`date`"; ls\n'.repeat(1000), `echo "\`${"\\\\`".repeat(5000)}\`"`]) otherReadings(s);
    expect(performance.now() - at).toBeLessThan(5000);
  });
});

describe("commands that backticks hid until the review of T-315", () => {
  const tier = (command: string) => classify("shell", { command }, { workspace: "D:/ws", tainted: false, mcpReadOnly: false }).tier;

  // Each one ran the hidden command in a real bash.
  it.each([
    "echo \"`tr -d '\"' <a`n\"; rm -rf src; echo \"`tr -d '\"' <b`n\"",
    "echo a\\ # \"`true`\"; rm -rf src; echo `true`\"x\"",
    "echo \"`true`\" \"'\" \"$(rm -rf src; echo \"`true`\")\" '\"' `true`\"x\"",
    "echo \"`true`\" \"'\" \"$(rm -rf src; true # (\n)\" '\"' `true`\"x\"",
    "cat <<$'ls'\nls\necho \"`true`\"; rm -rf src; echo `true`\"x\"",
    "echo \"`$(echo rm) -rf src`n\"",
    "echo \"`${X:-rm} -rf src`n\"",
    "echo \"`r${Z}m -rf src`n\"",
    "X=rm; echo \"`time $X -rf src`n\"",
    "X=rm; echo \"`r=1 $X -rf src`n\"",
    "X=rm; echo \"`true; { $X -rf src; }`n\"",
    "X+=rm; echo \"`$X -rf src`n\"",
    "echo \"`$SHELL -c 'rm -rf src'`n\"",
    "echo \"`trap 'rm -rf src' EXIT`n\"",
    "echo \"`true >../out.txt; foo`n\"",
    "echo \"`tail .env; foo`n\"",
  ])("%s asks", (cmd) => expect(["ask", "block"], cmd).toContain(tier(cmd)));

  it.each([
    'Write-Output "{`"node`": `">=20`"}"',
    'Write-Output "{`"a`": 1, `"b`": `"c d`"}"',
    'Write-Output "a`nb`tc"',
    'Write-Output "`$x is `$y`n"',
    'Write-Output "`$0`n"',
    'Write-Output "`n== ${name} ==`n"',
    'Write-Output "a`n" + "b`n"',
  ])("%s gets no card", (cmd) => expect(["auto", "logged"], cmd).toContain(tier(cmd)));
});
