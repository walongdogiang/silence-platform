// T-293: `"password": "…"`, `AWS_SECRET_ACCESS_KEY=…`, `postgres://user:pass@…` in what goes to the disk; code stays.
// Every secret is fake and put together here, so that no key-shaped text is in the repo.
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { JobStore } from "../jobs/store.js";
import type { JobRecord } from "../jobs/types.js";
import { AuditLog } from "./audit.js";
import { ChatLog } from "./chatLog.js";
import { EventLog } from "./eventLog.js";
import { redact, redactValue } from "./redact.js";

const PW = "hunter2" + "hunter2";
const AWS = `wJalr/${"FakeKey7".repeat(4)}+x`;
const WORDS = "correcthorse" + "battery";
/** As JSON text, `n` times over. */
const json = (s: string, n: number): string => (n ? json(JSON.stringify({ out: s }), n - 1) : s);

const MASKED: Array<[text: string, secret: string]> = [
  [`{"password": "${PW}", "user": "me"}`, PW],
  [`{"password":"${WORDS}"}`, WORDS],
  [`{"password": "pin12"}`, "pin12"],
  [`{"db": {"password": "my ${PW} is"}}`, PW],
  [`{"password": "ab\\"${PW}"}`, PW],
  [`{'clientSecret': '${PW}'}`, PW],
  [`"password": "${PW}`, PW], // cut off
  [`password: "correct1 ${PW}"`, PW],
  [`AWS_SECRET_ACCESS_KEY=${AWS}`, AWS],
  [`$env:AWS_SECRET_ACCESS_KEY = "${AWS}"`, AWS],
  [`export DB_PASS=${WORDS}`, WORDS],
  [`DB_PASS=Zx,${PW};x`, PW],
  [`SECRET_KEY = "${PW}"`, PW],
  [`postgres://app:${PW}@db.local/shop`, PW],
  [`postgres://app:p@${PW}@db.local/shop`, PW],
  [`postgres://app:x/${PW}@db.local/shop`, PW],
  [`redis://:${PW}@db.local`, PW],
  [`psql postgres://app:${PW}…`, PW],
  [`use ${"sk_"}live_${PW}${PW} here`, PW],
  [`${"xox"}b-1234567890-${PW}`, PW],
  [`password: hash("${PW}")`, PW],
  [`password: hash("${WORDS}")`, WORDS],
  [`password: getPassword(),token:"${PW}"`, PW],
  [`password:"[REDACTED]",token=${WORDS}`, WORDS],
  ["DB_PASS=>A6OGxV!", "A6OGxV"],
  ["DB_PASS==-frDqgr", "frDqgr"],
  [`password='ab12cd34'\\''${PW}'`, PW],
  [`IDENTIFIED BY x, password = 'ab12cd34''${PW}'`, PW],
  ["postgres://u:0?.JUA3h@h/d", "JUA3h"],
  [`{"url":"postgres:\\/\\/app:${PW}@db.local\\/shop"}`, PW],
  ['{"password": "qwerty"}', "qwerty"],
  ['{"password":"P@$!xY"}', "P@$"],
  // They look like code.
  ["DB_PASSWORD=nc(NRji2", "nc(NRji2"],
  ["POSTGRES_PASSWORD: aV(kd.zP?q", "aV(kd"],
  ["password: R(F)qtncWp", "qtncWp"],
  ["Server=db;User Id=sa;Password=MyPassword;", "MyPassword"],
  ["MYSQL_ROOT_PASSWORD=mypassword;", "mypassword"],
  ["use password: MySecretPassword, then log in", "MySecretPassword"],
  ["password: Summer.Winter;", "Winter"],
  ["password: config.Winterfell", "Winterfell"],
  ["password: {Winterabc}", "Winterabc"],
  [`os.environ["DB_PASSWORD"] = "${PW}"`, PW],
  [`const password: string = "${PW}"`, PW],
  [`var password string = "${PW}"`, PW],
  ["DB_PASS='correct horse battery'", "horse"],
  ['"password": "P@ss w0rd!"', "w0rd"],
  [`https://user:${PW}@github.com/a/b`, PW],
];

