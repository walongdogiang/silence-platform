import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AuditLog } from "./audit.js";
import { EventLog } from "./eventLog.js";
import { readJsonl } from "./jsonl.js";
import { redact, redactValue } from "./redact.js";
import { listSnapshots, restoreSnapshot, takeSnapshot, KEEP_SNAPSHOTS } from "../git/snapshot.js";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "core-store-"));

describe("redact", () => {
  it("masks keys, tokens and bearer headers", () => {
    expect(redact("api_key=abcdefgh1234 rest")).toBe("[REDACTED] rest");
    expect(redact("use sk-ABCDEFGHIJKLMNOPQRST now")).toBe("use [REDACTED] now");
    expect(redact("Authorization: Bearer abc.def-ghi")).toContain("[REDACTED]");
    expect(redact("plain text")).toBe("plain text");
    expect(redactValue({ a: ["token: 12345678abc"], n: 3 })).toEqual({ a: ["[REDACTED]"], n: 3 });
  });

  // Fake keys, put together here so that no key-shaped text is in the repo.
  const body = "a1B2-c3D4_".repeat(6);
  const KEYS: Record<string, string> = {
    "Anthropic API": `sk-ant-api03-${body}AA`,
    "Anthropic OAuth": `sk-ant-oat01-${body}AA`,
    "OpenAI project": `sk-proj-${body}`,
    "OpenAI service account": `sk-svcacct-${body}`,
    OpenRouter: `sk-or-v1-${"0a1b2c3d".repeat(8)}`,
    "GitHub classic": `ghp_${"a1B2c3".repeat(6)}`,
    "GitHub fine-grained": `github_pat_${"a1B2c3".repeat(4)}_${"d4E5f6".repeat(9)}`,
    "AWS access key id": `AKIA${"A1B2".repeat(4)}`,
  };
  it.each(Object.entries(KEYS))("masks the whole key: %s", (_name, key) => {
    expect(redact(key)).toBe("[REDACTED]");
    expect(redact(`dùng ${key}, nhé`)).toBe("dùng [REDACTED], nhé");
    expect(redact(`{"key":"${key}"}`)).toBe('{"key":"[REDACTED]"}');
    expect(redact(`a\\n${key}\\nb`)).toBe("a\\n[REDACTED]\\nb"); // JSON inside a string: the line break is the two characters \n
  });

  it.each([
    "sk-learn-notes.md",
    "sk-loading-spinner-container-large",
    "sk-learn-random-forest-v2-notebook.ipynb",
    "feat/task-Add-OAuth2-login-for-Studio",
    "docs/risk-Catalog-V2-draft-for-review.md",
    "ghp_token and github_pat_ are prefixes",
    "AKIA is a prefix",
  ])("leaves ordinary text alone: %s", (text) => {
    expect(redact(text)).toBe(text);
  });
});

describe("EventLog", () => {
  it("appends with increasing seq, redacts, and survives a restart", async () => {
    const dir = tmp();
    const log = new EventLog(dir);
    await log.append("s1", { type: "session.start", cwd: "D:/x", backend: "claude", mode: "agent" });
    await Promise.all([log.append("s1", { type: "lesson", text: "hello" }), log.append("s1", { type: "lesson", text: "password=supersecret99" })]);
    const again = new EventLog(dir);
    await again.append("s1", { type: "session.backend", backendSessionId: "b-1" });
    const recs = await again.read("s1");
    expect(recs.map((r) => r.seq)).toEqual([1, 2, 3, 4]);
    expect(JSON.stringify(recs)).not.toContain("supersecret99");
    expect((await again.list())[0]).not.toHaveProperty("backendSessionId");
    const [sum] = await again.list("claude");
    expect(sum).toMatchObject({ id: "s1", backend: "claude", records: 4, backendSessionId: "b-1" });
  });

  it("skips a torn last line and rejects unsafe session ids", async () => {
    const dir = tmp();
    const log = new EventLog(dir);
    await log.append("s2", { type: "lesson", text: "a" });
    appendFileSync(log.file("s2"), '{"v":1,"seq":2,');
    expect((await readJsonl(log.file("s2"))).length).toBe(1);
    expect(() => log.file("../evil")).toThrow(/invalid session id/);
  });

  it("removes one chat's log and starts its seq again", async () => {
    const dir = tmp();
    const log = new EventLog(dir);
    await log.append("s3", { type: "session.start", cwd: "D:/x", backend: "claude", mode: "agent" });
    await log.append("s4", { type: "session.start", cwd: "D:/y", backend: "claude", mode: "agent" });
    await log.remove("s3");
    await log.remove("s3"); // already gone: no error
    expect((await log.list()).map((s) => s.id)).toEqual(["s4"]);
    expect(await log.read("s3")).toEqual([]);
    expect((await log.append("s3", { type: "lesson", text: "x" })).seq).toBe(1);
    await expect(log.remove("../evil")).rejects.toThrow(/invalid session id/);
  });
});

describe("AuditLog", () => {
  it("appends in order and filters by session", async () => {
    const audit = new AuditLog(tmp());
    await audit.append({ session: "a", kind: "tool", tool: "shell", detail: { command: "echo token=abcdefghijk" } });
    await audit.append({ session: "b", kind: "cost", usd: 0.01 });
    expect((await audit.query()).map((e) => e.kind)).toEqual(["tool", "cost"]);
    const [a] = await audit.query("a");
    expect(JSON.stringify(a)).not.toContain("abcdefghijk");
  });
});

describe("git snapshots", () => {
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();

  it("snapshots and restores without touching HEAD or the index", async () => {
    const root = tmp();
    git(root, "init", "-q");
    git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
    writeFileSync(path.join(root, "a.txt"), "one\n");
    git(root, "add", "a.txt");
    const headBefore = git(root, "rev-parse", "HEAD");
    const statusBefore = git(root, "status", "--porcelain");

    expect(await takeSnapshot(root, "sess", 1)).toBe("refs/silence/snap/sess/1");
    expect(git(root, "rev-parse", "HEAD")).toBe(headBefore);
    expect(git(root, "status", "--porcelain")).toBe(statusBefore);

    writeFileSync(path.join(root, "a.txt"), "two\n");
    await restoreSnapshot(root, "sess", 1);
    expect(readFileSync(path.join(root, "a.txt"), "utf8").replace(/\r\n/g, "\n")).toBe("one\n");
    await expect(restoreSnapshot(root, "sess", 9)).rejects.toThrow(/no snapshot/);
  });

  it("keeps the newest snapshots only, and returns null outside git", async () => {
    const root = tmp();
    git(root, "init", "-q");
    writeFileSync(path.join(root, "f.txt"), "x");
    const first = await takeSnapshot(root, "s", 1);
    // Turns 2..KEEP+1 as refs in one git call (T-183: a takeSnapshot each took ~1 s on Windows); the
    // last takeSnapshot does the pruning under test.
    const commit = git(root, "rev-parse", first!);
    const lines = Array.from({ length: KEEP_SNAPSHOTS }, (_, i) => `create refs/silence/snap/s/${i + 2} ${commit}\n`).join("");
    execFileSync("git", ["update-ref", "--stdin"], { cwd: root, input: lines });
    await takeSnapshot(root, "s", KEEP_SNAPSHOTS + 2);
    const turns = await listSnapshots(root, "s");
    expect(turns.length).toBe(KEEP_SNAPSHOTS);
    expect(turns[0]).toBe(3);
    expect(await takeSnapshot(tmp(), "s", 1)).toBeNull();
  });
});
