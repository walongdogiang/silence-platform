// One question to an AI beside every chat (T-367.10): what it is given, and that nothing of it stays behind, whatever goes wrong.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { CliNotFoundError, LoginNeeded, type Backend, type BackendEvent, type BackendHooks, type StartOptions, type ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import { oneCall } from "./oneCall.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const say = (text: string): BackendEvent => ({ type: "message", role: "assistant", content: [{ type: "text", text }], messageId: "m" });
const over = (stop: Extract<BackendEvent, { type: "turn.end" }>["stop"] = "completed"): BackendEvent => ({ type: "turn.end", stop, durationMs: 1 });
const ls: ToolCall = { callId: "c", kind: "shell", name: "shell", args: { command: "ls" }, raw: { tool: "shell", input: { command: "ls" } }, cwd: "" };

interface Asked {
  start: StartOptions;
  empty: boolean;
  prompt?: string;
  closed: number;
  quit?: boolean;
}

/** An AI that does `turn` with each message. `open`: before it has started. */
function fakeAi(turn: (h: BackendHooks, prompt: string) => void | Promise<void>, o: { id?: string; open?: () => Promise<void> } = {}) {
  const asked: Asked[] = [];
  const backend: Backend = {
    info: fakeInfo(o.id ?? "codex"),
    start: async (start, hooks) => {
      const a: Asked = { start, empty: readdirSync(start.cwd).length === 0, closed: 0 };
      asked.push(a);
      await o.open?.();
      return {
        send: async ({ text }) => {
          a.prompt = text;
          void turn(hooks, text);
        },
        interrupt: async () => {},
        close: async (c) => {
          a.closed++;
          a.quit = c?.quit === true;
        },
      };
    },
  };
  return { backend, asked };
}

const ask = (backend: Backend, timeoutMs = 5_000) => {
  const quota: unknown[] = [];
  const unasked: string[] = [];
  const call = oneCall(backend, { system: "SYS", prompt: "Q", timeoutMs }, { quota: (ev) => quota.push(ev), unasked: (cwd) => (unasked.push(cwd), { action: "go_on" }) });
  call.answer.catch(() => undefined);
  return { ...call, quota, unasked };
};

describe("oneCall", () => {
  it("asks in an empty folder with the AI's own model, refuses tools, and leaves nothing behind", async () => {
    let tool: unknown;
    const { backend, asked } = fakeAi(async (h) => {
      tool = await h.decide(ls);
      h.emit(say("let me see"));
      h.emit({ type: "usage", inputTokens: 5, outputTokens: 2, cacheRead: 0, cacheWrite: 0, usd: 0, usdKind: "none", model: "m1" });
      h.emit({ type: "ready", backendSessionId: "b", model: "m1", tools: [], backendVersion: "0", auth: { source: "x" } });
      h.emit(say("the answer"));
      h.emit(over());
    });
    const c = ask(backend);
    expect(await c.answer).toEqual({ text: "the answer", usage: { inputTokens: 5, outputTokens: 2, usd: 0 }, model: "m1" });
    await c.ended;
    expect(tool).toMatchObject({ action: "deny" });
    const [a] = asked;
    expect(a).toMatchObject({ empty: true, prompt: "Q", closed: 1, start: { mode: "ask", systemAppend: "SYS" } });
    // `projectConfig: false` stops every AI the user added, and sends agy through another check of itself.
    for (const key of ["model", "effort", "projectConfig", "coreTools", "personal"]) expect(a!.start, key).not.toHaveProperty(key);
    expect(existsSync(a!.start.cwd)).toBe(false);
  });

  it("takes the AI's own way to answer once when it has one", async () => {
    const { backend, asked } = fakeAi(() => {});
    let got: unknown;
    const c = ask({ ...backend, oneShot: async (o) => ((got = o), { text: "t", usage: { inputTokens: 0, outputTokens: 0, usd: 0 }, model: "small" }) });
    expect(await c.answer).toMatchObject({ text: "t", model: "small" });
    expect(got).toMatchObject({ system: "SYS", prompt: "Q" });
    expect(got).not.toHaveProperty("model");
    expect(asked).toEqual([]);
  });

  it("does not take an answer after a tool ran, which the core still judges", async () => {
    const c = ask(fakeAi((h) => void (h.unasked!([ls]), h.emit(say("x")), h.emit(over()))).backend);
    await expect(c.answer).rejects.toThrow(/used a tool/);
    expect(c.unasked).toHaveLength(1);
    await expect(ask(fakeAi((h) => void (h.emit({ type: "tool.start", callId: "c", name: "shell", args: {} }), h.emit(say("x")), h.emit(over()))).backend).answer).rejects.toThrow(/used a tool/);
  });

  it("takes the answer of an AI that told of a call, was refused it and went on (Codex tells before it asks)", async () => {
    const c = ask(fakeAi(async (h) => {
      h.emit({ type: "tool.start", callId: "c", name: "shell", args: {} });
      await h.decide({ ...ls, callId: "c#0" });
      h.emit({ type: "tool.end", callId: "c", ok: false, output: "", untrusted: false });
      h.emit(say("x"));
      h.emit(over());
    }).backend);
    expect(await c.answer).toMatchObject({ text: "x" });
  });

  it("when the time is up it ends the AI, also one that starts only later", async () => {
    const slow = fakeAi(() => {});
    const c = ask(slow.backend, 50);
    await expect(c.answer).rejects.toThrow(/took too long/);
    await c.ended;
    expect(slow.asked[0]).toMatchObject({ closed: 1, prompt: "Q" });
    expect(slow.asked[0]!.start.signal!.aborted).toBe(true);

    let go!: () => void;
    const late = fakeAi(() => {}, { open: () => new Promise((r) => (go = r)) });
    const d = ask(late.backend, 50);
    await expect(d.answer).rejects.toThrow(/took too long/);
    let gone = false;
    void d.ended.then(() => (gone = true));
    expect([gone, late.asked[0]!.closed]).toEqual([false, 0]);
    go();
    await d.ended;
    expect(late.asked[0]).toMatchObject({ closed: 1 });
    expect(late.asked[0]!.prompt).toBeUndefined();
  });

  it("says why there is no answer: quota (also as a finished turn), sign-in, not installed, an error, nothing said", async () => {
    const spent = ask(fakeAi((h) => void (h.emit({ type: "quota", status: "exhausted", resetsAt: 9 }), h.emit(say("You are out of quota")), h.emit(over()))).backend);
    await expect(spent.answer).rejects.toMatchObject({ code: "quota_exhausted", resetsAt: 9 });
    expect(spent.quota).toHaveLength(1);
    // As an AI over ACP says it, without a quota event.
    await expect(ask(fakeAi((h) => void (h.emit({ type: "error", code: "quota_exhausted", message: "429", retryable: false }), h.emit(over("quota")))).backend).answer).rejects.toMatchObject({ code: "quota_exhausted" });
    await expect(ask(fakeAi((h) => void (h.emit({ type: "error", code: "auth_required", message: "log in", retryable: false }), h.emit(over("error")))).backend).answer).rejects.toBeInstanceOf(LoginNeeded);
    const missing = fakeAi(() => {}, { open: () => Promise.reject(new CliNotFoundError("no codex")) });
    const c = ask(missing.backend);
    await expect(c.answer).rejects.toMatchObject({ code: "backend_not_found" });
    await c.ended;
    expect(existsSync(missing.asked[0]!.start.cwd)).toBe(false);
    await expect(ask(fakeAi((h) => void (h.emit({ type: "error", code: "internal", message: "boom", retryable: false }), h.emit(over("error")))).backend).answer).rejects.toThrow("boom");
    await expect(ask(fakeAi((h) => h.emit(over())).backend).answer).rejects.toThrow(/gave no answer/);
  });
});

