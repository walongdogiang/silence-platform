// Commands that only read by their name but may do more (T-341): each asks. Everyday reading keeps running by itself.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { commandCall } from "../backends/codex/toolMap.js";
import { shellOf } from "../permissions/rules.js";
import { classify, type RiskCtx } from "./classify.js";
import { powershellWords, programWords } from "./reads.js";

const ws = path.join(realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "reads-"))), "ws");
mkdirSync(path.join(ws, "src"), { recursive: true });
const up = path.dirname(ws).replace(/\\/g, "/");
type Sent = RiskCtx["shell"];
const judge = (command: string, shell?: Sent, more: Partial<RiskCtx> = {}) => classify("shell", { command }, { workspace: ws, tainted: false, mcpReadOnly: false, shell, ...more });
const PS_EXE = '"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"';

/** Every shell that may get the line; a line of one shell only says which. */
const asks = (lines: string[], shells: Sent[] = [undefined, "powershell"]) => {
  for (const shell of shells) for (const l of lines) expect(judge(l, shell).tier, `${shell}: ${l}`).toMatch(/^(?:ask|block)$/);
};
const runs = (lines: string[], shells: Sent[] = [undefined, "powershell"]) => {
  for (const shell of shells) for (const l of lines) expect(`${judge(l, shell).tier} ${judge(l, shell).codes}`, `${shell}: ${l}`).toMatch(/^auto /);
};

describe("a reading command that runs something", () => {
  it("asks for a command or a method in an assignment", () => {
    asks([
      "$x=iex (Get-Content -Raw a.ps1)",
      "$x = iex (Get-Content -Raw a.ps1)",
      "[string]$x=iex 'a'",
      "$x=$y=iex 'a'",
      "$x=.\\a.ps1",
      "Get-Item a.md | Where-Object {$x=$_.Delete()}",
      "$i=gi a.md; $i.IsReadOnly=$true",
      "$alias:cat='iex'; cat 'python a.py'",
      "$function:cat=$x",
      "echo $i.Delete()",
      "Get-Item a.md | ForEach-Object Delete",
      "Get-Item a.md | % -MemberName Delete",
    ]);
  });

  it("asks when PowerShell hands the program other words than those that stand there", () => {
    asks(["rg -e 'a b\\' ' --pre=python -e open ' 'q r\\' src", "powershell -Command 'rg \"x;python a.py;\" src'", "powershell -Command rg 'x;python a.py;' src"]);
  });

  it("asks when the shell around it runs a part of the line", () => {
    asks(['bash -lc "rg \'$(python a.py >&2)\' src"', 'bash -lc "rg \'`python a.py`\' src"'], [undefined, "powershell", "posix"]);
  });

  it("asks for a script with the name of a shell or a reader", () => {
    asks(['./bash -lc "cat src/a.md"', "timeout 5 ./bash -c 'cat a'", "cat.bat x", "./cat x", "powershell -Command './bash -lc \"cat x\"'"]);
    asks([`${ws.replace(/\\/g, "/")}/bash -lc "cat src/a.md"`], ["posix"]);
  });

  it("asks when a wildcard or a variable may become an option", () => {
    mkdirSync(path.join(ws, "dash"), { recursive: true });
    const wild = ["rg x * src", "rg x *.ts", "sort * src", "find * -name x", "git diff *", "wc -l *"];
    runs(wild, [undefined, "posix"]);
    asks(["rg a > out.txt; rg x *"], [undefined, "posix"]);
    writeFileSync(path.join(ws, "--pre=python"), "");
    asks([...wild, 'rg x "--p"* src', "rg x '--p'* src", 'rg x -"-p"* src', "rg x $'-'* src", "rg x -$''* src", "rg x $'\\x2d'* src"], [undefined, "posix"]);
    rmSync(path.join(ws, "--pre=python"));
    asks(["rg x (gc args.txt)"]);
    asks(["X=--pre=./x.sh; rg $X foo", "rg x --p${y}re=python src", "find . -name a -del${y}ete", "find . -name a -d${y:-elete}", "y=-pre=python; rg x -$y src"], [undefined, "posix"]);
    asks(["rg x --p${y}re=python src", "[string]$x='re=python'; rg x --p$x src", "$env:x='re=python'; rg x --p$env:x src", "echo '-pre=python' -ov x; rg x -$x src"]);
  });

  it("asks when PowerShell may read quotes as text", () => {
    asks(["echo --% ' \nRemove-Item a.md #'", "echo a.md --% ' | Remove-Item #'"]);
  });

  it("asks when bash may run the text of a variable", () => {
    asks(["x='$(rm a.md)'; echo ${x@P}", "x='a[$(rm a.md)]'; echo $[x]", "echo ${b[x]}", "echo ${!x}", "echo ${y:x}", "echo ${x:-$(rm a.md)}", "echo a${x:-`rm a.md`}", "a[x]=1"], [undefined, "posix"]);
    runs(["echo ${arr[@]} ${#arr[@]} ${arr[0]} ${x:-none} ${x:0:5} ${x%.ts}"], ["posix"]);
  });

  it("asks when a setting changes what a later command runs or reads", () => {
    asks([
      "$env:PATH='bin'; rg x",
      '$env:PSModulePath="$pwd\\mods"; Select-String x list.txt',
      "$global:PSDefaultParameterValues=@{'Get-Content:Path'='x'}; cat",
      "(Get-Item a.md).IsReadOnly=$true",
      "(Get-Item a.md).LastWriteTime='2001-01-01'",
    ]);
  });
});

