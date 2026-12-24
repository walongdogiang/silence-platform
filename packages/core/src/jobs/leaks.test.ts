import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { findLeaks, isSettings, secretFile, textOf } from "./leaks.js";

// Put together here, so that no scanner takes this file for one that leaks.
const mix = (n: number) => "aB3dE5gH7jK9mN1pQ2rS4tU6vW8xY0zA".repeat(10).slice(0, n);
const PEM = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const base64 = (text: string) => Buffer.from(text).toString("base64");
const kinds = async (text: string, file = "src/a.ts") => (await findLeaks(text, isSettings(file)))!.map((l) => l.kind);

describe("what is taken for a secret", () => {
  it.each([
    ["Anthropic or OpenRouter key", `sk-ant-api03-${mix(40)}`],
    ["API key", `const k = 'sk-proj-${mix(40)}'`],
    ["API key", `"one\\nsk-proj-${mix(40)}"`],
    ["GitHub token", `ghp_${mix(36)}`],
    ["GitHub token", `"one\\nghp_${mix(36)}\\ntwo"`],
    ["GitHub token", `token=github_pat_${mix(60)}`],
    ["AWS key", `AKIA${"Q2W3E4R5T6Y7U8I9"}`],
    ["AWS key", `"one\\nAKIA${"Q2W3E4R5T6Y7U8I9"}"`],
    ["Google key", `"AIza${mix(35)}"`],
    ["Slack token", `xoxb-${mix(30)}`],
    ["webhook address", `https://hooks.slack.com/services/T0AA/B0BB/${mix(24)}`],
    ["Stripe key", `sk_live_${mix(24)}`],
    ["npm token", `//registry.npmjs.org/:_authToken=npm_${mix(36)}`],
    ["GitLab token", `glpat-${mix(20)}`],
    ["Azure key", `DefaultEndpointsProtocol=https;AccountKey=${mix(86)}==`],
    ["Azure key", `Endpoint=sb://x/;SharedAccessKey=${mix(43)}=`],
    ["signed token (JWT)", `eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.${mix(43)}`],
    ["login in an address", `postgres://app:${mix(12)}@db.example.com/shop`],
    ["private key", PEM],
    ["private key", `const key = "${PEM.trim().replaceAll("\n", "\\n")}";`],
    ["private key", `tls.key: ${base64(PEM)}`],
  ])("%s", async (kind, text) => {
    expect(await kinds(`first\n${text}\nlast`)).toEqual([kind]);
  });

  it.each([
    `const password = "hunter2hunter2";`,
    `password: "x7$kQ9mLp2vRt4"`,
    `password: "P@ssw0rd123"`,
    `password: "Winter-2024!"`,
    `{ "client_secret": "${mix(32)}" }`,
    `{\\"apiKey\\": \\"${mix(24)}\\"}`,
    `headers["x-api-key"] = '${mix(24)}'`,
    `const API_KEY: string = "${mix(20)}";`,
    `const API_KEY: &'static str = "${mix(20)}";`,
    `var apiKey string = "${mix(20)}"`,
    `public string Password { get; set; } = "${mix(20)}";`,
    `process.env.API_KEY ?? "${mix(20)}"`,
    `process.env["API_KEY"] || "${mix(20)}"`,
    `os.getenv("API_KEY", "${mix(20)}")`,
    `if (password === "${mix(20)}")`,
    `Authorization: Bearer ${mix(40)}`,
    `curl -H "X-Api-Key: ${mix(20)}" https://x`,
    `"Db": "Server=x;User Id=app;Password=${mix(20)};Encrypt=true"`,
    `fetch("https://x/y?access_token=${mix(20)}&a=1")`,
    `<password>${mix(20)}</password>`,
    `<add key="DbPassword" value="${mix(20)}" />`,
  ])("by its name: %s", async (text) => {
    expect(await kinds(`first\n${text}\nlast`)).toEqual(["password or key"]);
  });

  it("a value without quotes, where settings are written like that", async () => {
    const line = `DB_PASSWORD=${mix(20)}`;
    for (const f of [".env", "deploy/.env.production", "config.yml", "app.properties", "notes.md", "run.sh", "Dockerfile"]) expect(await kinds(line, f), f).toEqual(["password or key"]);
    const more = [`db:\r\n  password: ${mix(20)}\r\n`, `${line} # prod`, `password: ${mix(20)}  # prod`, `API_TOKEN=${mix(20)} node x.js`, `//registry.npmjs.org/:_auth=${mix(20)}`, `- name: DB_PASSWORD\n  value: ${mix(20)}`];
    for (const x of more) expect(await kinds(x, "a.yml"), x).toEqual(["password or key"]);
    expect(await kinds(line, "src/a.py"), "there it is a variable").toEqual([]);
  });

  it("text as PowerShell writes it", async () => {
    expect(await findLeaks(textOf(Buffer.from(`\ufeffone\r\n$env:TOKEN = "${mix(30)}"\r\n`, "utf16le")), false)).toEqual([{ kind: "password or key", line: 2, value: mix(30) }]);
  });

  it("the whole of a private key: the first line of an OpenSSH key is the same in all of them", async () => {
    const first = "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW";
    const value = async (rest: string) => (await findLeaks(`-----BEGIN OPENSSH ${"PRIVATE KEY"}-----\r\n${first}\r\n${rest}\r\n-----END`, false))![0]!.value;
    expect(await value(mix(60))).toBe(first + mix(60));
    expect(await value(mix(59))).not.toBe(await value(mix(60)));
  });

  it("says the line, and one value once", async () => {
    const text = `a\nb\nconst token = "ghp_${mix(36)}";\n\npassword: "${mix(16)}"`;
    expect((await findLeaks(text, false))!.map((l) => [l.line, l.kind, l.value])).toEqual([
      [3, "GitHub token", `ghp_${mix(36)}`],
      [5, "password or key", mix(16)],
    ]);
  });
});

