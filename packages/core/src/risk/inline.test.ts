// Code on an interpreter's command line (T-289).
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { classify } from "./classify.js";
import { parse } from "./command.js";
import { inlineCode } from "./inline.js";

const ws = mkdtempSync(path.join(os.tmpdir(), "inline-"));
const judge = (command: string) => classify("shell", { command }, { workspace: ws, tainted: false, mcpReadOnly: false });
const words = (cmd: string) => parse(cmd).segments[0]!.tokens;

describe("code on the command line (T-289)", () => {
  it.each([
    // The forms of the report.
    "perl -ne 'print'", "ruby -ne 'puts $_'", "python -uc 'x'", "node --eval='x'", "deno eval 'x'",
    // Glued, clustered, after options with a value.
    "python -c'x'", "python -Bc'x'", "python -X utf8 -uc 'x'", "python -W ignore -Ic 'x'", "python --check-hash-based-pycs never -uc x", "python3 -Sc x", "py -3 -uc 'x'", "py -3.11 -uc x", "py -V:3.11 -uc x",
    "python -m timeit 'x'", "python -mtimeit 'x'", "python -um timeit 'x'", "python -m cProfile -m timeit 'x'", "python -m runpy timeit 'x'", "python -m trace --count --module timeit 'x'", "python -m pdb '-cp 1' a.py",
    "perl -E 'say 1'", "perl -lane 'print'", "perl -0777ne 'x'", "perl -l012ne x", "perl -de1", "perl -we 'x'", "perl -I lib -ne 'x'", "perl -Ilib -ne 'x'", "perl -i.bak -ne x",
    "perl '-Mstrict;x()' a.pl", "perl '-d:Peek;x()' a.pl", "perl '-F/x/);x();(/' a.pl", "perl '-i.bak -ne' x",
    "ruby -e 'x'", "ruby -lane 'x'", "ruby -0777ne x", "ruby -W0e x", "ruby -We x", "ruby -Kue x", "ruby -rset -ne x", "ruby -r set -ne x", "ruby --encoding utf-8 -ne x",
    "node -pe 'x'", "node --print 'x'", "node --print=x", "node --import=data:text/javascript,x a.mjs", "node --import data:text/javascript,x a.mjs", "node '--import= DATA:text/javascript,x' a.mjs", "node --unknown value --eval=x", "node -r ./a.js --eval=x", "node --max-old-space-size=4096 --eval=x",
    "bun -e x", "bun -be x", "bun -ex", "bun --eval=x", "bun --print x", "bun -r ./a.ts --eval=x", "bun exec 'x'", "bun --silent exec 'x'", "bun --cwd sub exec 'x'", "bun data:text/javascript,x", "bun repl -e x",
    "deno --quiet eval x", "deno --config deno.json eval x", "deno eval -p x", "deno repl --eval=x", "deno run data:text/javascript,x",
    // Replacing text is code too, in every spelling (the user's decision of 2026-12-23).
    "perl -pe 's/a/b/' f", "perl -i -pe 's/a/b/' f", "perl -i.bak -pe 's/a/b/g' src/a.ts", "perl -pi -e 's/a/b/' f", "perl -0777 -i -pe 's/a/b/' f", 'perl -i -pe "s/a/b/" f', "cat f | perl -pe 's/a/b/'", "timeout 5 perl -i -pe 's/a/b/' f", "bash -lc \"perl -i -pe 's/a/b/' f\"", "powershell -Command 'perl -i -pe ''s/a/b/'' f'", "ruby -i -pe 'sub(1, 2)' f",
    // PowerShell makes two words of `a,-cx` and of `,-cx`.
    "python -W ignore ,'-cx'", "python -W ignore,'-cx' a.py", "node --title a,--eval=x", "perl -I a,-ex",
    // Words that are not what the interpreter gets: variables, `$'…'`, a backslash, a PowerShell array, a glob that a file named `-c` fits.
    "python $X 'x'", "python ${X:--uc} x", "python $'-uc' x", 'python $"-uc" x', 'node "$X"', "python @a", "python -W$X a.py", "python -W $X a.py", "python ?uc x", "python *c x", "python \\-uc x", "node --ev\\al=x", "deno $X x", "deno run $X", "bun $X", "python -m $X y",
    // A program that bun starts.
    "bun run python -uc x", "bun run node --eval=x", "bun x node --eval=x", "bun run --silent perl -ne x",
    "bun run bash -lc x", "bun run env node --eval=x", "bun run timeout 5 node --eval=x", "bun run bun -e x",
    "python -? x", "python -* x", "python -m cProfile -m pdb '-cx' a.py", "python -m runpy pdb '-cx'", "deno serve data:text/javascript,x", "deno test --preload=data:text/javascript,x",
    "node --no-warnings inspect --eval=x", "node_modules/.bin/tsx watch --eval=x a.ts",
    // Bash joins the lines; PowerShell splits at blanks that are none elsewhere.
    "node --\\\neval=x", 'node "--ev\\\nal=x"', "python -Wignore\u00a0-uc x", "python -Wignore\u000b-uc x", "node --title=a\u2003--eval=x",
    "node inspect --eval=x", "node --import=\u0001data:text/javascript,x a.mjs", "python -m IPython --command=x", "python -m IPython -cx",
    "perl -lXe x", "ruby -WX dir -ne x", `perl '-F",",system"x"' a.pl`, "perl '-F\",\",print`x`' a.pl",
    // A version in the name.
    "python3.11 -c x", "python3.11 -uc x", "perl5.36.0 -ne x", "ruby3.2 -ne x", "nodejs --eval=x",
    // A runner of the project: its path makes it a script otherwise.
    "node_modules/.bin/tsx -e x", "./node_modules/.bin/ts-node -pe x", "tsx --eval=x", "node_modules/.bin/ts-node -Te x", "node_modules/.bin/ts-node -r a -Tpe x", "ts-node -P t.json --eval=x",
  ])("asks for %s", (cmd) => {
    const v = judge(cmd);
    expect(v.codes).toContain("INLINE_CODE");
    expect(v.tier).toBe("ask");
    expect(v.neverRemember()).toBe(true);
  });

  it.each([
    "python calc.py", "python -u calc.py", "python -X utf8 calc.py", "python -W error calc.py", "python -Werror calc.py", "python calc.py -uc", "python -m json.tool a.json", "python -m pytest -k timeit", "python -m cProfile calc.py", "python -mjson.tool a.json", "py -3 calc.py", "py -3.11 calc.py",
    "node scripts/check.mjs", "node --test *.test.js", "node --test **/*.test.js", "node a.mjs --icon=data:image/png,x", "node x.mjs $ARG", "python -u calc.py $ARG", "python $PWD/calc.py", "python .\\src\\a.py", "node_modules/.bin/ts-node --esm a.ts --print", "node_modules/.bin/tsx x.ts --print", "node_modules/.bin/vitest -e x", "node scripts/check.mjs --print", "node scripts/check.mjs --eval=x", "node --test", "node --test --watch", "node --max-old-space-size=4096 scripts/check.mjs", "node --experimental-strip-types x.ts", "node -r ./a.js x.js --print", "node --enable-source-maps dist/cli.js --print",
    "perl x.pl", "perl -w x.pl", "perl -Ilib x.pl", "perl -I lib x.pl", "perl -MData::Dumper x.pl", "perl -Mv5.36 x.pl", "perl -M5.010 x.pl", "perl -F: x.pl", "perl -F, x.pl", "perl '-F\\t' x.pl", "perl -0x1F x.pl", "perl -Mlib=./lib x.pl", "node_modules/.bin/ts-node -P t.json x.ts -e", "perl -MList::Util=sum,max x.pl", "perl -d:NYTProf x.pl", "perl -T x.pl -ne", "perl -c x.pl.txt x", "perl -pie 's/a/b/' -ne f",
    "ruby x.rb", "ruby -Itest x.rb", "ruby -rset x.rb", "ruby -r set x.rb", "ruby -W0 x.rb", "ruby -W:no-deprecated x.rb", "ruby -Eutf-8 x.rb", "ruby --enable frozen-string-literal x.rb", "ruby x.rb -ne",
    "bun run dev", "bun run build --url=data:x", "bun run dev --eval=x", "bun x.ts", "bun x.ts --print", "bun test", "bun run x.ts --eval=1", "bun --watch x.ts --print",
    "deno run x.ts", "deno run -A x.ts $ARG", "deno run --allow-read x.ts $ARG", "bun run --filter '@app/*' build", "bun run start", "bun run watch", "bun run format", "bun x @scope/tool", "deno test", "deno task eval", "deno run eval", "deno run --allow-read x.ts --eval=1", "deno fmt",
  ])("does not see code in %s", (cmd) => {
    expect(inlineCode(words(cmd))).toBe(false);
    // `perl -c` (check the syntax) asked before: `-c` alone counts for every interpreter.
    expect(judge(cmd).codes.includes("INLINE_CODE")).toBe(cmd.startsWith("perl -c"));
  });
});