describe("redact: named secrets", () => {
  it.each(MASKED)("masks %s", (text, secret) => {
    for (const n of [0, 1, 2, 3]) {
      const out = redact(json(text, n));
      expect(out, out).toContain("[REDACTED]");
      expect(out).not.toContain(secret);
      expect(redact(out)).toBe(out);
    }
  });

  it("keeps what is around the secret, so that a log can still be read", () => {
    expect(redact(`{"user":"me","password":"${PW}","port":5432}`)).toBe('{"user":"me","password":"[REDACTED]","port":5432}');
    expect(redact(json(`{"password":"${PW}","port":5432}`, 1))).toBe(json('{"password":"[REDACTED]","port":5432}', 1));
    expect(redact(json(`AWS_SECRET_ACCESS_KEY=${AWS}\nAWS_REGION=eu`, 1))).toBe(json("AWS_SECRET_ACCESS_KEY=[REDACTED]\nAWS_REGION=eu", 1));
    expect(redact(`psql postgres://app:${PW}@db.local/shop -c x`)).toBe("psql postgres://app:[REDACTED]@db.local/shop -c x");
  });

  it.each([
    "password: getPassword()",
    "password: getPassword(),",
    "token: string",
    "token: string | undefined;",
    "export function save(token: string): void {",
    "const secret = await loadSecret()",
    'passwordField: "Enter your password"',
    '"password": "Enter your password"',
    '"password": "string"',
    '"token": "ident"',
    "password: this.config.password,",
    "const token = process.env.API_TOKEN;",
    "login({ user, password: newPassword, token: accessToken, x })",
    "let token = HANDLE::default();",
    "tokenHash: sha256(token).toString(16),",
    "const tokens = m[1]!.split(x);",
    '"tokens": 200000, "max_tokens": 1234567890',
    '"tokenizer": "cl100k_base"',
    'password: "${DB_PASSWORD}"',
    "TOKEN: ${{ secrets.NPM_TOKEN }}",
    "Authorization: token $GITHUB_TOKEN",
    "https://${user}:${token}@github.com/a/b",
    "https://<user>:<password>@host",
    "http://localhost:5173/a@b",
    "First pass: everything works, second pass: nothing",
    "compass: northwest-by-north",
    "http://localhost:${port}/@vite/client",
    "[http://localhost:3000](http://localhost:3000/@x)",
    "http://[::1]:5173/@vite/client",
    "see http://localhost:3000\\nmail:me@x.com",
    "file://c:/img/icon@2x.png",
    "PWD=/home/user/project1",
    "OLDPWD=/d/work/5ilence2",
    "--- PASS: TestLogin1234 (0.00s)",
    'console.log("token: ", token2)',
    'url + "?token=" + token1',
    'fetch(url, { credentials: "same-origin" })',
    'if (token === "undefined") return',
    '"resetPassword": "/auth/reset-password"',
    "npm_config_user_agent and hf_hub_download",
    "Sửa mật khẩu ở màn Settings",
  ])("leaves %s", (text) => {
    for (const n of [0, 1, 2]) expect(redact(json(text, n))).toBe(json(text, n));
  });

  it("leaves a call with a harmless text in it", () => {
    for (const text of ['const token = randomBytes(32).toString("base64url");', 'password = os.getenv("DB_PASSWORD")']) expect(redact(text)).toBe(text);
  });

  it("takes a value of many megabytes", () => {
    expect(redact(`DB_PASS=${"aB3/".repeat(4_000_000)} x`)).toBe("DB_PASS=[REDACTED] x");
  });

  it("is quick on large and hostile text", () => {
    const n = 500_000;
    const many = (s: string) => s.repeat(Math.ceil(n / s.length));
    const texts: Record<string, string> = {
      code: many("const token = getToken(user, 1);\n"),
      "quotes left open": many('token:"'),
      "every kind of quote left open": many(`token:"token:'token:\\"token:\\'token:\\\\\\"`),
      "one quote left open": `token:"${many("a b ")}`,
      sentences: many('token:"a b '),
      "masked before": many('token:"[REDACTED]",'),
      backslashes: `token:${many("\\")}`,
      "one long value": `token: "${many("aB3/")}"`,
      "one long bare value": `DB_PASS=${many("aB3/")}`,
      "names only": many("password-"),
      "names in a row": many("tokenpass"),
      "addresses left open": many("postgres://u:pp"),
      "one long address": `postgres://u:${many("p")}`,
      spaces: `token${many(" ")}`,
      "line breaks": `token:${many("\n")}`,
      "half tokens": many("eyJaaaaaaaaaaaa"),
      dots: many("SG.aaaaaaaaaaaaaaaaaa"),
    };
    const slow: string[] = [];
    for (const [name, text] of Object.entries(texts)) {
      const t0 = performance.now();
      redact(text);
      const ms = Math.round(performance.now() - t0);
      if (process.env.REDACT_TIMES) console.log(name, ms);
      if (ms > 4000) slow.push(`${name}: ${ms} ms`); // ~1 s here at worst; one that grows with the square takes minutes
    }
    expect(slow).toEqual([]);
  }, 60_000);
});

describe("redactValue: the name next to the value", () => {
  it("masks a field named after a secret, and an environment variable of a repo's config", () => {
    expect(redactValue({ password: PW, tool: "shell", inputTokens: 12345678 })).toEqual({ password: "[REDACTED]", tool: "shell", inputTokens: 12345678 });
    expect(redactValue([{ kind: "env", name: "DB_PASSWORD", detail: PW }])).toEqual([{ kind: "env", name: "DB_PASSWORD", detail: "[REDACTED]" }]);
    const plain = [{ kind: "env", name: "NODE_ENV", detail: "production1" }, { name: "token", detail: "${TOKEN}" }, { secret: "Enter your secret" }];
    expect(redactValue(plain)).toEqual(plain);
  });
});

describe("what is written to the disk", () => {
  const text = [`{"password": "${PW}"}`, json(`{"password": "${PW}"}`, 2), `AWS_SECRET_ACCESS_KEY=${AWS}`, `postgres://app:${PW}@db/shop`, "password: getPassword()"].join("\n");
  const check = (file: string) => {
    const got = readFileSync(file, "utf8");
    expect(got).toContain("getPassword()");
    expect(got).toContain("AWS_SECRET_ACCESS_KEY=[REDACTED]");
    expect(got).not.toContain(PW);
    expect(got).not.toContain(AWS);
  };
  const dir = mkdtempSync(path.join(os.tmpdir(), "core-redact-"));

  it("chat log", async () => {
    const log = new ChatLog(dir);
    await log.append("c1", { type: "user", turn: 1, text });
    check(log.file("c1"));
  });
  it("event log", async () => {
    const log = new EventLog(dir);
    await log.append("s1", { type: "verify", ok: false, commands: ["x"], output: text });
    check(log.file("s1"));
  });
  it("audit", async () => {
    const audit = new AuditLog(dir);
    await audit.append({ session: "a", kind: "tool", detail: { command: text } });
    check(audit.file);
  });
  it("away job: record and events", async () => {
    const jobs = new JobStore(dir);
    jobs.save({ v: 1, id: "j1", goal: text } as JobRecord);
    await jobs.log("j1", { kind: "say", text });
    check(path.join(jobs.dir("j1"), "job.json"));
    check(path.join(jobs.dir("j1"), "events.jsonl"));
  });
});