describe("a reading command that reads what its words do not show", () => {
  it("asks when the paths come from a file, a pipe or a variable", () => {
    asks([
      "Get-Item src | Select-Object -ExpandProperty PSParentPath | Get-Item | Get-ChildItem | Get-Content",
      "Get-Content list.txt | Get-Item | Get-Content",
      "gc list.txt | ForEach-Object { gc $_ }",
      "gc (gc list.txt)",
      "$x=(gc list.txt); gc $x",
      "wc '--files0-from=list'",
      "sort --files0-from=list",
      "find -files0-from list",
      "findstr x '/F:list'",
      "findstr /s/f:list x",
      "ls $USERPROFILE",
    ]);
    asks(["wc --files0-from=list", 'cat "$X"', "ls ${HOME}"], ["posix"]);
    // Git's programs take `@name` for a list when the file is there.
    runs(["grep FAKE '@list' src/f"]);
    writeFileSync(path.join(ws, "list"), "x");
    asks(["grep FAKE '@list' src/f"]);
    rmSync(path.join(ws, "list"));
  });

  it("asks when a variable stands in a path", () => {
    asks(["cat .$y./s.txt", 'cat ".${y}./s.txt"', "cat ./${y:-../s.txt}", "p=.; cat src/$p$p/$p$p/s.txt", "M=a cat $M", "M=a | cat $M", "cat $M; M=a", "M=a; M=$(cat list); cat $M", "M='a ../b'; cat $M"], [undefined, "posix"]);
    asks([
      'Get-Content ".$y.\\s.txt"',
      "Get-Content list.txt | ForEach-Object { Get-Content .\\$_ }",
      "$p='.'+'.\\..'; Get-Content src\\$p\\s.txt",
      "Get-Item a.md | ForEach-Object { $_='.'+'.\\s.txt'; Get-Content $_ }",
      ...["$p=(gc l)", "[string]$p=(gc l)", "$script:p=(gc l)", "$x=$p=(gc l)", "$x,$p=1,(gc l)", "gc l -ov p", "gc l -ov:p", "gc l -pv 'p'"].map((set) => `$p='a'; ${set}; gc $p`),
    ]);
  });

  it("asks when what comes through the pipe is no list of files", () => {
    asks([
      "git ls-files | rg . list.txt | Get-Item | Get-Content",
      "git ls-files | tail list.txt | ForEach-Object { Get-Content $_ }",
      "rg -N -e -l list-l.txt | Get-Item | Get-Content",
      "rg -N -- -l list-l.txt | Get-Item | Get-Content",
      "grep -hel list-l.txt | Get-Item | Get-Content",
      "git diff --name-only -p --output-indicator-new=' ' | Get-Item",
      "Get-Item a.md | ForEach-Object { Get-Content b.json | ConvertFrom-Json | Format-Table { Get-Content $_.Name } }",
      "echo '..\\*' | Resolve-Path",
    ]);
  });

  it("asks for the folder that bash goes to without a name", () => {
    asks(["cd; cat s.txt", "cd --; cat s.txt", "cd -; cat s.txt"], [undefined, "posix"]);
    runs(["cd; ls"], ["powershell"]);
  });

  it("asks for a path outside that is glued, split or in braces", () => {
    asks(["rg FAKE -A1../out", "grep -5f../x list f", `grep FAKE '{${up},zz}' f`, `rg x "${up}"'/ws'`, `rg x "${up.replace(/\//g, "\\")}"'\\ws'`]);
  });

  it("asks for a path on another drive of PowerShell", () => {
    asks([`cat 'FileSystem::${up}/a.txt'`, `cat 'Microsoft.PowerShell.Core\\FileSystem::${up}/a.txt'`, "Get-ChildItem 'HKCU:/Environment'", "ls Env:", "echo ${env:USERPROFILE}"]);
    for (const o of ["-Path", "-Pa", "-LiteralPath", "-Lit", "-PSPath"]) asks([`Select-String ${o} 'FileSystem::..\\s.txt' FAKE`, `Select-String FAKE ${o} 'FileSystem::..\\s.txt'`]);
    asks(["Select-String FAKE 'FileSystem::..\\s.txt'", "Select-String -Pattern FAKE 'FileSystem::..\\s.txt'", "Get-Content @'\n..\\s.txt\n'@"]);
  });
});

