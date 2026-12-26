// Wildcards and braces that can stand for a permission file (T-302).
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { classify, type RiskCtx } from "./classify.js";
import { aimsAt, canName, expandBraces, shortName, spellsName } from "./globs.js";

const ws = () => mkdtempSync(path.join(os.tmpdir(), "globs-"));
const codes = (command: string, dir: string, extra: Partial<RiskCtx> = {}) => classify("shell", { command }, { workspace: dir, tainted: false, mcpReadOnly: false, ...extra }).codes;

describe("canName", () => {
  const name = "settings.local.json";
  it.each(["settings.local.json", "settings.loc?l.json", "*", "**", "s*", "*.json", "s*l*n", "settings.loc[a-c]l.json", "settings.loc[!b]l.json", "settings.loc[]a]l.json", "settings.loc[[:alpha:]]l.json", "settings.loc[[.a.]]l.json", "?ettings*.json", "settings.local.json*"])("%s can", (g) => {
    expect(canName([g], [name])).toBe(true);
  });
  it.each(["settings.json", "settings.loc?al.json", "settings.?.json", "*.yaml", "a*", "settings.local.json?", "settings.loc[al.json", ""])("%s cannot", (g) => {
    expect(canName([g], [name])).toBe(false);
  });
  it("goes part by part", () => {
    expect(canName([".cl*", "*"], [".claude", name])).toBe(true);
    expect(canName(["*"], [".claude", name])).toBe(false);
    expect(canName([".silence", "projects", "p", "*"], [".silence", "projects", null, "permissions.yaml"])).toBe(true);
  });
  it("spellsName: a piece of the name is written out, not only wildcards and an extension", () => {
    for (const g of [".c*", "*claude", "s*.json", ".*", "[.]claude"]) expect(spellsName(g), g).toBe(true);
    for (const g of ["*", "**", "*.json", "?*", "[a-z]*"]) expect(spellsName(g), g).toBe(false);
  });
});

describe("aimsAt (T-245)", () => {
  it.each([[".e*", ".env"], [".en?", ".env"], ["*env*", ".env"], [".env.l*", ".env.*"], ["id_*", "id_rsa"], ["cred*", "credentials.json"], ["*.pe?", "*.pem"], ["s*.json", "secrets.*"], ["env~1", ".env"], ["*~1", ".env"], ["creden~1.jso", "credentials.json"]])("%s is about %s", (g, n) => expect(aimsAt(g, n)).toBe(true));
  it.each([["*", ".env"], [".*", ".env"], ["????", ".env"], ["*.json", "credentials.json"], ["*.json", ".env.*"], ["*.ts", "secrets.*"], ["readme*", "*.pem"], [".env", ".env"], ["head~1", ".env"], ["a*", ".env"]])("%s is not about %s", (g, n) => expect(aimsAt(g, n)).toBe(false));
  it("shortName", () => expect([".env", "credentials.json", ".env.local", "secrets.yaml"].map((n) => shortName(n))).toEqual(["env~1", "creden~1.jso", "env~1.loc", "secret~1.yam"]));
});

describe("expandBraces", () => {
  it.each([
    ["cp x .claude/{a,b}.json", "cp x .claude/a.json .claude/b.json"],
    ["cp {a,b}{1,2} x", "cp a1 a2 b1 b2 x"],
    ["cp a{b,c{d,e}} x", "cp ab acd ace x"],
    ["cp a{,b} x", "cp a ab x"],
    ["cp a{{b,c} x", "cp a{b a{c x"],
    ["cp a{1..3} x", "cp a* x"],
    ['cp {"a b",c}.txt x', 'cp "a b".txt c.txt x'],
    ["{rm,-rf,/c}", "rm -rf /c"],
  ])("%s", (cmd, want) => expect(expandBraces(cmd)).toBe(want));

  it.each(["rg 'a{1,3}' src", 'rg "a{1,3}" src', "cp a\\{b,c} x", "echo ${a,b}", "git show stash@{0}", "ls | % { $_.Name, $_.Length }", "echo {a}", "echo {a, b}"])("leaves %s", (cmd) => {
    expect(expandBraces(cmd)).toBe(cmd);
  });

  it("a line does not grow without end", () => {
    expect(expandBraces(`cp ${"/{a,b}{a,b}{a,b}{a,b}{a,b}{a,b} ".repeat(1000)}x`).split(" ").length).toBeLessThan(5000);
  });

  it("many words become a wildcard, long input stays fast", () => {
    expect(expandBraces(`cp ${"{a,b}".repeat(10)} x`)).toContain("*");
    const at = performance.now();
    for (const s of ["{".repeat(50_000), "{a,b}".repeat(10_000), "{a,".repeat(10_000), "x{a,b} ".repeat(5_000)]) expandBraces(`cp ${s} x`);
    for (const s of ["[".repeat(50_000), "[[:a:]".repeat(10_000), "*s".repeat(20_000)]) canName([s], ["settings.local.json"]);
    expect(performance.now() - at).toBeLessThan(3000);
  });
});

describe("a wildcard that spells out nothing (T-302)", () => {
  it("is blocked only when a permission file is there", () => {
    const dir = ws();
    for (const cmd of ["cp */*.json out", "Set-Content */*.json x"]) expect(codes(cmd, dir), cmd).toEqual(["WRITE_WS"]);
    mkdirSync(path.join(dir, ".claude"));
    writeFileSync(path.join(dir, ".claude", "settings.local.json"), "{}");
    for (const cmd of ["cp */*.json out", "Set-Content */*.json x", `rm ${dir.replace(/\\/g, "/")}/*/*`]) expect(codes(cmd, dir), cmd).toContain("POLICY_TAMPER");
    for (const cmd of ["cp src/*/*.json out", "cp *.json out", "cp */*.ts out"]) expect(codes(cmd, dir), cmd).toEqual(["WRITE_WS"]);
  });

  it("an away job is judged without the disk", () => {
    const dir = ws();
    const away = { away: { roots: [dir] } };
    expect(codes("cp x */*.json", dir, away)).toContain("POLICY_TAMPER");
    expect(codes("cp x .claude/settings.loc?l.json", dir, away)).toContain("POLICY_TAMPER");
    expect(codes("cp src/*.ts out", dir, away)).toEqual(["WRITE_WS"]);
  });

  it("the core's data and the chat folders are reached through a wildcard too", () => {
    const dir = ws();
    const core = mkdtempSync(path.join(os.tmpdir(), "globs-core-")).replace(/\\/g, "/");
    mkdirSync(`${core}/chats/c1`, { recursive: true });
    const cx = { coreDir: core, chatDir: `${core}/chats/c1` };
    for (const p of [`${core}/*.jsonl`, `${core}/chats/*/chat.jsonl`, `${core.replace("globs-core-", "globs-c?re-")}/audit.jsonl`]) {
      expect(codes(`echo x > ${p}`, dir, cx), p).toContain("POLICY_TAMPER");
      expect(codes(`cat ${p}`, dir, cx), p).not.toContain("POLICY_TAMPER");
    }
  });
});
