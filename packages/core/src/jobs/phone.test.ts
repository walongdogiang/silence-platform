import { describe, expect, it } from "vitest";
import { phoneCheck, phoneDiff, phoneError, phoneJob, phonePlan, phoneSummary, phoneText } from "./phone.js";
import { PushError } from "./publish.js";
import { RpcFailure } from "../api/jsonrpc.js";
import { JobError, JobRefused } from "./runner.js";
import type { JobRecord, JobSummary } from "./types.js";

// Put together here so that no key-shaped text is in the repo.
const PW = "hunter2" + "hunter2";
const LOGIN = Buffer.from(`aladdin:${PW}`).toString("base64");
const BEGIN = `-----${"BEGIN"} PRIVATE KEY-----`;
const END = `-----${"END"} PRIVATE KEY-----`;
const BODY = Array.from({ length: 4 }, (_, i) => `FakeBody0NotAKey+/${i}`.repeat(4).slice(0, 64));

describe("phoneText", () => {
  it.each([
    `"password": "${PW}"`,
    `\\"password\\": \\"${PW}\\"`,
    `password: ${PW}`,
    `DB_PASS=${PW}`,
    `AWS_SECRET_ACCESS_KEY=${PW}`,
    `SECRET_KEY = "${PW}"`,
    `apiKey: '${PW}',`,
    `Server=db;Password=${PW};`,
    `<add><dbPassword>${PW}</dbPassword></add>`,
    `postgres://app:${PW}@db.local/shop`,
    `redis://:${PW}@db.local`,
    `use ${"sk_"}live_${PW}${PW} here`,
    `${"xox"}b-1234567890-${PW}`,
    `password:\n  ${PW}`,
    // Masked in the logs, so never shown here (T-293).
    `password => ${PW}`,
    `\\\\\\\\\\"token\\\\\\\\\\": \\\\\\\\\\"${PW}\\\\\\\\\\"`,
    `postgres://app:x/${PW}@db.local/shop`,
  ])("masks %s", (text) => {
    const out = phoneText(text);
    expect(out).toContain("[REDACTED]");
    expect(out).not.toContain(PW);
    expect(out.split("\n")).toHaveLength(text.split("\n").length);
  });

  it.each([
    `Authorization: Basic ${LOGIN}`,
    `curl -H "Authorization: Basic ${LOGIN}" https://a.b`,
    `{"Authorization":"Basic ${LOGIN}"}`,
    `apiKey="Authorization: Basic ${LOGIN}"`,
    `proxy_set_header Authorization "Basic ${LOGIN}";`,
    `Authorization: Basic\n  ${LOGIN}`,
    `Authorization: Basic ${LOGIN.slice(0, 14)}\n  ${LOGIN.slice(14)}`,
  ])("masks the login behind Basic: %s (T-338)", (text) => {
    const out = phoneText(text);
    expect(out).toContain("[REDACTED]");
    for (let i = 0; i + 8 <= LOGIN.length; i++) expect(out).not.toContain(LOGIN.slice(i, i + 8));
    expect(out.split("\n")).toHaveLength(text.split("\n").length);
  });

  it("still masks a key behind `Authorization: Basic`", () => {
    const out = phoneText(`Authorization: Basic ${BEGIN}\n${BODY.map((l) => l.slice(0, 30)).join("\n")}\n${END}`);
    expect(out).not.toContain("NotAKey");
  });

  it.each(["Use Basic authentication", "Basic auth", 'the Authorization "Basic auth" setting', "authorization: basic\nusername: bob", 'WWW-Authenticate: Basic realm="x"'])("leaves a sentence with Basic: %s", (text) => {
    expect(phoneText(text)).toBe(text);
  });

  it.each(["https://example.com:8080/a@b", "const rows = rows.map(line)", "compass: northwest-by-north", "pnpm test passes: everything works", "token: string", "Sửa mật khẩu ở màn Settings"])("leaves %s", (text) => {
    expect(phoneText(text)).toBe(text);
  });

  it("masks code after a secret's name as before, though the logs keep it now (T-293)", () => {
    expect(phoneText("password: getPassword()")).toBe("[REDACTED]");
    expect(phoneText("const token = randomBytes(32).toString('hex');")).toBe("const [REDACTED]");
  });

  it("is quick on one long line", () => {
    const t = Date.now();
    phoneText(`${"tokenpass".repeat(40_000)} ${"a:".repeat(20_000)}`);
    expect(Date.now() - t).toBeLessThan(3000);
  });
});