describe("what is not", () => {
  it.each([
    "const token: string | undefined = undefined;",
    "token: getTokenFromStorage2(user1234567890),",
    'token: "getTokenFromStorage2"',
    'password: "password123"',
    'password: "changeme"',
    "password: ${{ secrets.DB_PASSWORD_2024_PROD }}",
    "DB_PASSWORD=${DB_PASSWORD_2024_PRODUCTION}",
    "API_KEY=<your-api-key-0123456789abc>",
    'secretName: "app-tls-2024-certificate"',
    '"@octokit/auth-token": "^5.0.0-beta.3"',
    'passwordHash: "9f86d081884c7d659a2feaa0c55ad015"',
    '"jobs.token": "the-access-token-v2-of-job-12"',
    'tokenUrl: "https://example.com/oauth2/token0123456789"',
    'const [password, setPassword] = useState("")',
    "fetch(`/api?token=${encodeURIComponent(token12345678)}`)",
    "Bearer authentication-with-a-long-word",
    "-----BEGIN PRIVATE KEY-----\\n…\\n-----END PRIVATE KEY-----",
    `-----BEGIN PUBLIC KEY-----\n${mix(64)}`,
    `tls.crt: ${base64(`-----BEGIN CERTIFICATE-----\n${mix(64)}`)}`,
    "AKIAIOSFODNN7EXAMPLE",
    "http://user:pass@localhost:8080/",
    "https://${user}:${password}@example.com",
    "http://localhost:3000/a@b",
    "npm_config_registry_and_some_more_words_in_a_row",
    "sk-loading-spinner-large-and-round",
    `integrity: sha512-${mix(86)}`,
  ])("%s", async (text) => {
    for (const file of ["src/a.ts", "a.yml", ".env"]) expect(await kinds(text, file), file).toEqual([]);
  });

  it("goes by the name of a file too", () => {
    for (const f of [".env", "deploy/.env.local", ".ENV", "certs/server.key", "a/id_ed25519", "home/.aws/credentials", "store.p12"]) expect(secretFile(f), f).toBe(true);
    for (const f of [".env.example", "a/.env.Sample", ".npmrc", "src/env.ts", "keys.md", "src/secrets.ts", "docs/secrets.md", "src/credentials/store.ts", "ca.pem", "id_ed25519.pub"]) expect(secretFile(f), f).toBe(false);
  });
});

describe("a long text", () => {
  it("is read to its end, across the pieces, with the right lines", async () => {
    const key = `ghp_${mix(36)}`;
    const text = (at: number, what: string) => `${"a".repeat(99)}\n`.repeat(Math.floor(at / 100)) + " ".repeat(at % 100) + what + "\n" + "c\n".repeat(100_000);
    const piece = 64 * 1024;
    for (const at of [piece - 20, piece, piece + 15_990, 3 * piece - 3, 700_000]) {
      const line = Math.floor(at / 100) + 1;
      expect(await findLeaks(text(at, key), false), String(at)).toEqual([{ kind: "GitHub token", line, value: key }]);
      // The name in one piece, the value in the next.
      expect(await findLeaks(text(at, `password = "${mix(24)}"`), false), String(at)).toEqual([{ kind: "password or key", line, value: mix(24) }]);
      expect((await findLeaks(text(at, PEM), false))!.length, String(at)).toBe(1);
    }
  });

  it("with a thousand of them is read to its end too; with far too many it is given up", async () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `ghp_${String(i).padStart(36, "a")}`).join("\n");
    expect((await findLeaks(lines(1000), false))!.length).toBe(1000);
    expect(await findLeaks(lines(6000), false)).toBeNull();
  });

  it("gives up in time, and says so", async () => {
    expect(await findLeaks("short", false, 0)).toBeNull();
    expect(await findLeaks("", false)).toEqual([]);
  });

  it("made to choke it does not stop the core for long", async () => {
    let longest = 0;
    let last = Date.now();
    const beat = setInterval(() => ((longest = Math.max(longest, Date.now() - last)), (last = Date.now())), 5);
    const bad = ["secret-", "-----BEGIN PRIVATE KEY-----", "sk-a", 'password="a1', "eyJa", "http://a:", "password: ", "secret(", "token,", ";token=", "<secret>", "Bearer ", "LS0tLS1CRUdJTi", "'token'", "secret value "];
    for (const x of bad) await findLeaks(x.repeat(Math.ceil(200_000 / x.length)), true);
    clearInterval(beat);
    expect(longest).toBeLessThan(2_000);
  });
});
