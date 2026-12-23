// Wrapper commands: which command a wrapper runs, and when it is no wrapper at all (T-239, T-240).
import { describe, expect, it } from "vitest";
import { shellWrapperInner } from "./unwrap.js";
import { isWrapper, unwrapWrapper } from "./wrappers.js";

const inner = (cmd: string) => unwrapWrapper(cmd.split(" "))?.inner.join(" ") ?? null;

describe("unwrapWrapper", () => {
  it.each([
    ["timeout 5 rm -rf /c", "rm -rf /c"],
    ["timeout 1.5s rm x", "rm x"],
    ["timeout -s KILL 5 rm x", "rm x"],
    ["timeout --signal KILL 5 rm x", "rm x"],
    ["timeout --kill-after=2 5 rm x", "rm x"],
    ["timeout -k2 5 rm x", "rm x"],
    ["nice -n 10 rm x", "rm x"],
    ["nice -n10 rm x", "rm x"],
    ["nice rm x", "rm x"],
    ["env rm x", "rm x"],
    ["env -i FOO=1 BAR=2 rm x", "rm x"],
    ["env -u FOO rm x", "rm x"],
    ["env -- rm x", "rm x"],
    ["/usr/bin/env rm x", "rm x"],
    ["C:\\tools\\env.exe rm x", "rm x"],
    ["command rm x", "rm x"],
    ["command -p rm x", "rm x"],
    ["exec -a name rm x", "rm x"],
    ["stdbuf -oL -e0 rm x", "rm x"],
    ["stdbuf -o L rm x", "rm x"],
    ["sudo -u root rm x", "rm x"],
    ["sudo A=1 rm x", "rm x"],
    ["doas -u root rm x", "rm x"],
    ["nohup rm x", "rm x"],
    ["setsid rm x", "rm x"],
    ["winpty rm x", "rm x"],
    ["time -p rm x", "rm x"],
    ["xargs -n 1 -P 4 rm", "rm"],
    ["sudo timeout 5 env A=1 nice -n 5 rm x", "rm x"],
    // A short-option cluster is read as getopt does (T-240).
    ["env -iu FOO rm x", "rm x"],
    ["nice -n5 rm x", "rm x"],
    // More wrappers (T-240).
    ["watch -x rm x", "rm x"],
    ["watch -d -x -n 2 rm x", "rm x"],
    ["flock x.lock rm x", "rm x"],
    ["flock -xn -w 5 x.lock rm x", "rm x"],
    ["ionice -c 3 -n 7 rm x", "rm x"],
    ["ionice -c3 -t rm x", "rm x"],
    ["taskset 0x3 rm x", "rm x"],
    ["taskset -c 0,1 rm x", "rm x"],
    ["chroot /mnt/x rm x", "rm x"],
    ["chroot --userspec 1000:1000 /mnt/x rm x", "rm x"],
    ["strace -f -o out.txt rm x", "rm x"],
    ["strace -fo out.txt -e trace=open rm x", "rm x"],
    ["strace --output out.txt -s 200 rm x", "rm x"],
    ["busybox rm x", "rm x"],
    ["wsl -d Ubuntu -e rm x", "rm x"],
    ["wsl --exec rm -f x", "rm -f x"],
    // getopt_long reads a unique prefix of a long option (`env --u X` is `--unset X`).
    ["env --u echo rm x", "rm x"],
    ["time --o log.txt rm x", "rm x"],
    ["strace --string 200 rm x", "rm x"],
    ["nice -10 rm x", "rm x"],
    ["strace timeout 5 rm x", "rm x"],
  ])("%s → %s", (cmd, want) => {
    expect(inner(cmd)).toBe(want);
  });

  it.each([
    "env",
    "env -i",
    "env FOO=1",
    "timeout 5",
    "timeout /t 5",
    "timeout /t 5 /nobreak",
    "timeout --version",
    "command -v git",
    "command -V git",
    "sudo",
    "sudo -i",
    "xargs",
    "npm test",
    "rm -rf /c",
    "watch",
    "flock 9",
    "flock -u 9",
    "flock -c x.lock rm x",
    "ionice -c3 -p 1234",
    "ionice -p 1234 rm x",
    "taskset -p 3 1234",
    "taskset -pc 0 1234",
    "taskset 0x3",
    "chroot /mnt/x",
    "chroot --help",
    "strace -p 1234",
    "busybox --list",
    "busybox --install -s /bin",
    "wsl",
    "wsl --list",
    "wsl -l -v",
    "wsl --unregister Ubuntu",
    "wsl --install -d Ubuntu",
    "start",
    "start /b",
    "Start-Process -Wait",
  ])("%s is no wrapper", (cmd) => {
    expect(unwrapWrapper(cmd.split(" "))).toBeNull();
  });

  it("reports what the layers did", () => {
    const u = unwrapWrapper("sudo timeout 5 env A=1 B=2 nice -n 5 rm x".split(" "))!;
    expect(u.names).toEqual(["sudo", "timeout", "env", "nice"]);
    expect(u.assigns).toEqual(["A=1", "B=2"]);
    expect(u.elevates).toBe(true);
    expect(u.unparsed).toBe(false);
    expect(u.layers.map((l) => l.join(" "))).toEqual(["timeout 5 env A=1 B=2 nice -n 5 rm x", "env A=1 B=2 nice -n 5 rm x", "nice -n 5 rm x", "rm x"]);
  });

  it("collects option values so a path among them can be checked", () => {
    expect(unwrapWrapper("env -C C:\\x npm test".split(" "))).toMatchObject({ optionValues: [{ value: "C:\\x", write: false }], unparsed: true });
    expect(unwrapWrapper("time -o C:\\x\\log npm test".split(" "))).toMatchObject({ optionValues: [{ value: "C:\\x\\log", write: true }] });
  });

  it("marks xargs and env -S as unparsed and keeps the xargs placeholder", () => {
    expect(unwrapWrapper("xargs rm".split(" "))?.unparsed).toBe(true);
    expect(unwrapWrapper("xargs -I % rm %".split(" "))?.placeholders).toEqual(["%"]);
    expect(unwrapWrapper("xargs -i rm {}".split(" "))?.placeholders).toEqual(["{}"]);
    expect(unwrapWrapper(["env", "-S", "rm -rf /c", "x"])).toMatchObject({ split: "rm -rf /c x", unparsed: true, inner: [] });
    expect(unwrapWrapper(["env", "-Srm -rf /c"])).toMatchObject({ split: "rm -rf /c" });
    expect(unwrapWrapper(["env", "--split-string=rm -rf /c"])).toMatchObject({ split: "rm -rf /c" });
  });

  it("joins the words of watch, wsl and flock -c into the command line their shell runs (T-240)", () => {
    expect(unwrapWrapper(["watch", "-n", "1", "ls; rm -rf /c"])).toMatchObject({ split: "ls; rm -rf /c", unparsed: false, inner: [] });
    expect(unwrapWrapper("watch echo a b".split(" "))?.split).toBe("echo a b");
    expect(unwrapWrapper(["flock", "-w", "5", "x.lock", "-c", "rm -rf /c"])).toMatchObject({ split: "rm -rf /c", unparsed: false, optionValues: [{ value: "5", write: false }, { value: "x.lock", write: true }] });
    expect(unwrapWrapper("wsl -u root ls -la".split(" "))).toMatchObject({ split: "ls -la", unparsed: true });
    expect(unwrapWrapper("wsl --cd /tmp -- rm x".split(" "))).toMatchObject({ split: "rm x", unparsed: true, optionValues: [{ value: "/tmp", write: false }] });
  });

  it("marks the wrappers it cannot read for sure as unparsed, and keeps paths and variables they take (T-240)", () => {
    expect(unwrapWrapper("chroot /mnt/x ls".split(" "))).toMatchObject({ unparsed: true, optionValues: [{ value: "/mnt/x", write: false }] });
    expect(unwrapWrapper("strace -E LD_PRELOAD=x.so -o C:\\x\\log ls".split(" "))).toMatchObject({
      unparsed: true,
      assigns: ["LD_PRELOAD=x.so"],
      optionValues: [{ value: "C:\\x\\log", write: true }],
    });
    expect(unwrapWrapper("ionice -c3 ls".split(" "))?.unparsed).toBe(false);
    // An option the table does not know may take a value (BSD `env -P <path>`): at least ask.
    expect(unwrapWrapper("env -P echo rm x".split(" "))?.unparsed).toBe(true);
    expect(unwrapWrapper("timeout --frob 5 rm x".split(" "))?.unparsed).toBe(true);
    expect(unwrapWrapper("timeout --fore 5 rm x".split(" "))?.unparsed).toBe(false);
    expect(unwrapWrapper("start /d C:\\x ls".split(" "))).toMatchObject({ unparsed: true, optionValues: [{ value: "C:\\x", write: false }] });
    expect(unwrapWrapper("start /DC:\\x ls".split(" "))).toMatchObject({ unparsed: true, optionValues: [{ value: "C:\\x", write: false }] });
    expect(unwrapWrapper("env --chdir C:\\x ls".split(" "))?.unparsed).toBe(true);
  });

  it("reads Start-Process: file, argument list, redirects, RunAs (T-240)", () => {
    expect(unwrapWrapper(["Start-Process", "rm", "-ArgumentList", "-rf /c"])).toMatchObject({ split: "rm -rf /c", unparsed: true, elevates: false });
    expect(unwrapWrapper(["Start-Process", "-FilePath", "rm", "-Args", "-rf,", "/c", "-NoNewWindow"])?.split).toBe("rm -rf /c");
    expect(unwrapWrapper(["saps", "-File:rm", "-Arg:-rf,/c"])?.split).toBe("rm -rf /c");
    expect(unwrapWrapper(["Start-Process", "C:\\Program Files\\x.exe"])?.split).toBe('"C:\\Program Files\\x.exe"');
    expect(unwrapWrapper(["Start-Process", "npm", "-RedirectStandardOutput", "C:\\x\\out.txt", "-WorkingDirectory", "C:\\y"])?.optionValues).toEqual([
      { value: "C:\\x\\out.txt", write: true },
      { value: "C:\\y", write: false },
    ]);
    expect(unwrapWrapper(["Start-Process", "notepad", "-Verb", "RunAs"])?.elevates).toBe(true);
    expect(unwrapWrapper(["Start-Process", "notepad", "-Ve", "runas"])?.elevates).toBe(true);
    expect(unwrapWrapper(["Start-Process", "notepad", "-Verb", "open"])?.elevates).toBe(false);
    expect(unwrapWrapper(["Start-Process", "-rf /c", "-FilePath", "rm"])?.split).toBe("rm -rf /c");
    expect(unwrapWrapper(["Start-Process", "-ErrorAction", "Stop", "cmd", "/c rd /s /q C:\\x"])?.split).toBe("cmd /c rd /s /q C:\\x");
  });

  it("judges every reading of start: cmd builtin (title or program first) and PowerShell alias (T-240)", () => {
    const lines = (toks: string[]) => unwrapWrapper(toks)?.split?.split("\n");
    expect(lines("start /b rm x".split(" "))).toEqual(["rm x", "x"]);
    expect(lines(["start", "", "/wait", "/min", "rm", "x"])).toEqual(["rm x"]);
    expect(lines("start /node 1 /affinity 0x3 rm x".split(" "))).toContain("rm x");
    // A first word may be the window title (its quotes are gone): both readings.
    expect(lines(["start", "echo", "rm", "-rf", "/c"])).toEqual(expect.arrayContaining(["echo rm -rf /c", "rm -rf /c"]));
    // The rest goes to the program as one line.
    expect(lines(["start", "cmd", "/c rd /s /q C:\\x"])).toContain("cmd /c rd /s /q C:\\x");
    expect(lines(["start", "rm", "-Arg", "-rf /c"])).toContain("rm -rf /c");
    expect(unwrapWrapper(["start", "notepad", "-Verb", "RunAs"])).toMatchObject({ elevates: true, unparsed: true });
    expect(unwrapWrapper("start /b ls".split(" "))?.unparsed).toBe(true);
  });

  it("names wrappers by program, not by path or extension", () => {
    expect(isWrapper("timeout")).toBe(true);
    expect(isWrapper("/usr/bin/env")).toBe(true);
    expect(isWrapper("C:\\x\\sudo.exe")).toBe(true);
    expect(isWrapper("npm")).toBe(false);
    expect(isWrapper("toString")).toBe(false);
  });
});

