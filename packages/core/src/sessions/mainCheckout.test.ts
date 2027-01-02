// T-435.1: the chat's worktree lies inside the main checkout, which stays off limits. Paths only, nothing is run.
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import os from "node:os";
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
    "npm test", "echo x > a.txt", "cd src && cat ../a.txt", "cd packages/core/src && cat ../../README.md", "(cd src && ls); cat a.txt", "git diff main..HEAD", "git log -1",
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

  it("needs not know where the shell is: not after an earlier command, nor after a `cd` that may have failed", async () => {
    const off = [
      "cd src/a/b; echo x > ../../../a.txt", "cd packages/core/src/sessions; echo x > ../../../../notes.md", "cd a/b/c && cat ../../../x", "cd src\necho x > ../../../a",
      "cd $X && echo x > a.txt", "cd \"$X\"; rm a.txt", "cd $(git rev-parse --git-common-dir)", "git -C $X reset --hard", "cd `cat f`", "Set-Location $env:X; ni a", "cd ~", "cd", "cd */x",
      "awk '/x/{print > \"../../../../src/a\"}' f", "sed -n '/x/w ../../../a' f", "ls .*/.*/.*",
      "cd ..", "cd ../..", "cd ../other", "cd..", "cd src && cd ../..", "pushd ..", "builtin cd ..", "if true; then cd ..; fi", "git -C .. reset --hard", "env -C .. git reset --hard", "env --chdir=.. git reset --hard",
      `cd "${u(path.dirname(own))}"`, `cd "${u(path.dirname(main))}"`, "cp a ../../proj/shop/a", "cat $(git rev-parse --show-toplevel)/../../../a", "cd $(git rev-parse --show-toplevel)/..", "cat `dirname x`/../a", `cd "${u(path.join(path.dirname(main), "other/src"))}" && ls`, `cd "${u(path.join(path.dirname(main), "other"))}" && ls`,
      'docker run --rm -v "$PWD/../../..:/w" alpine rm -rf /w/src', "docker run -v ../../..:/w x", "cd src; curl -o../../../a.txt http://x", "tar xf a.tar -C../..", "x --out:../../../a",
      `env -C ${u(own)}/.. git reset --hard`, `env --chdir=${u(own)}/../.. git reset --hard`, `git -C ${u(own)}/.. reset --hard`, "sudo -D .. git reset --hard",
      "python x.py > ../../../out", "echo x > ../../../../../src/a", "echo x > $PWD/../../../a",
    ];
    for (const c of off) expect([c, await touchesMain(chat(), sh(c))]).toEqual([c, true]);
    const fine = [
      "cat ../a.txt", "cat ../../package.json", "cd src && npm test", "cat ../shop/package.json",
      'cd "$(git rev-parse --show-toplevel)" && npm test', "git -C $(git rev-parse --show-toplevel) status", "cat $(git rev-parse --show-toplevel)/a.txt", "git commit -m 'docs: fix the link to `../README.md`'", "node -e 'const a = require(\"../a\"); console.log(`${a}`)'", "git commit -m \"$(cat <<'EOF'\ndocs: link `../README.md` and $x\nEOF\n)\"",
      `cd "${u(path.join(path.dirname(main), "AppData/Local/Temp/scratch"))}" && node probe.js`, "node -e \"require('../shop/x')\"", `cd "${u(path.resolve("/other/x"))}" && ls`, `cmd /c "cd /d ${own} && npm test"`, "pushd src && ls && popd", "cd -", "popd", "cd packages/core; cat ../../README.md", `cd "${own}"`, `cd "${u(own)}/packages/core/src" && cat ../../README.md`,
      "cd $PWD && ls", "echo $HOME", "grep cd $file", "git commit -m 'cd .. and popd'", "git diff HEAD~3..HEAD", "node -e \"require('../a'); require('../b'); require('../c')\"", "for f in *; do echo $f; done", `ls ${u(path.resolve("/other/x"))}`,
    ];
    for (const c of fine) expect([c, await touchesMain(chat(), sh(c))]).toEqual([c, false]);
    // What lies in `.5ilence` itself is the main checkout's: not to be written from the top of the worktree.
    for (const c of ["echo x > ../../notes.md", "rm ../../notes.md", "mv a.txt ../../", "cd src/[.][.]/..", "cd {..,a}"]) expect([c, await touchesMain(chat(), sh(c))]).toEqual([c, true]);
    for (const c of ["node -e \"const { x } = require('../a'); const { y } = require('../b'); const { z } = require('../c')\"", 'node -e "const o = { ...a, ...b, ...c }"']) expect([c, await touchesMain(chat(), sh(c))]).toEqual([c, false]);
    const ps = (c: string) => touchesMain(chat(), sh(c, "PowerShell"));
    expect(await ps("Set-Location -Path:$env:X; Set-Content a.txt x")).toBe(true);
    expect(await ps("Set-Location -LiteralPath:..")).toBe(true);
    expect(await ps("Set-Location -Path:src; Get-ChildItem")).toBe(false);
    expect(await ps("Remove-Item dist -Recurse -Force -Confirm:$false")).toBe(false);
  });

  // The same folder without its backslashes, as a POSIX shell would read it, is another one, counted from where the core runs.
  it.runIf(process.platform === "win32")("goes to its own worktree by its full Windows path, wherever the core runs", async () => {
    for (const top of [path.dirname(process.cwd()), path.join(path.parse(process.cwd()).root, "shop"), process.cwd()]) {
      const wt = path.join(top, ".5ilence", "worktrees", "fix");
      const s = { cwd: wt, splitFrom: top, linked: { top: wt, main: top, there: top } };
      for (const [c, tool] of [[`Set-Location ${wt}; npm test`, "PowerShell"], [`cd ${wt}\\src; ls`, "PowerShell"], [`cmd /c "cd /d ${wt} && npm test"`, "Bash"], [`git -C ${wt} status`, "PowerShell"], [`Set-Location "${wt}\\"; npm test`, "PowerShell"], [`cd "${wt}\\" && npm test`, "PowerShell"], ["Set-Location -LiteralPath app\\[slug]; Get-ChildItem", "PowerShell"], [`cd '${wt}' && ls`, "Bash"]] as const) {
        expect([c, await touchesMain(s, { ...sh(c, tool), cwd: wt })]).toEqual([c, false]);
      }
      expect(await touchesMain(s, { ...sh(`Set-Location ${top}; ls`, "PowerShell"), cwd: wt })).toBe(true);
    }
  });

  it.runIf(process.platform === "win32")("knows a folder however it is written, whatever command follows", async () => {
    const wrong: string[] = [];
    for (const top of ["D:\\shop", "D:\\proj\\shop", "D:\\R & D\\shop", "C:\\Users\\An B; C\\shop"]) {
      const wt = `${top}\\.5ilence\\worktrees\\fix`;
      const s = { cwd: wt, splitFrom: top, linked: { top: wt, main: top, there: top } };
      const plainName = !/[\s;&]/.test(top);
      const forms = (p: string, ps: boolean) => [`"${p}"`, `'${p}'`, `"${u(p)}"`, `"${u(p)}/"`, ...(ps ? [`"${p}\\"`, `'${p}\\'`] : []), ...(plainName ? [u(p), ...(ps ? [p, `${p}\\`] : [])] : [])];
      const tails = ["; npm test", ";npm test", "; echo $HOME", "; git status", "\nnpm test", ""];
      for (const ps of [true, false]) {
        const tool = ps ? "PowerShell" : "Bash";
        const lines = (p: string) => forms(p, ps).flatMap((f) => [...[...tails, ...(ps ? [] : [" && npm test", " && ls | head"])].map((t) => `cd ${f}${t}`), `git -C ${f} status`, `git -C ${f} log -1 --format=%s`, `git -C ${f} diff HEAD~1 -- a.txt`, ...(ps ? [`Set-Location -LiteralPath ${f}; npm test`, `Push-Location ${f}; npm test; Pop-Location`] : [`(cd ${f} && npm test)`])]);
        const ask = (c: string) => touchesMain(s, { ...sh(c, tool), cwd: wt });
        for (const p of [wt, `${wt}\\src`, "src", "packages\\core"]) for (const c of lines(p)) if (await ask(c)) wrong.push(`refused: ${tool} ${c}`);
        for (const p of [top, `${top}\\src`, path.win32.dirname(top), path.win32.dirname(wt), `${top}\\.5ilence`]) for (const c of lines(p)) if (!(await ask(c))) wrong.push(`let through: ${tool} ${c}`);
      }
    }
    const at = (top: string, c: string, tool: string) => {
      const wt = `${top}\\.5ilence\\worktrees\\fix`;
      return touchesMain({ cwd: wt, splitFrom: top, linked: { top: wt, main: top, there: top } }, { ...sh(c, tool), cwd: wt });
    };
    const TOP = "$(git rev-parse --show-toplevel)";
    for (const top of ["D:\\shop", "D:\\R & D\\shop", "D:\\My Projects\\shop", "C:\\Users\\me\\shop"]) {
      const up = u(path.win32.dirname(top));
      const d = top[0]!.toLowerCase();
      for (const tool of ["Bash", "PowerShell", "command", "other"]) {
        const off = [
          // The top of its drive, however a shell names it.
          ...[`/${d}`, `/${d}/`, `/${d.toUpperCase()}`, `/mnt/${d}`, `/mnt/${d}/`, `/cygdrive/${d}`, `/${d}/.`, `/${d}/x/..`, `${d}:/`, `${d}:/.`, `${d}:\\\\.`].flatMap((f) => [`cd ${f}`, `cd "${f}"; rm -rf shop`, `git -C ${f} reset --hard`, `env -C ${f} rm -rf shop`]),
          // Long and shared spellings.
          ...[`\\\\?\\${top}`, `\\\\.\\${top}`, `\\\\?\\${top}\\src`, `//?/${u(top)}`].flatMap((f) => [`cd "${f}"; git reset --hard`, `git -C "${f}" reset --hard`, `rm -rf "${f}"`, `echo x > "${f}/a"`]),
          ...[`\\\\?\\${path.win32.dirname(top)}`, `//?/${up}`, `//localhost/${d}$/`, `\\\\127.0.0.1\\${d}$`].flatMap((f) => [`cd "${f}"`, `git -C "${f}" reset --hard`, `env -C "${f}" rm -rf shop`]),
          // The folder a drive remembers.
          "cd D:; git reset --hard", "cd D:shop; rm a", "cd C:", "D:; git reset --hard", "git -C D: reset --hard", 'env -C "D:shop" git reset --hard', 'cmd /c "D: && git reset --hard"', 'cmd /c "cd /d D: && del a"',
          ...["$PWD/..", "$(pwd)/..", "${PWD}/../..", "$PWD/./..", "./..", "src/../..", "x/.././..", `${TOP}/src/../..`].flatMap((f) => [`cd client; npm ci; cd "${f}"; git reset --hard`, `cd client; git -C "${f}" reset --hard`, `cd client; env -C "${f}" git reset --hard`]),
          ...["d", "D:", `${up.slice(0, 5)}`, "D:/My", "src"].map((f) => `cd "${f}"; git -C "${TOP}/.." reset --hard`), `d=..; cd "$d"`, `d=".."; git -C "$d" reset --hard`, "cd $OLDPWD", "cd ~+/..", "cd `pwd`/..",
          ...(tool === "PowerShell" ? ["cd (Split-Path $PWD)", "cd (Split-Path (Get-Location))", "cd $PWD.Path/..", "cd (Get-Location).Path/..", "cd ((pwd).Path + '/..')", "Set-Location (Join-Path $PWD '..')", "Set-Location -Path (Resolve-Path ..)", "[Environment]::CurrentDirectory; cd \"$($PWD)/..\""] : []),
          `git -C "${TOP}/.." reset --hard`, `cd "${TOP}/../.."`, `cd "${u(top)}/.5ilence/worktrees/fix"; cd "${TOP}/.."`, `d="${up}"; cd "$d"; ls`, `$d = "${up}"; cd $d`, "cd \\", "Set-Location \\; ls", "cd /", `cd "\\${up.slice(3)}"`,
          `cd "FileSystem::${up}"`, `cd "\\\\?\\${up.replaceAll("/", "\\")}"`, `cd "\\\\localhost\\d$"`, `cd "/mnt/${d}${up.slice(2)}"`, `cd "/${d}${up.slice(2)}"`, `env -C "/mnt/${d}${up.slice(2)}" git reset --hard`, "env -C / rm -rf shop", `cd "${up.slice(2)}"`, `env -C "${up.slice(2)}" rm -rf shop`, `echo x > "${u(top).slice(2)}/a"`, `rm -rf "${u(top).slice(2)}/src"`, `cd "${up.replace(/\/$/, "")}/"`];
        for (const c of off) if (!(await at(top, c, tool))) wrong.push(`let through: ${tool} ${c}`);
        const fine = [`cd "${TOP}" && ls`, `cd "${TOP}/src"; ls`, `git -C "${TOP}" status`, "cd $PWD/src; ls", 'git -C "$PWD" status', "cd src/../docs; ls"];
        for (const c of fine) if (await at(top, c, tool)) wrong.push(`refused: ${tool} ${c}`);
      }
    }
    for (const c of ["cd /tmp && ls", "cd /tmp/probe && node a.js", "cd /tmp/a/b; ls"]) if (await at("D:\\shop", c, "Bash")) wrong.push(`refused: ${c}`);
    for (const c of ["cd /tmp/../../..", "cd /tmp/../shop"]) if (!(await at("D:\\shop", c, "Bash"))) wrong.push(`let through: ${c}`);
    for (const tool of ["PowerShell", "command", "other"]) for (const c of ["Set-Location D:\\shop\\.5ilence\\worktrees\\fix\\; npm test", "git -C D:\\shop\\.5ilence\\worktrees\\fix\\ status"]) if (await at("D:\\shop", c, tool)) wrong.push(`refused: ${tool} ${c}`);
    for (const c of ["cd D:/R\\ \\&\\ D && ls", "cd D:/'R & D'; ls", 'cd "D:/R & D"/shop', `bash -c "cd \\"D:/R & D\\" && ls"`]) if (!(await at("D:\\R & D\\shop", c, "Bash"))) wrong.push(`let through: ${c}`);
    expect(wrong.slice(0, 40)).toEqual([]);
  }, 60_000);

  it("looks through a link in the worktree that leads to the main checkout", async () => {
    const top = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "main-link-")));
    const wt = path.join(top, ".5ilence", "worktrees", "fix");
    mkdirSync(path.join(wt, "src"), { recursive: true });
    mkdirSync(path.join(top, "docs"));
    symlinkSync(top, path.join(wt, "up"), "junction");
    symlinkSync(path.join(wt, "src"), path.join(wt, "in"), "junction");
    symlinkSync(path.dirname(wt), path.join(wt, "beside"), "junction");
    mkdirSync(path.join(wt, "app", "[slug]"), { recursive: true });
    const at = (c: string) => touchesMain({ cwd: wt, splitFrom: top, linked: { top: wt, main: top, there: top } }, { ...sh(c), cwd: wt });
    for (const c of ["cd up && echo x > README.md", "cd up/docs", "echo x > up/README.md", "git -C up reset --hard", "env -C up git reset --hard", "rm up/docs/a", "cd beside && git reset --hard", "git -C beside reset --hard"]) expect([c, await at(c)]).toEqual([c, true]);
    for (const c of ["cd in && echo x > a", "echo x > in/a", "ls", "cd 'app/[slug]' && ls", `cd "${u(wt)}/app/[slug]" && ls`, "git -C 'app/[slug]' status"]) expect([c, await at(c)]).toEqual([c, false]);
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
    // The way out of it is shut as well: the next command would start there.
    for (const c of [`cd "${u(path.dirname(main))}"`, `cd "${u(path.parse(main).root)}"`, "cd ..", "cd $X", "git -C $X reset --hard", "cat ../../../../proj/shop/a"]) expect([c, await touchesMain(far, { ...sh(c), cwd: old })]).toEqual([c, true]);
    for (const c of ["cd src && npm test", `cd "${u(old)}"`, "cat ../../x"]) expect([c, await touchesMain(far, { ...sh(c), cwd: old })]).toEqual([c, false]);
  });
});