/** A core whose only AIs are `backends`, with one chat in a worktree that changed a file. */
async function core(backends: Record<string, Backend>, home = tmp("one-home-")) {
  const root = path.join(tmp("one-parent-"), "shop");
  mkdirSync(root);
  git(root, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@t.invalid"], ["core.autocrlf", "false"]] as const) git(root, "config", k, v);
  writeFileSync(path.join(root, "a.txt"), "one\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "init");
  const dataDir = tmp("one-data-");
  const c = createCoreWithSessions({ host: "test", dataDir, home, sessions: { backends, listExternal: async () => [], snapshot: async () => null, worktreeBase: tmp("one-wt-"), aiCommitMessage: true } });
  const [a, b] = memoryPair();
  c.server.attach(a);
  const client = new RpcClient(b);
  const folders = new Map<string, string>();
  const chat = async (cli: string) => {
    const made = await client.call<{ session_id: string; folder: string }>("session.create", { workspace: root, backend: cli, worktree: "on" });
    writeFileSync(path.join(made.folder, "a.txt"), `one\n${cli}\n`);
    folders.set(made.session_id, made.folder);
    return made.session_id;
  };
  return { core: c, client, root, dataDir, chat, folders, merge: (id: string) => client.call<{ ok: boolean }>("worktree.merge", { session_id: id, title: "Add a line" }), subject: () => git(root, "log", "-1", "--format=%s", "HEAD^2") };
}

/** Of the starts of a fake, those that were no chat. */
const calls = (x: ReturnType<typeof fakeAi>) => x.asked.filter((a) => a.start.sessionId.startsWith("ask-"));

describe("without Claude", () => {
  it("the AI of the chat writes the message of the merge commit, and no other AI sees the diff", async () => {
    const first = fakeAi((h) => void (h.emit(say("feat: by the first")), h.emit(over())));
    const second = fakeAi((h) => void (h.emit(say("feat: by the second")), h.emit(over())), { id: "other" });
    const t = await core({ codex: first.backend, other: { ...second.backend, info: { ...second.backend.info, repoConfig: first.backend.info.repoConfig! } } });
    await expect(t.merge(await t.chat("other"))).resolves.toMatchObject({ ok: true });
    expect(t.subject()).toBe("feat: by the second");
    expect(calls(second)[0]!.prompt).toContain("+other");
    expect(calls(first)).toEqual([]);
  }, 120_000);

  it("an AI out of quota: the plain message, no other AI, and the next merge does not start it again", async () => {
    const first = fakeAi((h) => void (h.emit(say("feat: x")), h.emit(over())), { id: "agy" });
    const spent = fakeAi((h) => void (h.emit({ type: "quota", status: "exhausted", resetsAt: Date.now() + 60_000 }), h.emit(over())));
    const t = await core({ agy: first.backend, codex: spent.backend });
    const id = await t.chat("codex");
    await expect(t.merge(id)).resolves.toMatchObject({ ok: true });
    expect(t.subject()).toBe("5ilence: Add a line");
    const again = await t.chat("codex");
    writeFileSync(path.join(t.folders.get(again)!, "b.txt"), "b\n");
    await expect(t.merge(again)).resolves.toMatchObject({ ok: true });
    expect([calls(spent).length, calls(first).length]).toEqual([1, 0]);
    await expect(t.client.call("lesson.propose", { text: "x", cli: "codex" })).rejects.toThrow(/Codex is out of quota.*Pick another AI/);
  }, 120_000);

  it("a lesson is tried again at once after the user signed in; a merge tells of the quota once", async () => {
    let signedIn = false;
    const ai = fakeAi((h) => void (h.emit(say('{"summary":"s","edits":[]}')), h.emit(over())), { open: () => (signedIn ? Promise.resolve() : Promise.reject(new LoginNeeded("no", "run codex login"))) });
    const t = await core({ codex: ai.backend });
    await expect(t.client.call("lesson.propose", { text: "x" })).rejects.toThrow("run codex login");
    signedIn = true;
    await expect(t.client.call("lesson.propose", { text: "x" })).resolves.toMatchObject({ summary: "s" });

    const spent = fakeAi((h) => void (h.emit({ type: "quota", status: "exhausted" }), h.emit(over())));
    const u = await core({ codex: spent.backend });
    let told = 0;
    u.client.onNotification((_m, p) => void ((p as { event?: { type?: string } }).event?.type === "quota" && told++));
    await u.merge(await u.chat("codex"));
    expect(told).toBe(1);
  }, 120_000);

  it("a lesson is written by the AI that was named, else by one that is there, and a file with a secret is not sent", async () => {
    const home = tmp("one-home-");
    const key = `password = ${"abcdefghij"}${"klmnopqrstu"}`;
    writeFileSync(path.join(home, "profile.md"), `# Me\n${key}\n`);
    mkdirSync(path.join(home, "plugin", "skills", "verify"), { recursive: true });
    writeFileSync(path.join(home, "plugin", "skills", "verify", "SKILL.md"), "RUN-CHECKS\n");
    const reply = JSON.stringify({ summary: "s", edits: [{ file: "profile.md", content: "# gone\n", reason: "r" }, { file: "plugin/skills/verify/SKILL.md", content: "RUN-ALL\n", reason: "r" }] });
    const one = fakeAi((h) => void (h.emit(say(reply)), h.emit(over())));
    const two = fakeAi((h) => void (h.emit(say(reply)), h.emit(over())), { id: "agy" });
    const t = await core({ codex: one.backend, agy: two.backend }, home);
    const p = await t.client.call<{ edits: Array<{ file: string }>; warnings: string[] }>("lesson.propose", { text: "run all", cli: "agy" });
    expect(p.edits.map((e) => e.file)).toEqual(["plugin/skills/verify/SKILL.md"]);
    expect(p.warnings).toEqual([expect.stringMatching(/did not see it: profile\.md$/)]);
    const { prompt, start } = calls(two)[0]!;
    expect(prompt).toContain("RUN-CHECKS");
    expect(prompt).not.toContain("abcdefghij");
    expect(start).not.toHaveProperty("model");
    expect(calls(one)).toEqual([]);
    await t.client.call("lesson.propose", { text: "again" });
    expect(calls(one)).toHaveLength(1);
    await expect(t.client.call("lesson.propose", { text: "x", cli: "claude" })).rejects.toThrow(/claude/);
  }, 120_000);

  it("counts as work of that AI until its process is gone; a harmless command it ran unasked does not turn it off; quitting ends it", async () => {
    let judged: unknown;
    const ai = fakeAi((h) => void (judged = h.unasked!([ls])));
    const t = await core({ codex: ai.backend });
    const asked = t.client.call("lesson.propose", { text: "x" });
    asked.catch(() => undefined);
    await expect.poll(() => judged).toEqual({ action: "go_on" });
    expect(t.core.sessions.cliBusy("codex")).toBe(1);
    await t.core.sessions.shutdown();
    await expect(asked).rejects.toThrow(/quitting/);
    expect(calls(ai)[0]).toMatchObject({ closed: 1, quit: true });
    expect(t.core.sessions.cliBusy("codex")).toBe(0);
    expect(readFileSync(path.join(t.dataDir, "audit.jsonl"), "utf8")).toMatch(/"unasked_call"/);
  }, 120_000);
});
