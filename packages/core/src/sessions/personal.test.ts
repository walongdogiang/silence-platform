import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Backend, StartOptions } from "../backends/types.js";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { createCoreWithSessions } from "../core.js";
import { linkPersonalToCli, loadPersonal, looksLikeSecret, profileImportLine, projectName, PROFILE_MAX_LINES } from "./personal.js";
import { DELEGATE_HINT } from "../delegate/delegate.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

function home(files: Record<string, string>): string {
  const h = tmp("core-home-");
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(h, rel)), { recursive: true });
    writeFileSync(path.join(h, rel), text);
  }
  return h;
}

const PLUGIN = { "plugin/.claude-plugin/plugin.json": JSON.stringify({ name: "me" }), "plugin/skills/verify/SKILL.md": "---\nname: verify\n---", "plugin/skills/pr-flow/SKILL.md": "x" };

function gitRepo(name: string): string {
  const parent = tmp("core-git-");
  const ws = path.join(parent, name);
  mkdirSync(ws);
  execFileSync("git", ["init", "-q"], { cwd: ws });
  return ws;
}

describe("looksLikeSecret", () => {
  it("catches keys and tokens but not prose about them", () => {
    expect(looksLikeSecret("api_key = abcdefghijklmnop1234")).toBe(true);
    expect(looksLikeSecret("dùng sk-ant-abcdefghijklmnopqrst")).toBe(true);
    expect(looksLikeSecret("ghp_abcdefghijklmnopqrstuvwxyz0123")).toBe(true);
    expect(looksLikeSecret("-----BEGIN OPENSSH PRIVATE KEY-----")).toBe(true);
    expect(looksLikeSecret("Không bao giờ in API key; dùng bearer token từ env.")).toBe(false);
  });
});

describe("projectName", () => {
  it("uses the main checkout's folder, so worktrees share one profile", async () => {
    const ws = gitRepo("myrepo");
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: ws });
    const wt = path.join(path.dirname(ws), "myrepo-wt");
    execFileSync("git", ["worktree", "add", "-q", wt], { cwd: ws });
    expect(await projectName(ws)).toBe("myrepo");
    expect(await projectName(wt)).toBe("myrepo");
    expect(await projectName(tmp("plain-"))).toMatch(/^plain-/);
  });
});


describe("loadPersonal", () => {
  it("reads the profile and skills, and reports what Claude CLI already has", async () => {
    const ws = gitRepo("shop");
    const h = home({ "profile.md": "Nói tiếng Việt.\n", ...PLUGIN });
    const claude = tmp("claude-dir-");
    const p = await loadPersonal(h, ws, claude);
    expect(p.profile).toMatchObject({ lines: 1, loaded: true });
    expect(p.projectName).toBe("shop");
    expect(p.skills).toEqual(["pr-flow", "verify"]);
    expect(p.cli).toMatchObject({ profileImported: false, skills: [{ name: "pr-flow", state: "missing" }, { name: "verify", state: "missing" }] });
    expect(p.warnings).toEqual([expect.stringContaining("Claude CLI does not load the profile")]);
    expect((await loadPersonal(h, ws)).cli).toBeNull();
  });

  it("refuses a profile holding a secret and warns on a long one", async () => {
    const long = Array.from({ length: PROFILE_MAX_LINES + 5 }, (_, i) => `- quy ước ${i}`).join("\n");
    expect((await loadPersonal(home({ "profile.md": `token: abcdefghijklmnopqrstu\n` }))).profile).toMatchObject({ loaded: false });
    const p = await loadPersonal(home({ "profile.md": long }));
    expect(p.profile).toMatchObject({ loaded: true, lines: PROFILE_MAX_LINES + 5 });
    expect(p.warnings.join("\n")).toMatch(/lines long/);
  });

  it("is empty without ~/.silence", async () => {
    const p = await loadPersonal(path.join(tmp("none-"), "missing"));
    expect(p).toMatchObject({ profile: null, skills: [], cli: null, warnings: [] });
  });
});