describe("variables that are code to perl (T-289)", () => {
  it.each([
    "PERL5OPT='-Mstrict;x()' perl a.pl", "PERL5OPT+=-Mx perl a.pl", "env PERL5OPT=-Mx perl a.pl", "PERL5OPT='-Mstrict;x()' bash -lc 'perl a.pl'",
    "$env:PERL5OPT='-Mstrict;x()'; perl a.pl", "$env:PERL5OPT+='-Mx'; perl a.pl", "${env:PERL5OPT}='-Mx'; perl a.pl",
    "[string]$env:PERL5OPT='-Mx'; perl a.pl", "$x=[string]$env:PERL5OPT='-Mx'; perl a.pl", "$p='env:PERL5OPT'; Set-Content $p '-Mx'; perl a.pl", "BUN_OPTIONS=--eval=x bun a.ts", "Set-Content function:ls 'x'; ls", "Set-Content alias:ls x; ls",
    "$env:PERL5OPT,$x='-Mx','b'; perl a.pl", "$x='PERL5OPT'; Set-Content env:$x '-Mx'; perl a.pl", "Set-Content env:.\\PERL5OPT '-Mx'; perl a.pl", "Set-Content Function::rg 'x'; rg y", "Set-Content Alias::ls x; ls",
    "Set-Content env:PERL5OPT '-Mx'; perl a.pl", "New-Item -Path:env:PERL5OPT -Value '-Mx'; perl a.pl", "New-Item Environment::PERL5OPT -Value '-Mx'; perl a.pl", "cd env:; Set-Content PERL5OPT '-Mx'; perl a.pl",
  ])("asks for %s", (cmd) => {
    expect(judge(cmd).tier).toBe("ask");
    expect(judge(cmd).neverRemember()).toBe(true);
  });

  it("other variables and words stay as they were", () => {
    for (const cmd of ["$env:NODE_ENV='test'; npm test", "CI=1 npm test", "echo env:x > a.txt", "cp a env.ts", "Set-Content ci.yml 'env: production'", "$x='a'; npm test"]) expect(judge(cmd).tier, cmd).toBe("logged");
  });
});