describe("an exception that does not hold", () => {
  it("asks in bash", () => {
    asks([
      `find . -maxdepth 1 -name a.md -del\${null}ete`,
      `rg x --p\${null}re=python src`,
      `cat .$null./s.txt`,
      `true=.; cat .$true/s.txt`,
      `null=.$y./s.txt; cat $null`,
      `PWD=.; cat src/.$PWD/.$PWD/s.txt`,
      `uniq src/a.py ./--pre=python; rg x *`,
      `sort a -o ./--pre=x; rg x *`,
      `git diff --output=--pre=python; rg x *`,
      `cd da*; rg x *`,
      `CDPATH=dash; cd src; rg x *`,
      `uniq uq/*`,
      `y='$(rm a.md)'; echo x"'"\${y@P}"'"`,
      `y='a[$(rm a.md)]'; echo \${@:y}`,
      `y='a[$(rm a.md)]'; echo \${*:y}`,
      `b=1; echo \${b[0]:y}`,
      `echo $'\\''\${y@P}`,
    ], ["posix"]);
  });
  it("asks in PowerShell", () => {
    asks([
      `rg x --p\${null}re=python src`,
      `Get-Content ".$null.\\s.txt"`,
      `$pwd=(Get-Content list.txt); Get-Content $pwd`,
      `Get-Content list.txt -ov pwd; Get-Content ./$pwd`,
      `Get-Content list.txt -ov pwd; Get-Content $pwd`,
      `$h=@(Get-Content args.txt); rg x @h src`,
      `$h=@(Get-Content list.txt); Get-Content @h`,
      `Select-String FAKE @h`,
      `$h=@{OutVariable='M'}; $M='a'; gc list.txt @h; gc $M`,
      `uniq uq/*`,
      `$M='a.md'; $n='M'; Get-Content list.txt -ov $n; Get-Content $M`,
      `$M='a.md'; $n='M'; Get-Content list.txt -pv $n | ForEach-Object { Get-Content $M }`,
      `$n='_'; Get-Item a.md | ForEach-Object { Get-Content list.txt -ov $n; Get-Content $_ }`,
      `Select-String -Verbose FAKE 'FileSystem::..\\s.txt'`,
      `Select-String -vb FAKE 'FileSystem::..\\s.txt'`,
      `Select-String -Debug FAKE 'FileSystem::..\\s.txt'`,
      `Select-String -CaseSensitive:$true FAKE 'FileSystem::..\\s.txt'`,
      `Get-Item a.md | ForEach-Object Name; ForEach-Object -InputObject (Get-Content list.txt) { Get-Content $_ }`,
      `rg -r -l XX listx.txt | Get-Item | Get-Content`,
      `rg -ir -l XX listx.txt | Get-Item | Get-Content`,
      `rg -L foo list.txt | Get-Item | Get-Content`,
      `find '"s"' list.txt | ForEach-Object { Get-Content $_ }`,
      `find /v '""' list.txt | Get-Item | Get-Content`,
      `$PSHOME='src'; Get-ChildItem $PSHOME -Name`,
      `(Get-Item a.md)."IsReadOnly"=$true`,
      `(Get-Item a.md).'IsReadOnly'=$true`,
      `$n='IsReadOnly'; (Get-Item a.md).$n=$true`,
      `(Get-Item a.md).PSObject.Properties['IsReadOnly'].Value=$true`,
    ], ["powershell"]);
  });
});