const head = "diff --git a/x b/x\nindex 1111111..2222222 100644\n--- a/x\n+++ b/x\n";
const signs = (d: string) => d.split("\n").map((l) => l[0] ?? "");

describe("phoneDiff", () => {
  it("gives a diff without secrets as it is", () => {
    const d = `${head}@@ -1,2 +1,2 @@\n a\n-b\n+c\n`;
    expect(phoneDiff(d)).toEqual({ diff: d });
  });

  it("masks a key of many lines, a value on the next line and both sides, and keeps every line", () => {
    const d = `${head}@@ -1,3 +1,${4 + BODY.length + 2} @@ password = "${PW}"\n password:\n-  ${PW}\n+  ${PW}x\n+${BEGIN}\n${BODY.map((l) => `+${l}\n`).join("")}+${END}\n+plain\n end\n`;
    const out = phoneDiff(d);
    expect(out.masked).toBe(true);
    expect(out.diff).not.toContain(PW);
    expect(out.diff).not.toContain("NotAKey");
    expect(out.diff).toContain("\n+plain\n end\n");
    expect(signs(out.diff)).toEqual(signs(d));
  });

  it("masks a login behind Basic, also over several lines, on both sides (T-338, T-340)", () => {
    const [a, b] = [LOGIN.slice(0, 14), LOGIN.slice(14)];
    const d = `${head}@@ -1,5 +1,6 @@\n Authorization: Basic\n-  ${LOGIN}\n+  ${a}\n+  ${b}\n plain\n-proxy_set_header Authorization "Basic ${LOGIN}";\n+proxy_set_header Authorization\n+  "Basic ${LOGIN}";\n end\n`;
    const out = phoneDiff(d);
    expect(out).toEqual({ masked: true, diff: `${head}@@ -1,5 +1,6 @@\n Authorization: Basic\n-  [REDACTED]\n+  [REDACTED]\n+  [REDACTED]\n plain\n-proxy_set_header Authorization "Basic [REDACTED]";\n+proxy_set_header Authorization\n+  "Basic [REDACTED]";\n end\n` });
  });

  it("masks what the whole file shows to be a secret, though its beginning is not in the diff (T-327.7)", () => {
    const line = (i: number) => `FakeBody0NotAKey+/x${i}Zz09`; // shorter than one that is found by itself
    const file = (last: string) => `one\n${BEGIN}\n${line(1)}\n${line(2)}\n${last}\n${END}\nend\n`;
    const d = `${head}@@ -4,2 +4,2 @@\n ${line(2)}\n-${line(3)}\n+${line(4)}\n`;
    expect(phoneDiff(d)).toEqual({ diff: d });
    const out = phoneDiff(d, { before: file(line(3)), after: file(line(4)) });
    expect(out.masked).toBe(true);
    expect(out.diff).not.toContain("NotAKey");
    expect(signs(out.diff)).toEqual(signs(d));
    const plain = `${head}@@ -1,2 +1,2 @@\n one\n-two\n+2\n`;
    expect(phoneDiff(plain, { before: "one\ntwo\n", after: "one\n2\n" })).toEqual({ diff: plain });
  });

  it("gives a diff with sentences about Basic as it is", () => {
    const d = `${head}@@ -1,3 +1,3 @@\n Use Basic authentication\n-authorization: basic\n+authorization: Basic\n enabled\n`;
    expect(phoneDiff(d)).toEqual({ diff: d });
  });

  it("masks the middle of a key", () => {
    const d = `${head}@@ -5,3 +5,3 @@\n ${BODY[0]}\n-${BODY[1]}\n+${BODY[2]}\n ${BODY[3]}\n\\ No newline at end of file\n`;
    const out = phoneDiff(d).diff;
    expect(out).not.toContain("NotAKey");
    expect(signs(out)).toEqual(signs(d));
  });

  it("does not take a line of the file for the end of a hunk", () => {
    const d = `${head}@@ -1,3 +1,1 @@\n---- a\n-@@ -1 +1 @@\n password=${PW}\n`;
    expect(phoneDiff(d).diff).toBe(d.replace(`password=${PW}`, "[REDACTED]"));
  });
});