describe("a brace after an option", () => {
  it("is not seen through", () => {
    expect(judge("node --ev{al=x,al=y}")).toMatchObject({ tier: "ask" });
    expect(judge("node --ev{al=x,al=y}").codes).toContain("UNPARSED");
  });
});

describe("speed", () => {
  it("reads long words in no time", () => {
    const n = 20_000;
    for (const cmd of [`perl -${"0".repeat(n)}x`, `perl -${"lw0".repeat(n)}x`, `perl -M${"a:".repeat(n)}! x.pl`, `python -${"u".repeat(n)}`, `node ${"--a b ".repeat(n)}`, `deno ${"--a b ".repeat(n)}`, `deno ${"--a run ".repeat(n)}`, `bun run ${"--a node ".repeat(n)}`, `bun ${"run --a bun ".repeat(n)}`, `bun ${"--a exe ".repeat(n)}`, `python -m ${"timei ".repeat(n)}`, `X=${"$env:a".repeat(n)} a`, `perl -F${"\\\\t:".repeat(n)}! x.pl`, `git ${"--no-a ".repeat(n)}`]) {
      const at = performance.now();
      judge(cmd);
      expect(performance.now() - at, cmd.slice(0, 30)).toBeLessThan(3000);
    }
  }, 30_000);
});