describe("text and blocks that a shell runs inside a word", () => {
  it("asks for `${ …; }` of bash 5.3", () => {
    asks(["echo ${ rm a.md; }", "echo ${| rm a.md; }", 'echo "${ rm a.md; }"', "echo a${ rm a.md; }b", "echo ${\trm a.md; }", "cat < ${ rm a.md; }"], [undefined, "posix"]);
  });

  it("asks for the other names of a variable in PowerShell", () => {
    asks(['Get-Content ".$^.\\s.txt"', 'Get-Content ".$$.\\s.txt"', 'Get-Content ".$ñ.\\s.txt"', 'Get-Content ".$:x.\\s.txt"', "rg x --p$^re=python src"], ["powershell"]);
    runs(['rg "foo$|^bar$" src', 'rg "^\\s*$" src']);
  });

  it("asks when a block, or a second command, gives the path", () => {
    asks([
      "Get-Item a.md | Get-Content -Path { Get-Content list.txt }",
      "Get-Item a.md | Select-String FAKE -Path { Get-Content list.txt }",
      "Get-Item a.md | Test-Path -Path { Get-Content list.txt }",
      "Get-Item a.md | Where-Object { Get-Content list.txt | Get-Item } | Get-Content",
      "Get-Content @(Get-ChildItem a.md; Get-Content list.txt)",
      "Get-Content -Exclude (Get-Item a.md) (Get-Content list.txt)",
      "Get-ChildItem (Get-Item a.md) (Get-Content list.txt)",
    ]);
    runs(["Get-Content (Get-ChildItem src)", "(Get-ChildItem src) | Get-Content", "Get-Content (Get-ChildItem src | Select-Object -First 1)"]);
  });
});

describe("everyday reading", () => {
  const both = [
    "cat src/a.ts",
    "ls -la src",
    "rg foo",
    "rg -n 'foo|bar' src",
    'rg "foo|bar" src',
    "rg -n 'a\\.b' src -g '*.ts'",
    'rg -A3 -B2 "function x" src',
    "rg --files src | sort",
    "grep -rn 'foo' src",
    "grep -n 'a{1,2}' src/a.ts",
    "find . -name '*.ts'",
    "wc -l src/a.ts",
    "head -50 src/a.ts",
    "git status --short",
    "git log --oneline -5",
    "git diff HEAD~1 -- '*.ts'",
    "git show HEAD:src/a.ts",
    "git log --oneline | head -5",
    "sort src/a.txt | uniq -c | sort -rn | head",
    "cd src; ls",
  ];
  it("runs by itself in either shell", () => runs(both, [undefined, "powershell", "posix"]));

  it("runs by itself in PowerShell", () => {
    runs([
      "Get-Content src/a.ts -TotalCount 40",
      "Get-Content -Path src\\a.ts -Raw",
      "Get-ChildItem -Recurse src | Get-Content",
      "Get-ChildItem src -Recurse -File | Select-Object -ExpandProperty FullName",
      "Get-ChildItem src | ForEach-Object { Get-Content $_.FullName }",
      "Get-ChildItem src | ForEach-Object Name",
      "git diff | cat",
      "grep -n '@cli\\|claude' src/a.ts",
      "Get-Item src/a.ts | Select-Object Length, LastWriteTime",
      "Get-Content package.json -Raw | ConvertFrom-Json | Select-Object -ExpandProperty scripts",
      "Get-Content a.log | Select-Object -Last 20",
      "Select-String -Path src/*.ts -Pattern 'foo: bar'",
      'Select-String "error:" src/a.log',
      "Select-String -Path src\\*.ts 'Foo::Bar'",
      "Select-String -Path src/a.ts -Pattern 'http://x', 'foo::bar'",
      "Get-Command node | ForEach-Object Source",
      "$M='a.ts'; Get-Content $M",
      "git ls-files | rg ts | Get-Content",
      "git diff --cached --name-only | ForEach-Object { Get-Content $_ }",
      "Get-Content a.md | ForEach-Object Contains x",
      "$M='a.ts'; grep -in foo $M",
      "Get-ChildItem -Recurse -Include *.ts | ForEach-Object { Get-Content $_.FullName }",
      "$M='src'; Get-ChildItem $M -Include *.ts -Recurse",
      "Get-ChildItem $PWD/src -Recurse:$false",
      'grep -rn "@silence/core" src',
      "rg -l foo src | Get-Content",
      'grep -rn "@media" src',
      "findstr /s /n /i foo src\\*.ts",
      'findstr /c:"abcdef: x" a.txt',
      "Test-Path src/a.ts",
      "$x=1; echo $x",
    ]);
  });

  it("runs by itself in bash", () => {
    runs(['grep -rn "@app.route" src', 'grep -n "ab:$\\|# b" src/a.ts', "git log --oneline | cat", "rg foo src/*.ts", "wc -l src/*.ts", "ls src/*.ts", "cat src/a.ts | grep foo", "git diff | cat", "cd src && M=a.ts; grep -n x $M | head; cat \"$M\"", "rg foo *.ts", "cd src; ls; cd - >/dev/null", "ls -d .*"], ["posix"]);
  });

  it("runs by itself in the shell that Codex starts, whose line no other shell reads before", () => {
    for (const l of [`${PS_EXE} -Command 'rg -n "foo|bar" src'`, `${PS_EXE} -Command 'Get-Content src/a.ts'`, `bash -lc 'rg -n "foo|bar" src'`, `bash -lc "git status"`]) {
      const call = commandCall({ command: l }, ws);
      expect(shellOf(call), l).toBe("direct");
      expect(classify(call.name, call.args, { workspace: ws, tainted: false, mcpReadOnly: false, shell: shellOf(call) }).codes, l).toEqual([l.includes("git") ? "GIT_READ" : "READ_CMD"]);
    }
    asks([`${PS_EXE} -Command '$x=iex (gc a.ps1)'`, `${PS_EXE} -Command 'gc list.txt | gc'`, `bash -lc 'echo ${"$"}{x@P}'`], ["direct"]);
  });
});