const rec = {
  v: 1, id: "j1", root: "C:\\Users\\me\\shop", project: "shop", title: `Use password=${PW}`, goal: "g", criteria: [{ text: "c", met: true, note: `token: ${PW}` }], state: "needs_you", step: "cleaning", created_at: "2026-12-23T08:00:00.000Z", ended_at: "2026-12-23T09:00:00.000Z",
  base: "abc", git_dir: "C:\\Users\\me\\shop\\.git", reason: "question", detail: `Is "password": "${PW}" right?`, summary: "s", account: "me@example.com", refused: 2, usage: { input: 1, output: 2, usd: 3 },
  checks: { state: "passed", stale: true, tree: "t", changed: ["snap"], results: [{ command: "pnpm test", ok: true, ms: 1, output: `password=${PW}` }] },
  result: { ref: "refs/silence/jobs/j1", commit: "c1", finished: false, ignored: ["dist/a"], files: Array.from({ length: 400 }, (_, i) => ({ path: `f${i}`, change: "added", added: 1, removed: 0 })) },
} as unknown as JobRecord;

describe("phoneJob", () => {
  const events = Array.from({ length: 60 }, (_, i) => ({ ts: "t", kind: "say" as const, text: `${i} ${"x".repeat(990)} password=${PW}` }));
  const got = phoneJob({ job: rec, events, watch: [{ path: "scripts/a.ps1", why: "runs" }] }, true);

  it("sends chosen fields, masked", () => {
    const all = JSON.stringify(got);
    for (const no of [PW, "me@example.com", "Users", "refs/silence", '"base"', '"usage"', '"tree"', '"v"']) expect(all, no).not.toContain(no);
    expect(got.job).toMatchObject({ id: "j1", reason: "question", refused: 2, checks: { state: "passed", stale: true, changed: ["snap"] }, result: { finished: false, total: 400, ignored: ["dist/a"] } });
    expect(got.watch).toEqual([{ path: "scripts/a.ps1", why: "runs" }]);
  });

  it("cuts long lists, and texts only after masking", () => {
    expect(got.job.result!.files).toHaveLength(300);
    expect(got.events).toHaveLength(40);
    expect(got.events[0]!.text.length).toBe(1001);
    expect(got.events[0]!.text).not.toContain("hunter2");
  });

  it("sends until when a job waits and that it can go on, not what the core keeps for that (T-280.4)", () => {
    const wait = { since: "2026-12-24T20:00:00.000Z", until: "2026-12-24T23:00:00.000Z", retry_at: "2026-12-24T23:01:00.000Z" };
    const job = { ...rec, wait, paused: true, session: "5e55104e-0000-4000-8000-000000000001", worked_ms: 1, waited_ms: 2, restarts: 1, collected: true } as JobRecord;
    const { goal: _g, summary: _s, checks: _c, result: _r, ...rest } = job;
    for (const sent of [phoneJob({ job, events: [], watch: [] }, true).job, phoneSummary(rest as unknown as JobSummary)]) {
      expect(sent).toMatchObject({ wait, paused: true });
      expect(JSON.stringify(sent)).not.toMatch(/session|_ms|restarts|collected/);
    }
  });

  it("says what the phone may do, and names no folder of the user (T-280.7)", () => {
    const job = { ...rec, detail: `not there any more: ${rec.root}`, reason: "core_stopped" } as JobRecord;
    const sent = phoneJob({ job, events: [{ ts: "t", kind: "problem", text: `git in C:/Users/me/shop/.git failed` }], watch: [], left_ms: 5, rescuing: true }, false);
    expect(sent).toMatchObject({ allowed: false, left_ms: 5, rescuing: true, job: { detail: "not there any more: shop" }, events: [{ text: "git in shop/.git failed" }] });
    const told = (e: unknown) => {
      const { message, data } = phoneError(e);
      return { message, data };
    };
    const folder = "C:\\Users\\me\\shop";
    for (const e of [new Error(folder), new JobRefused([{ code: "verify_broken", message: folder }]), new JobError("folder_gone", folder)]) expect(JSON.stringify(told(e))).not.toContain("Users");
    expect(told(new Error("x")).data).toEqual({ code: "internal" });
    expect(told(new JobRefused([{ code: "busy", message: "x" }])).data).toEqual({ code: "busy" });
    expect(told(new RpcFailure(-32602, "goal is required"))).toEqual({ message: "goal is required", data: { code: "invalid" } });
    expect(phoneCheck({ ready: false, problems: [{ code: "busy", message: folder }], uncommitted: 1, checks: "none", root: folder, base: "abc", job: "j" }, { branch: "main", title: `password=${PW}`, on_github: true })).toEqual({ ready: false, problems: ["busy"], uncommitted: 1, checks: "none", job: "j", start: { branch: "main", title: "[REDACTED]", on_github: true } });
  });

  it("does the same for a line of the list", () => {
    const { goal: _g, summary: _s, checks: _c, result: _r, ...rest } = rec;
    expect(phoneSummary({ ...rest, checks: "passed", result: { ref: "r", commit: "c", finished: true, files: 2 } } as JobSummary)).toEqual({
      id: "j1", project: "shop", title: "Use [REDACTED]", state: "needs_you", step: "cleaning", reason: "question", created_at: rec.created_at, ended_at: rec.ended_at, checks: "passed", result: { finished: true, files: 2 },
    });
  });
});

