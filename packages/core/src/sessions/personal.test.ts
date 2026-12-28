import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Backend, StartOptions } from "../backends/types.js";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { createCoreWithSessions } from "../core.js";
import { linkPersonalToCli, loadPersonal, looksLikeSecret, personalText, profileImportLine, projectName, PROFILE_MAX_LINES } from "./personal.js";
import { CHAT_SYSTEM } from "../delegate/delegate.js";
import { fakeInfo } from "../testing/fakeInfo.js";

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

  // T-313. Fake, and put together here so that no key-shaped text is in the repo.
  const PW = "hunter2" + "hunter2";
  it.each([
    `"password": "${PW}"`,
    `{"password":"${"hunter" + "2"}"}`,
    `{"password": "${"P@$" + "!xY"}"}`,
    `{"password": "${"correcthorse" + "battery"}"}`,
    `{\\"password\\": \\"${PW}\\"}`,
    `'dbPassword' => '${PW}'`,
    `password: "${PW}"`,
    `DB_PASS=${PW}`,
    `AWS_SECRET_ACCESS_KEY=wJalr/${"FakeKey7".repeat(4)}`,
    `"clientSecret": "${PW}${PW}"`,
    `postgres://app:${PW}@db.local/shop`,
    `DATABASE_URL="postgresql://app:${"letme" + "in"}@db.local:5432/shop"`,
    `redis://:${PW}@db.local`,
    // As a password manager makes them.
    `DB_PASSWORD='${"kD8#s2" + "|x9Lq"}'`,
    `"password": "${"p(92ZZ8C" + "2Y$4"}"`,
    `"password": "${"a{9Qz[4" + "]Kw|2"}"`,
    `mysql://app:${"Tr0ub4dor" + "|3x"}@h/db`,
    `mysql://app:${"%40bcD3" + "f9x"}@h/db`,
    `postgres://app:${"2024." + "hunter-secret"}@db.local/shop`,
    `${"xox"}b-1234567890-${PW}`,
  ])("catches %s", (line) => {
    expect(looksLikeSecret(line)).toBe(true);
    expect(looksLikeSecret(`# Hồ sơ\n\n- Trả lời tiếng Việt.\n- ${line}\n`)).toBe(true);
  });

  it.each([
    // Sentences.
    "Mật khẩu để trong 1Password, đừng in ra log.",
    "Passwords: 1Password. Tokens: gh auth token.",
    "- Password: xem 1Password, mục db-2024",
    'Trường "password": "bắt buộc", tối thiểu 8 ký tự',
    "Never commit a secret: use an env variable such as DB_PASSWORD.",
    "Addresses may hold a login (`http://user:pass@host`, `postgres://user:password@…`).",
    "Set DB_PASS=<your-password> or DATABASE_URL=postgres://app:$DB_PASS@db/shop",
    "Use Bearer authentication, never basic.",
    "Local DB: postgres://postgres:postgres@localhost:5432/shop, queue: amqp://guest:guest@localhost",
    "https://user:PAT@dev.azure.com/x, postgres://app:db_password@host/db, postgres://app:[password]@host/db",
    "https://me:GITHUB_TOKEN@github.com/a/b, postgres://myuser:mypassword@host/db",
    "Open http://localhost:3000?email=a@b.com",
    '"password": "InvalidPasswordError"',
    `docker://node:20@sha256:${"0a1b2c3d".repeat(8)}`,
    `uses: docker://alpine:3.18.4@sha256:${"0a1b2c3d".repeat(8)}`,
    // Code and settings.
    "'password' => 'required|string|min:8|confirmed'",
    '{ password: "#password2", "password": "auth.password.label2" }',
    '"token": "refreshTokenExpired"',
    '"password": "Password", "confirmPassword": "Confirm"',
    '"password": "string", "token": "ident", "secret": "GITHUB_TOKEN"',
    'z.object({ password: z.string().min(8, "too short") })',
    '<input type="password" autocomplete="current-password" name="password1" />',
    'password: "${DB_PASSWORD_1}"',
    'password: "{{ vault_password_2 }}"',
    '"password": "your-password-123"',
    '"password": "op://vault/db/password1"',
    'private_key: "~/.ssh/id_ed25519_2024"',
    '"tokenUrl": "https://auth.example.com/oauth2/token"',
    '"secretName": "app-tls-cert-2024"',
    'f"postgres://{user}:{password}@{host}/db"',
    'fmt.Sprintf("postgres://%s:%s@%s/db", user, pass, host)',
    'const token = randomBytes(32).toString("base64url");',
    "SECRET=$(openssl rand -hex 32)",
    // Lines of this repo's own diffs.
    '  "metrics.tokens": "Tokens",',
    '    return this.pack({ key: w.key ?? "", ...(w.email ? { email: w.email } : {}), token: token.toString("base64") });',
    '            ("npm_config__authToken", "k"),',
    '    const plain = { ready: true, ...REPO, secrets: [], pin: "set", token: "ab".repeat(32), title: "Add CSV" };',
    '  return { publicKey, privateKey: Buffer.concat([Buffer.alloc(32 - d.length), d]).toString("base64url") };',
    "// `*_PROXY` (and npm_config_*proxy) may embed credentials (`http://user:pass@host`) and would",
    '        format!("http://{}:{}@127.0.0.1:{}", self.user, self.pass, self.port)',
    'let password = String::from_utf8(account::unprotect(&std::fs::read(state::cred_path()).context("read cred.bin")?)?)?;',
    '  answer_secret: "This answer holds something that looks like a password or key, which 5ilence does not store.",',
  ])("leaves %s", (line) => expect(looksLikeSecret(line)).toBe(false));

  it("leaves a whole profile and a skill with code about passwords", () => {
    const profile = `# Working profile

## Communication
- Reply in the language the user writes in. Code, commits, and agent-facing prompts stay in English.

## Git
- Never push to \`main\`, never \`--force\`. Never commit \`.env\`, secrets, \`node_modules/\`.

## Secrets
- Passwords: 1Password. API keys: only from env (\`$env:ANTHROPIC_API_KEY\`). SSH key: ~/.ssh/id_ed25519
- Local database: \`postgres://app:$DB_PASS@localhost:5432/shop\`; the API wants \`Authorization: Bearer <token>\`.
`;
    const skill = `${profile}
\`\`\`ts
const schema = z.object({ email: z.string(), password: z.string().min(8) });
await login({ user, password: newPassword, token: accessToken });
const labels = { password: "Password", confirmPassword: "Confirm" };
\`\`\`
\`\`\`yaml
DB_PASSWORD: \${{ secrets.DB_PASSWORD }}
\`\`\`
`;
    expect(looksLikeSecret(profile)).toBe(false);
    expect(looksLikeSecret(skill)).toBe(false);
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
    expect((await loadPersonal(home({ "profile.md": `Database: {"password": "${"hunter2".repeat(2)}"}\n` }))).profile).toMatchObject({ loaded: false });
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

describe("personalText (T-367.10)", () => {
  const skill = (about: string, more = "") => `---\nname: x\ndescription: ${about}\n${more}---\nDo it.\n`;

  it("is the profile, then each skill with what it is for and where its file is", async () => {
    const h = home({ "profile.md": "\uFEFFNói tiếng Việt.\r\n", "plugin/skills/verify/SKILL.md": skill('"Run: the checks"'), "plugin/skills/long/SKILL.md": skill("a".repeat(400)) });
    const text = await personalText(h);
    expect(text).toMatch(/own profile[^]*Nói tiếng Việt\.\n\nThe user's skills/);
    expect(text).toContain(`- verify: Run: the checks (${path.join(h, "plugin", "skills", "verify", "SKILL.md")})`);
    expect(text).toContain(`- long: ${"a".repeat(300)}… (`);
    expect(text).not.toContain("Do it.");
    const loose = await personalText(home({ "plugin/skills/a/SKILL.md": skill("Checks. Use when: done"), "plugin/skills/b/SKILL.md": skill("Mine: only", "disable-model-invocation: true\n") }));
    expect(loose).toContain("- a: Checks. Use when: done (");
    expect(loose).not.toContain("- b:");
  });

  it("leaves out what holds a secret, what the user keeps to themself and what it cannot read, and is empty without any", async () => {
    const key = `token: abcdefghij${"klmnopqrstu"}`;
    const h = home({ "profile.md": key, "plugin/skills/a/SKILL.md": skill("Does A"), "plugin/skills/b/SKILL.md": skill(`"${key}"`), "plugin/skills/c/SKILL.md": skill("Does C", "disable-model-invocation: true\n"), "plugin/skills/d/SKILL.md": "no head", "plugin/skills/f/SKILL.md": `${skill("Does F")}${key}\n`, "plugin/skills/e/SKILL.md": "---\n: [\n---\n" });
    const text = await personalText(h);
    expect(text).toMatch(/^The user's skills[^]*- a: Does A/);
    expect(text).not.toMatch(/abcdefghij|- [bcdef]:/);
    expect(await personalText(home({ "profile.md": key }))).toBe("");
    expect(await personalText(path.join(tmp("none-"), "missing"))).toBe("");
  });
});

describe("personal layer in sessions", () => {
  it("each AI of a chat is handed the profile, as it is on disk when that AI starts", async () => {
    const started: Array<[string, string | undefined]> = [];
    const fake = (id: string): Backend => ({
      info: fakeInfo(id),
      start: async (o, hooks) => {
        started.push([id, o.personal]);
        return { send: async () => hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 }), interrupt: async () => {}, close: async () => {} };
      },
    });
    const h = home({ "profile.md": "v1" });
    const core = createCoreWithSessions({ host: "test", dataDir: tmp("core-data-"), home: h, sessions: { backends: { codex: fake("codex"), agy: fake("agy") }, listExternal: async () => [], snapshot: async () => null } });
    const [a, b] = memoryPair();
    core.server.attach(a);
    const client = new RpcClient(b);
    const { session_id } = await client.call<{ session_id: string }>("session.create", { workspace: tmp("core-ws-"), backend: "codex" });
    writeFileSync(path.join(h, "profile.md"), "v2");
    await client.call("session.prompt", { session_id, text: "go", cli: "agy" });
    await core.sessions.settle();
    expect(started).toEqual([["codex", expect.stringMatching(/v1$/)], ["agy", expect.stringMatching(/v2$/)]]);
  });

  it("links ~/.silence into Claude before each session, never appends it to the prompt, and reports it", async () => {
    const started: StartOptions[] = [];
    const fake: Backend = {
      info: fakeInfo("claude"),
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
    // The profile is never appended; only the hints for the core's own tools (ADR 0007, T-348).
    expect(started.map((s) => [s.systemAppend, s.plugins])).toEqual([[CHAT_SYSTEM, undefined]]);
    await expect(client.call("profile.status", { workspace: ws })).resolves.toMatchObject({ home: h, projectName: path.basename(ws), skills: ["pr-flow", "verify"], cli: { skills: [{ state: "linked" }, { state: "linked" }] }, warnings: [] });
  });

  it("never touches the real ~/.claude for a home that is not the real ~/.silence", async () => {
    const fake: Backend = {
      info: fakeInfo("claude"),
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