describe("shellWrapperInner", () => {
  it.each([
    [["bash", "-c", "rm -rf /c"], "rm -rf /c"],
    [["/bin/sh", "-lc", "ls"], "ls"],
    [["ash", "-c", "rm -rf /c"], "rm -rf /c"],
    [["/bin/dash", "-lc", "ls"], "ls"],
    [["cmd", "/c", "rm", "-rf", "/c"], "rm -rf /c"],
    [["powershell", "-NoProfile", "-Command", "Get-ChildItem"], "Get-ChildItem"],
    [["pwsh", "-c", "ls"], "ls"],
  ])("%j → %s", (toks, want) => {
    expect(shellWrapperInner(toks)).toBe(want);
  });

  it.each([[["bash", "script.sh"]], [["dash", "script.sh"]], [["mydash", "-c", "ls"]], [["bash", "-c", "a", "b"]], [["powershell", "-EncodedCommand", "SQBF"]], [["node", "-c", "x"]], [["bash", "-c"]], [[]]])("%j is none", (toks) => {
    expect(shellWrapperInner(toks)).toBeNull();
  });
});

describe("env -S (T-285)", () => {
  it("the words after the string belong to its command", () => {
    const lines = (toks: string[]) => unwrapWrapper(toks)?.split?.split("\n");
    expect(lines(["env", "-S", "rm", "-rf", "/c"])).toContain("rm -rf /c");
    expect(lines(["env", "-S", "bash", "-c", "rm x"])).toContain("bash -c 'rm x'");
    expect(lines(["env", "-S", "rm -rf /c"])).toEqual(["rm -rf /c"]);
  });
});