describe("what the card says", () => {
  it("still names a write that cannot be followed", () => {
    expect(judge("$c=(gc a.txt); $c.Replace('a','b') | Set-Content $f").codes).toContain("WRITE_UNCLEAR");
  });
});

describe("glob", () => {
  const glob = (pattern: string, more: Record<string, unknown> = {}, ctx: Partial<RiskCtx> = {}) => classify("glob", { pattern, ...more }, { workspace: ws, tainted: false, mcpReadOnly: false, ...ctx }).tier;
  it("asks when the pattern leads out of the workspace", () => {
    for (const p of ["/etc/**", `${up}/**`, "../**", "..", "..\\..\\*", "src/../../x/*", "[.][.]/*", "@(..)/x", "$HOME/x", "file:///C:/x", "*/../../x", "{src,../../x}/**", `{a,${up}}/*`, "~/**"]) expect(glob(p), p).toBe("ask");
    expect(glob("../../*", { path: "src" })).toBe("ask");
    expect(glob("**", { path: ".." })).toBe("ask");
  });
  it("runs by itself inside it", () => {
    for (const p of ["**/*.ts", "src/**/*.{ts,tsx}", `${ws.replace(/\\/g, "/")}/src/**`, `${ws}\\src\\*`, "package.json", ".env*", "**/[slug]/*", "!x/**", "{a,b}/**"]) expect(glob(p), p).toBe("auto");
    expect(glob("../*", { path: "src" })).toBe("auto");
  });
  it("runs by itself in the chat folder", () => {
    const chatDir = path.join(up, "chat");
    mkdirSync(chatDir, { recursive: true });
    expect(glob(`${chatDir}/**`, {}, { chatDir })).toBe("auto");
  });
});

describe("words as Windows PowerShell 5.1 hands them on", () => {
  it("follows its quoting", () => {
    expect(programWords(["a b", "c"])).toEqual(["a b", "c"]);
    expect(programWords(['x "y;z"'])).toEqual(["x y;z"]);
    expect(programWords(["a b\\", "c"])).toEqual(['a b" c']);
    expect(powershellWords({ toks: ["rg", "x", "-A1../out"], raw: ["rg", "x", "-A1../out"], shell: "powershell" })).toEqual(["rg", "x", "-A1", "../out"]);
    expect(powershellWords({ toks: ["rg", "x"], raw: ["rg", "x"], shell: "powershell" })).toBeNull();
    expect(powershellWords({ toks: ["rg", "-A1../out"], raw: ["rg", "-A1../out"], shell: "posix" })).toBeNull();
  });
});

describe("long lines", () => {
  it("are judged fast", () => {
    const many = [
      `rg ${"'a \"b\" ".repeat(3000)}'`,
      `rg ${"\\".repeat(30_000)}" x`,
      `$x=${"$x=".repeat(5000)}1`,
      `cat ${"$a ".repeat(5000)}`,
      `M=a; cat ${"$M ".repeat(5000)}`,
      `M=a; ${"cat $M; ".repeat(1500)}`,
      `gi a | % { ${"gc $_; ".repeat(1500)}}`,
      `cat \${${"a".repeat(30_000)}`,
      `echo ${"${a".repeat(5000)}`,
      `gc a ${"| gc ".repeat(1500)}`,
      `echo ${"{a,b}".repeat(500)} | grep ${"{a,b}".repeat(500)}`,
      `cat ${'"a"'.repeat(8000)}`,
    ];
    for (const l of many) {
      const t = performance.now();
      try {
        judge(l);
      } catch {
        // Too deep to be judged: the caller refuses it.
      }
      expect(performance.now() - t, l.slice(0, 30)).toBeLessThan(5000);
    }
  });
});