describe("linkPersonalToCli", () => {
  it("adds the import once, links each skill, keeps the user's text and other folders", async () => {
    const h = home({ "profile.md": "Nói tiếng Việt.\n", ...PLUGIN });
    const claude = tmp("claude-dir-");
    writeFileSync(path.join(claude, "CLAUDE.md"), "# Của tôi\n- giữ nguyên");
    mkdirSync(path.join(claude, "skills", "verify"), { recursive: true }); // someone else's skill named verify
    expect(await linkPersonalToCli(h, claude)).toEqual([expect.stringContaining("import"), "skill pr-flow"]);
    expect(readFileSync(path.join(claude, "CLAUDE.md"), "utf8")).toBe(`# Của tôi\n- giữ nguyên\n${profileImportLine(h)}\n`);
    expect(readFileSync(path.join(claude, "skills", "pr-flow", "SKILL.md"), "utf8")).toBe("x");
    expect(await linkPersonalToCli(h, claude)).toEqual([]);
    const p = await loadPersonal(h, undefined, claude);
    expect(p.cli).toMatchObject({ profileImported: true, skills: [{ name: "pr-flow", state: "linked" }, { name: "verify", state: "conflict" }] });
    expect(p.warnings).toEqual([expect.stringContaining("skill verify")]);
  });

  it("does not import a profile holding a secret, and removes the link of a deleted skill", async () => {
    const h = home({ "profile.md": "password = abcdefghijklmnopqrstu\n", "plugin/skills/gone/SKILL.md": "x" });
    const claude = tmp("claude-dir-");
    expect(await linkPersonalToCli(h, claude)).toEqual(["skill gone"]);
    expect(existsSync(path.join(claude, "CLAUDE.md"))).toBe(false);
    rmSync(path.join(h, "plugin", "skills", "gone"), { recursive: true });
    expect(await linkPersonalToCli(h, claude)).toEqual(["removed gone"]);
    expect(readdirSync(path.join(claude, "skills"))).toEqual([]);
  });

  it("links the output-styles folder once, and never replaces the user's own folder", async () => {
    const h = home({ "plugin/output-styles/readable.md": "---\nname: Readable\n---\nBe clear." });
    const claude = tmp("claude-dir-");
    expect((await loadPersonal(h, undefined, claude)).cli?.outputStyles).toBe("missing");
    expect(await linkPersonalToCli(h, claude)).toEqual(["output-styles"]);
    expect(readFileSync(path.join(claude, "output-styles", "readable.md"), "utf8")).toContain("Be clear.");
    expect(await linkPersonalToCli(h, claude)).toEqual([]);
    expect((await loadPersonal(h, undefined, claude)).cli?.outputStyles).toBe("linked");

    const other = tmp("claude-dir-");
    mkdirSync(path.join(other, "output-styles"));
    writeFileSync(path.join(other, "output-styles", "mine.md"), "mine");
    expect(await linkPersonalToCli(h, other)).toEqual([]);
    expect(readdirSync(path.join(other, "output-styles"))).toEqual(["mine.md"]);
    const p = await loadPersonal(h, undefined, other);
    expect(p.cli?.outputStyles).toBe("conflict");
    expect(p.warnings).toEqual([expect.stringContaining("answer styles")]);
  });

  it("creates no output-styles link without personal styles", async () => {
    const claude = tmp("claude-dir-");
    expect(await linkPersonalToCli(home(PLUGIN), claude)).not.toContain("output-styles");
    expect(existsSync(path.join(claude, "output-styles"))).toBe(false);
    expect((await loadPersonal(home(PLUGIN), undefined, claude)).cli?.outputStyles).toBe("none");
  });

  it("writes ~ in the import for the default home", () => {
    expect(profileImportLine(path.join(os.homedir(), ".silence"))).toBe("@~/.silence/profile.md");
  });
});

describe("personal layer in sessions", () => {
  it("links ~/.silence into Claude before each session, never appends it to the prompt, and reports it", async () => {
    const started: StartOptions[] = [];
    const fake: Backend = {
      info: { id: "fake", version: "0", capabilities: {} as never },
      start: async (o) => {
        started.push(o);
        return { send: async () => {}, interrupt: async () => {}, close: async () => {} };
      },
    };
    const h = home({ "profile.md": "v1", ...PLUGIN });
    const claude = tmp("claude-dir-");
    const core = createCoreWithSessions({ host: "test", dataDir: tmp("core-data-"), home: h, sessions: { backends: { claude: fake }, listExternal: async () => [], snapshot: async () => null, claudeDir: claude } });
    const [a, b] = memoryPair();
    core.server.attach(a);
    const client = new RpcClient(b);
    const ws = tmp("core-ws-");
    const first = await client.call<{ personal: { profile: { loaded: boolean }; cli: { profileImported: boolean } } }>("session.create", { workspace: ws });
    expect(first.personal).toMatchObject({ profile: { loaded: true }, cli: { profileImported: true } });
    // The profile is never appended; only the delegate hint (ADR 0007).
    expect(started.map((s) => [s.systemAppend, s.plugins])).toEqual([[DELEGATE_HINT, undefined]]);
    await expect(client.call("profile.status", { workspace: ws })).resolves.toMatchObject({ home: h, projectName: path.basename(ws), skills: ["pr-flow", "verify"], cli: { skills: [{ state: "linked" }, { state: "linked" }] }, warnings: [] });
  });

  it("never touches the real ~/.claude for a home that is not the real ~/.silence", async () => {
    const fake: Backend = {
      info: { id: "fake", version: "0", capabilities: {} as never },
      start: async () => ({ send: async () => {}, interrupt: async () => {}, close: async () => {} }),
    };
    const h = home({ "profile.md": "v1" });
    const core = createCoreWithSessions({ host: "test", dataDir: tmp("core-data-"), home: h, sessions: { backends: { claude: fake }, listExternal: async () => [], snapshot: async () => null } });
    const [a, b] = memoryPair();
    core.server.attach(a);
    const res = await new RpcClient(b).call<{ personal: { cli: unknown } }>("session.create", { workspace: tmp("core-ws-") });
    expect(res.personal.cli).toBeNull();
  });
});
