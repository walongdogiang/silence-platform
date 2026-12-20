// Wrapper commands: which command a wrapper runs, and when it is no wrapper at all (T-239).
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
    [["cmd", "/c", "rm", "-rf", "/c"], "rm -rf /c"],
    [["powershell", "-NoProfile", "-Command", "Get-ChildItem"], "Get-ChildItem"],
    [["pwsh", "-c", "ls"], "ls"],
  ])("%j → %s", (toks, want) => {
    expect(shellWrapperInner(toks)).toBe(want);
  });

  it.each([[["bash", "script.sh"]], [["bash", "-c", "a", "b"]], [["powershell", "-EncodedCommand", "SQBF"]], [["node", "-c", "x"]], [["bash", "-c"]], [[]]])("%j is none", (toks) => {
    expect(shellWrapperInner(toks)).toBeNull();
  });
});