describe("a push for the phone (T-280.14)", () => {
  const sha = "0123456789abcdef".repeat(3).slice(0, 40);
  const plan = { ready: true, repo: "acme/shop", public: true, branch: "job/x", base: "main", unpushed: [], more: 0, runs: [], secrets: [], title: "Use token: undefined", body: "password: getPassword()", token: "ab".repeat(32) };

  it("shows the text of the pull request word for word, and only when it may go out", () => {
    expect(phonePlan(plan, "set")).toEqual({ ...plan, pin: "set" });
    const bad = phonePlan({ ...plan, ready: false, token: undefined, problem: { code: "offline", message: "C:\\Users\\me" } }, "locked");
    expect(bad).toMatchObject({ ready: false, problem: "offline", pin: "locked" });
    expect(JSON.stringify(bad)).not.toMatch(/title|body|token|Users/);
  });

  it("masks the rest, but not a commit", () => {
    const got = phonePlan({ ...plan, ready: false, problem: { code: "secrets", message: "" }, unpushed: [{ commit: sha, title: `password=${PW}`, date: "d" }], runs: [`scripts/token=${PW}`], secrets: [{ file: `a/password=${PW}`, line: 3, commit: sha, kind: "API key" }] }, "none");
    expect(got.unpushed).toEqual([{ commit: sha, title: "[REDACTED]", date: "d" }]);
    expect(got.secrets).toEqual([{ file: "a/[REDACTED]", line: 3, commit: sha, kind: "API key" }]);
    expect(JSON.stringify(got)).not.toContain(PW);
  });

  it("says no with a code", () => {
    expect(phoneError(new PushError("push_failed", "C:\\Users\\me"))).toMatchObject({ message: "see Studio on the computer", data: { code: "push_failed" } });
  });
});
