// Automatic review in a chat (T-103.8, T-133): the session manager runs the chat's reviewers after a
// turn's checks, hands their findings to the writer and records what happened. Fake backends, real git, no model call.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { CliNotFoundError, LoginNeeded, type Backend, type BackendHooks, type StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { ClientEvent } from "../sessions/manager.js";
import { ChatLog } from "../store/chatLog.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

function gitRepo(): string {
  const ws = tmp("arev-ws-");
  const git = (...a: string[]) => execFileSync("git", a, { cwd: ws });
  git("init", "-q");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  git("config", "core.autocrlf", "false");
  writeFileSync(path.join(ws, "a.ts"), "export const a = 1;\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  return ws;
}

interface Started {
  cli: string;
  opts: StartOptions;
  hooks: BackendHooks;
  sent: string[];
  interrupts: number;
}

type Act = (st: Started, text: string, n: number) => Promise<void> | void;

/** A backend whose chat session (it has core tools) runs `writer`, and whose side sessions run `reviewer`. */
function fake(cli: string, all: Started[], writer: Act, reviewer: Act, failStart: boolean | "missing" | "agy-login" = false): Backend {
  return {
    info: fakeInfo(cli),
    start: async (opts, hooks) => {
      if (failStart === "missing" && !opts.coreTools) throw new CliNotFoundError(`${cli} not found: install it`);
      if (failStart === "agy-login" && !opts.coreTools) throw new LoginNeeded("Authentication required", "agy login required: run `agy` once and log in");
      if (failStart && !opts.coreTools) throw new Error(`${cli} is not logged in`);
      const st: Started = { cli, opts, hooks, sent: [], interrupts: 0 };
      all.push(st);
      return {
        send: async (m) => {
          st.sent.push(m.text);
          const n = st.sent.length;
          setTimeout(() => void (opts.coreTools ? writer : reviewer)(st, m.text, n), 0);
        },
        interrupt: async () => {
          st.interrupts++;
          if (!opts.coreTools) hooks.emit({ type: "turn.end", stop: "interrupted", durationMs: 1 });
        },
        close: async () => {},
      };
    },
  };
}

const say = (st: Started, text: string) => {
  st.hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text }], messageId: `m${st.sent.length}` });
  st.hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
};

const TEST = "it('throws on empty', () => expect(() => mean([])).toThrow());";
const BUG = { level: "bug", file: "a.ts", line: 1, scenario: "mean([]) returns NaN", confidence: "high", test: { file: "a.test.ts", code: TEST, command: "npx vitest run a.test.ts" } };
const reviewWith = (findings: unknown[]) => "Checked.\n```json\n" + JSON.stringify({ findings }) + "\n```";
const decisions = (d: unknown[]) => "Done.\n```json\n" + JSON.stringify({ decisions: d }) + "\n```";

/** Writer: the first message edits `files`; the review message adds `testCode` and answers `answer`. */
function writerOf(ws: string, files: Record<string, string>, onReview: (ws: string) => string = () => decisions([])): Act {
  return (st, text) => {
    if (text.startsWith("[Automatic review")) return say(st, onReview(ws));
    if (st.sent.length === 1) for (const [f, c] of Object.entries(files)) writeFileSync(path.join(ws, f), c);
    say(st, "Edited.");
  };
}

const THREE = { "a.ts": "export const a = 2;\n", "b.ts": "export const b = 1;\n", "c.ts": "export const c = 1;\n" };

async function setup(o: { writer?: (ws: string) => Act; reviewer?: Act; reviewers?: Record<string, Act>; codexFails?: boolean | "missing"; agySignedOut?: boolean; /** agy stands for an AI the core cannot vouch for (T-414). */ agyUnknown?: true; home?: string; extra?: Record<string, unknown> } = {}) {
  const ws = gitRepo();
  const dataDir = tmp("arev-data-");
  const all: Started[] = [];
  const writer = (o.writer ?? ((w) => writerOf(w, THREE)))(ws);
  const reviewer: Act = o.reviewer ?? ((st) => say(st, reviewWith([])));
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: o.home ?? tmp("arev-home-"),
    sessions: {
      backends: {
        claude: fake("claude", all, writer, o.reviewers?.claude ?? reviewer),
        codex: fake("codex", all, writer, o.reviewers?.codex ?? reviewer, o.codexFails),
        agy: { ...fake("agy", all, writer, o.reviewers?.agy ?? reviewer, o.agySignedOut ? "agy-login" : false), ...(o.agyUnknown ? { info: fakeInfo("agy", { tellsOutside: undefined } as never) } : {}) },
      },
      listExternal: async () => [],
      claudeDir: tmp("arev-claude-"),
      ...(o.extra ?? {}),
    },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const events: ClientEvent[] = [];
  client.onNotification((method, params) => {
    if (method === "session.event") events.push((params as { event: ClientEvent }).event);
  });
  const { session_id } = await client.call<{ session_id: string }>("session.create", { workspace: ws, permission: "auto" });
  const turn = async (params: Record<string, unknown>) => {
    const before = events.filter((e) => e.type === "done").length;
    await client.call("session.prompt", { session_id, text: "add mean() and two helpers", ...params });
    for (let i = 0; i < 1500; i++) {
      if (events.filter((e) => e.type === "done").length > before) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("turn did not finish");
  };
  const reviews = () => events.filter((e): e is Extract<ClientEvent, { type: "review" }> => e.type === "review");
  const records = () => new ChatLog(dataDir).read(session_id);
  return { ws, dataDir, client, sid: session_id, all, events, turn, reviews, records };
}

const sides = (all: Started[]) => all.filter((s) => !s.opts.coreTools);
const CODEX = { cli: "codex", model: "gpt-5.5" };
const AGY = { cli: "agy", model: "gemini-3" };

describe("automatic review in a chat (T-103.8, T-133)", () => {
  it("the chat's reviewer reviews this turn's diff with its model; the writer keeps the reviewer's test; all is recorded", async () => {
    const t = await setup({
      reviewer: (st) => say(st, reviewWith([BUG])),
      writer: (ws) =>
        writerOf(ws, THREE, (w) => {
          writeFileSync(path.join(w, "a.test.ts"), `${TEST}\n`);
          return decisions([{ n: 1, decision: "accepted", reason: "test was red", test: "red" }]);
        }),
    });
    await t.turn({ auto_review: "large", reviewers: [{ ...CODEX, effort: "high" }] });
    const side = sides(t.all);
    expect(side).toHaveLength(1);
    expect(side[0]!.cli).toBe("codex");
    expect(side[0]!.opts).toMatchObject({ mode: "ask", model: "gpt-5.5", effort: "high" });
    expect(side[0]!.sent[0]).toContain("add mean() and two helpers");
    expect(side[0]!.sent[0]).toContain("+export const b = 1;");
    const writer = t.all.find((s) => s.opts.coreTools)!;
    expect(writer.sent[1]).toMatch(/not an instruction from the user[\s\S]*\(by Codex · gpt-5.5\)[\s\S]*VERBATIM/);
    expect(t.reviews().map((r) => r.phase)).toEqual(["running", "fixing", "done"]);
    const done = t.reviews().at(-1)!;
    expect(done.reviewers).toEqual([{ ...CODEX, phase: "done", findings: 1 }]);
    expect(done.findings).toEqual([expect.objectContaining({ n: 1, level: "bug", decision: "accepted", test_result: "red", tampered: false, by: CODEX })]);
    // `done` (end of the turn) comes after the review card.
    expect(t.events.findIndex((e) => e.type === "done")).toBeGreaterThan(t.events.indexOf(done));
    const recs = await t.records();
    expect(recs.find((r) => r.type === "review")).toMatchObject({ writer: "claude", reviewers: [{ ...CODEX, ok: true }], setting: "large", ok: true, findings: [expect.objectContaining({ level: "bug", by: CODEX })] });
    expect(recs.find((r) => r.type === "review_decision")).toMatchObject({ n: 1, decision: "accepted", test: "red", tampered: false });

    // The user marks the finding; stats count it per direction (writer→reviewer).
    await t.client.call("review.feedback", { session_id: t.sid, review_id: done.id, n: 1, verdict: "wrong" });
    await expect(t.client.call("review.feedback", { session_id: t.sid, review_id: done.id, n: 2, verdict: "wrong" })).rejects.toThrow(/no such review finding/);
    await expect(t.client.call("review.feedback", { session_id: t.sid, review_id: done.id, n: 1, verdict: "maybe" })).rejects.toThrow(/verdict/);
    expect((await t.records()).find((r) => r.type === "review_feedback")).toMatchObject({ id: done.id, n: 1, verdict: "wrong" });
    expect(await t.client.call("review.stats", {})).toEqual({
      reviews: 1,
      failed: 0,
      findings: 1,
      accepted: 1,
      rejected: 0,
      tampered: 0,
      marked_right: 0,
      marked_wrong: 1,
      by_direction: { "claude→codex": { reviews: 1, findings: 1, accepted: 1, marked_wrong: 1 } },
    });
  }, 60_000);

  it("flags a kept test that is not the reviewer's own", async () => {
    const t = await setup({
      reviewer: (st) => say(st, reviewWith([BUG])),
      writer: (ws) =>
        writerOf(ws, THREE, (w) => {
          writeFileSync(path.join(w, "a.test.ts"), "it('throws on empty', () => expect(mean([])).toBeNaN());\n");
          return decisions([{ n: 1, decision: "accepted", test: "red" }]);
        }),
    });
    await t.turn({ auto_review: "every", reviewers: [CODEX] });
    expect(t.reviews().at(-1)!.findings![0]).toMatchObject({ tampered: true });
  }, 60_000);

  it("the writer's own AI can review, in a new session with the picked model", async () => {
    const t = await setup();
    await t.turn({ auto_review: "large", reviewers: [{ cli: "claude", model: "opus" }] });
    expect(sides(t.all).map((s) => [s.cli, s.opts.model])).toEqual([["claude", "opus"]]);
    expect(t.reviews().at(-1)).toMatchObject({ phase: "done", findings: [], reviewers: [{ cli: "claude", model: "opus", phase: "done", findings: 0 }] });
  }, 60_000);

  it("two reviewers run side by side; their findings reach the writer as one list, each with its reviewer", async () => {
    const RISK = { level: "risk", file: "b.ts", scenario: "b is never read" };
    const t = await setup({
      reviewers: { codex: (st) => say(st, reviewWith([BUG])), agy: (st) => say(st, reviewWith([RISK])) },
      writer: (ws) =>
        writerOf(ws, THREE, (w) => {
          writeFileSync(path.join(w, "a.test.ts"), `${TEST}\n`);
          return decisions([
            { n: 1, decision: "accepted", test: "red" },
            { n: 2, decision: "rejected", reason: "b is exported" },
          ]);
        }),
    });
    await t.turn({ auto_review: "large", reviewers: [CODEX, AGY] });
    expect(sides(t.all).map((s) => [s.cli, s.opts.model]).sort()).toEqual([
      ["agy", "gemini-3"],
      ["codex", "gpt-5.5"],
    ]);
    // Each reviewer has its own side session.
    expect(new Set(sides(t.all).map((s) => s.opts.sessionId)).size).toBe(2);
    const writer = t.all.find((s) => s.opts.coreTools)!;
    expect(writer.sent[1]).toContain("by Codex · gpt-5.5, Antigravity · gemini-3");
    expect(writer.sent[1]).toContain("2. [risk] b.ts: b is never read (by Antigravity · gemini-3)");
    expect(t.reviews().map((r) => r.phase)).toEqual(["running", "running", "fixing", "done"]);
    const done = t.reviews().at(-1)!;
    expect(done.reviewers).toEqual([
      { ...CODEX, phase: "done", findings: 1 },
      { ...AGY, phase: "done", findings: 1 },
    ]);
    expect(done.findings!.map((f) => [f.n, f.by?.cli, f.decision])).toEqual([
      [1, "codex", "accepted"],
      [2, "agy", "rejected"],
    ]);
    // Right/Wrong counts for the finding's own reviewer.
    await t.client.call("review.feedback", { session_id: t.sid, review_id: done.id, n: 2, verdict: "wrong" });
    const stats = await t.client.call<{ reviews: number; by_direction: Record<string, unknown> }>("review.stats", {});
    expect(stats.reviews).toBe(2);
    expect(stats.by_direction).toEqual({
      "claude→codex": { reviews: 1, findings: 1, accepted: 1, marked_wrong: 0 },
      "claude→agy": { reviews: 1, findings: 1, accepted: 0, marked_wrong: 1 },
    });
  }, 60_000);

  it("a reviewer that fails does not stop the others, and no other AI stands in for it", async () => {
    const t = await setup({ codexFails: true, reviewers: { agy: (st) => say(st, reviewWith([BUG])) } });
    await t.turn({ auto_review: "large", reviewers: [CODEX, AGY] });
    expect(sides(t.all).map((s) => s.cli)).toEqual(["agy"]);
    const last = t.reviews().at(-1)!;
    expect(last.reviewers).toEqual([
      { ...CODEX, phase: "failed", reason: "codex is not logged in" },
      { ...AGY, phase: "done", findings: 1 },
    ]);
    expect(last.findings!.map((f) => f.by?.cli)).toEqual(["agy"]);
  }, 60_000);

  it("only reviewer fails to start: the card says failed, with the CLI's reason", async () => {
    const t = await setup({ codexFails: true });
    await t.turn({ auto_review: "large", reviewers: [CODEX] });
    expect(sides(t.all)).toHaveLength(0);
    expect(t.reviews().at(-1)).toMatchObject({ phase: "failed", reason: "codex is not logged in" });
    expect((await t.records()).find((r) => r.type === "review")).toMatchObject({ ok: false, reason: "error", reviewers: [{ ...CODEX, ok: false, reason: "codex is not logged in" }] });
  }, 60_000);

  it("agy signed out refuses to open a session: the card says not signed in, and the next review skips it (T-270)", async () => {
    const editEachTurn = (ws: string): Act => (st, _text, n) => {
      writeFileSync(path.join(ws, "a.ts"), `export const a = ${n + 10};\n`);
      say(st, "Edited.");
    };
    const t = await setup({ writer: editEachTurn, agySignedOut: true });
    await t.turn({ auto_review: "every", reviewers: [AGY] });
    expect(t.reviews().at(-1)).toMatchObject({ phase: "failed", reviewers: [{ ...AGY, phase: "failed", reason: "login" }] });
    await t.turn({ auto_review: "every", reviewers: [AGY] });
    expect(t.reviews().at(-1)).toMatchObject({ phase: "skipped", reviewers: [{ ...AGY, phase: "skipped", reason: "login" }] });
  }, 60_000);

  it("an AI that is not installed is skipped", async () => {
    const t = await setup();
    await t.turn({ auto_review: "large", reviewers: [{ cli: "other", model: "x" }] });
    expect(sides(t.all)).toHaveLength(0);
    expect(t.reviews()).toEqual([expect.objectContaining({ phase: "skipped", reason: "unavailable", reviewers: [{ cli: "other", model: "x", phase: "skipped", reason: "unavailable" }] })]);
  }, 60_000);

  it("a reviewer not installed or not logged in: the card says so, and the next review skips it before the daily limit (T-173)", async () => {
    const editEachTurn = (ws: string): Act => (st, text, n) => {
      if (text.startsWith("[Automatic review")) return say(st, decisions([]));
      writeFileSync(path.join(ws, "a.ts"), `export const a = ${n + 10};\n`);
      say(st, "Edited.");
    };
    const t = await setup({
      writer: editEachTurn,
      reviewers: {
        agy: (st) => {
          st.hooks.emit({ type: "error", code: "auth_required", message: "agy login required: run `agy` once and log in", retryable: false });
          st.hooks.emit({ type: "turn.end", stop: "error", durationMs: 1 });
        },
      },
      // Codex is not installed: its side sessions throw CliNotFoundError at start.
      codexFails: "missing",
      extra: { reviewDailyLimit: 2 },
    });
    await t.turn({ auto_review: "every", reviewers: [CODEX, AGY] });
    // first turn: both counted against the daily limit (2), both failed with a reason the card can say.
    expect(t.reviews().at(-1)).toMatchObject({
      phase: "failed",
      reviewers: [
        { ...CODEX, phase: "failed", reason: "not_installed" },
        { ...AGY, phase: "failed", reason: "login" },
      ],
    });
    const codexStarts = sides(t.all).filter((s) => s.cli === "codex").length;
    const agyStarts = sides(t.all).filter((s) => s.cli === "agy").length;
    // Next turn: both skipped before running, with the same reasons, not "daily_limit".
    await t.turn({ auto_review: "every", reviewers: [CODEX, AGY] });
    expect(t.reviews().at(-1)).toMatchObject({
      phase: "skipped",
      reviewers: [
        { ...CODEX, phase: "skipped", reason: "not_installed" },
        { ...AGY, phase: "skipped", reason: "login" },
      ],
    });
    expect(sides(t.all).filter((s) => s.cli === "codex")).toHaveLength(codexStarts);
    expect(sides(t.all).filter((s) => s.cli === "agy")).toHaveLength(agyStarts);
  }, 60_000);

  it("no review when off, without reviewers, with a model-less reviewer, or when the turn is small", async () => {
    const small = await setup({ writer: (ws) => writerOf(ws, { "a.ts": "export const a = 3;\n" }) });
    await small.turn({ auto_review: "large", reviewers: [CODEX] });
    await small.turn({ auto_review: "off", reviewers: [CODEX] });
    await small.turn({ auto_review: "every" });
    await small.turn({ auto_review: "every", reviewers: [{ cli: "codex", model: "auto" }] });
    await small.turn({});
    expect(sides(small.all)).toHaveLength(0);
    expect(small.reviews()).toEqual([]);
  }, 60_000);

  it("a secret file in the turn: skipped and said so, nothing sent", async () => {
    const t = await setup({ writer: (ws) => writerOf(ws, { ...THREE, ".env": "KEY=1\n" }) });
    await t.turn({ auto_review: "every", reviewers: [CODEX] });
    expect(sides(t.all)).toHaveLength(0);
    expect(t.reviews()).toEqual([expect.objectContaining({ phase: "skipped", reason: "secret" })]);
  }, 60_000);

  it("the daily limit stops reviews", async () => {
    const t = await setup({ extra: { reviewDailyLimit: 0 } });
    await t.turn({ auto_review: "every", reviewers: [CODEX] });
    expect(sides(t.all)).toHaveLength(0);
    expect(t.reviews()).toEqual([expect.objectContaining({ phase: "skipped", reason: "daily_limit" })]);
  }, 60_000);

  it("each reviewer counts against the daily limit", async () => {
    const t = await setup({ extra: { reviewDailyLimit: 1 } });
    await t.turn({ auto_review: "every", reviewers: [CODEX, AGY] });
    expect(sides(t.all).map((s) => s.cli)).toEqual(["codex"]);
    expect(t.reviews().at(-1)!.reviewers).toEqual([
      { ...CODEX, phase: "done", findings: 0 },
      { ...AGY, phase: "skipped", reason: "daily_limit" },
    ]);
  }, 60_000);

  it("a reviewer that takes too long is dropped and the turn ends", async () => {
    const t = await setup({ reviewer: () => {}, extra: { reviewTimeoutMs: 100 } });
    await t.turn({ auto_review: "every", reviewers: [CODEX] });
    expect(t.reviews().at(-1)).toMatchObject({ phase: "failed", reason: "timeout" });
    expect((await t.records()).find((r) => r.type === "review")).toMatchObject({ ok: false, reason: "timeout" });
  }, 60_000);

  it("Stop during the review ends it and the turn; the idle writer is not interrupted (T-143)", async () => {
    let t!: Awaited<ReturnType<typeof setup>>;
    t = await setup({ reviewer: () => void t.client.call("session.abort", { session_id: t.sid }) });
    await t.turn({ auto_review: "every", reviewers: [CODEX] });
    expect(t.reviews().at(-1)).toMatchObject({ phase: "failed", reason: "stopped" });
    expect(sides(t.all).map((s) => s.interrupts)).toEqual([1]);
    // The writer's turn had ended before the review: an interrupt would stay on for its next turn.
    expect(t.all.find((s) => s.opts.coreTools)!.interrupts).toBe(0);
  }, 60_000);

  it("a writer's fix turn that ends early still closes the card; an old answer is not read as its decisions", async () => {
    const t = await setup({
      reviewer: (st) => say(st, reviewWith([BUG])),
      writer: (ws) => (st, text) => {
        if (text.startsWith("[Automatic review")) return st.hooks.emit({ type: "turn.end", stop: "interrupted", durationMs: 1 });
        for (const [f, c] of Object.entries(THREE)) writeFileSync(path.join(ws, f), c);
        // The edit turn's own answer happens to hold a decisions block: it must not count for the review.
        say(st, decisions([{ n: 1, decision: "rejected", test: "green" }]));
      },
    });
    await t.turn({ auto_review: "every", reviewers: [CODEX] });
    expect(t.reviews().map((r) => r.phase)).toEqual(["running", "fixing", "done"]);
    expect(t.reviews().at(-1)!.findings![0]).toMatchObject({ decision: "unknown" });
    expect(t.events.filter((e) => e.type === "done").at(-1)).toMatchObject({ stop: "interrupted" });
    expect((await t.records()).find((r) => r.type === "review_decision")).toMatchObject({ decision: "unknown" });
  }, 60_000);

  it("a reviewer out of quota fails as quota, even when its turn ends completed", async () => {
    const t = await setup({
      reviewer: (st) => {
        st.hooks.emit({ type: "quota", status: "exhausted" });
        say(st, "You've hit your usage limit.");
      },
    });
    await t.turn({ auto_review: "every", reviewers: [CODEX] });
    // No other AI stands in for it.
    expect(sides(t.all).map((s) => s.cli)).toEqual(["codex"]);
    expect(t.reviews().at(-1)).toMatchObject({ phase: "failed", reason: "quota", reviewers: [{ ...CODEX, phase: "failed", reason: "quota" }] });
    // The Studio learns that the AI is out (T-103.7); the chat's own turn is not a quota turn.
    expect(t.events.filter((e) => e.type === "quota").map((e) => e.type === "quota" && e.cli)).toEqual(["codex"]);
    expect(t.events.filter((e) => e.type === "done").at(-1)).not.toMatchObject({ stop: "quota" });
  }, 60_000);

  it("an AI known to be out of quota is skipped without running and without using the daily limit", async () => {
    let edits = 0;
    const t = await setup({
      // Two reviews today: the first turn's codex run, then agy's (codex, out of quota, must not take it).
      extra: { reviewDailyLimit: 2 },
      reviewers: {
        codex: (st) => {
          st.hooks.emit({ type: "quota", status: "exhausted", resetsAt: Date.now() + 3_600_000 });
          say(st, "You've hit your usage limit.");
        },
      },
      writer: (ws) => (st, text) => {
        if (text.startsWith("[Automatic review")) return say(st, decisions([]));
        edits += 1;
        writeFileSync(path.join(ws, "a.ts"), `export const a = ${edits + 10};\n`);
        say(st, "Edited.");
      },
    });
    await t.turn({ auto_review: "every", reviewers: [CODEX] });
    expect(sides(t.all)).toHaveLength(1);
    // Next turn: codex is left out (no run); agy still gets the review left today.
    await t.turn({ auto_review: "every", reviewers: [CODEX, AGY] });
    expect(sides(t.all).map((s) => s.cli)).toEqual(["codex", "agy"]);
    expect(t.reviews().at(-1)!.reviewers).toEqual([
      { ...CODEX, phase: "skipped", reason: "quota" },
      { ...AGY, phase: "done", findings: 0 },
    ]);
  }, 60_000);

  it("a review recorded before T-133 (one reviewer for all findings) can still be marked", async () => {
    const t = await setup();
    await new ChatLog(t.dataDir).append(t.sid, { type: "review", id: "old1", turn: 1, writer: "claude", reviewer: "codex", cross: true, setting: "large", ok: true, findings: [{ level: "risk", file: "a.ts", scenario: "x" }] });
    await t.client.call("review.feedback", { session_id: t.sid, review_id: "old1", n: 1, verdict: "wrong" });
    expect(await t.client.call("review.stats", {})).toMatchObject({ marked_wrong: 1, by_direction: { "claude→codex": { marked_wrong: 1 } } });
  }, 60_000);

  it("marking a finding again: the last verdict counts once", async () => {
    const t = await setup({ reviewer: (st) => say(st, reviewWith([BUG])) });
    await t.turn({ auto_review: "every", reviewers: [CODEX] });
    const id = t.reviews().at(-1)!.id;
    await t.client.call("review.feedback", { session_id: t.sid, review_id: id, n: 1, verdict: "wrong" });
    await t.client.call("review.feedback", { session_id: t.sid, review_id: id, n: 1, verdict: "right" });
    expect(await t.client.call("review.stats", {})).toMatchObject({ marked_right: 1, marked_wrong: 0 });
  }, 60_000);

  it("green checks → review → the writer's fix is checked again, and there is no second review", async () => {
    const home = tmp("arev-home-");
    const t = await setup({
      home,
      reviewer: (st) => say(st, reviewWith([BUG])),
      writer: (ws) =>
        writerOf(ws, THREE, (w) => {
          writeFileSync(path.join(w, "a.test.ts"), `${TEST}\n`);
          writeFileSync(path.join(w, "d.ts"), "export const d = 1;\n");
          return decisions([{ n: 1, decision: "accepted", test: "red" }]);
        }),
    });
    mkdirSync(path.join(home, "projects", path.basename(t.ws)), { recursive: true });
    writeFileSync(path.join(home, "projects", path.basename(t.ws), "verify.yaml"), `rules:\n  - when: ['**']\n    run: node -e "process.exit(0)"\n`);
    await t.turn({ auto_review: "every", reviewers: [CODEX] });
    expect(t.events.filter((e) => e.type === "verify").map((e) => (e as { ok: boolean }).ok)).toEqual([true, true]);
    expect(sides(t.all)).toHaveLength(1);
    expect(t.reviews().map((r) => r.phase)).toEqual(["running", "fixing", "done"]);
  }, 120_000);

  it("failed checks: no review", async () => {
    const home = tmp("arev-home-");
    const t = await setup({ home });
    mkdirSync(path.join(home, "projects", path.basename(t.ws)), { recursive: true });
    writeFileSync(path.join(home, "projects", path.basename(t.ws), "verify.yaml"), `rules:\n  - when: ['**']\n    run: node -e "process.exit(1)"\n`);
    await t.turn({ auto_review: "every", reviewers: [CODEX] });
    expect(t.events.some((e) => e.type === "verify" && !e.ok && e.final)).toBe(true);
    expect(sides(t.all)).toHaveLength(0);
  }, 120_000);

  it("a reviewer that read outside content taints the chat when its findings go to the writer (T-185)", async () => {
    const t = await setup({
      reviewer: (st) => {
        st.hooks.emit({ type: "tool.end", callId: "w1", ok: true, output: "page", untrusted: true });
        say(st, reviewWith([BUG]));
      },
    });
    await t.turn({ auto_review: "every", reviewers: [CODEX] });
    expect((await t.records()).filter((r) => r.type === "taint").map((r) => (r as { source?: string }).source)).toEqual(["review"]);
    expect((await new ChatLog(t.dataDir).state(t.sid)).tainted).toBe(true);
  }, 60_000);

  it("a reviewer that read only local files, or found nothing to hand over, leaves the chat untainted (T-185)", async () => {
    const clean = await setup({ reviewer: (st) => say(st, reviewWith([BUG])) });
    await clean.turn({ auto_review: "every", reviewers: [CODEX] });
    expect((await clean.records()).some((r) => r.type === "taint")).toBe(false);
    const empty = await setup({
      reviewer: (st) => {
        st.hooks.emit({ type: "tool.end", callId: "w1", ok: true, output: "page", untrusted: true });
        say(st, reviewWith([]));
      },
    });
    await empty.turn({ auto_review: "every", reviewers: [CODEX] });
    expect((await empty.records()).some((r) => r.type === "taint")).toBe(false);
  }, 60_000);

  it("what a reviewer needs the user for is refused without a card: the writer is told with the findings, the card says so without any (T-416)", async () => {
    const file = path.join(os.homedir(), ".ssh", "config");
    for (const found of [true, false]) {
      const t = await setup({
        reviewer: async (st) => {
          await st.hooks.decide({ callId: "r1", kind: "read", name: "read", args: { path: file }, raw: { tool: "Read", input: { file_path: file } }, cwd: "" });
          say(st, reviewWith(found ? [BUG] : []));
        },
      });
      await t.turn({ auto_review: "every", reviewers: [CODEX] });
      expect(t.events.filter((e) => e.type === "permission")).toEqual([]);
      const [writer] = t.all.filter((s) => s.opts.coreTools);
      expect(writer!.sent).toHaveLength(found ? 2 : 1); // no turn of the writer only for this
      if (found) expect(writer!.sent[1]).toMatch(/Refused, as they go beyond what it may read[^\n]*\n- "read [^\n]*config"\n\n\[End of review\]/);
      expect(t.reviews().find((e) => e.phase === (found ? "fixing" : "done"))).toMatchObject({ refused: true });
    }
    // It broke down after that: the card of the failed review says so too.
    const broken = await setup({
      reviewer: async (st) => {
        await st.hooks.decide({ callId: "r1", kind: "read", name: "read", args: { path: file }, raw: { tool: "Read", input: { file_path: file } }, cwd: "" });
        st.hooks.emit({ type: "turn.end", stop: "error", durationMs: 1 });
      },
    });
    await broken.turn({ auto_review: "every", reviewers: [CODEX] });
    expect(broken.reviews().at(-1)).toMatchObject({ phase: "failed", refused: true });
  }, 60_000);

  it("the list of refused calls taints the chat when it may come from an AI the core cannot vouch for (T-416)", async () => {
    const file = path.join(os.homedir(), ".ssh", "config");
    const t = await setup({
      agyUnknown: true,
      reviewers: {
        agy: async (st) => {
          await st.hooks.decide({ callId: "r1", kind: "read", name: "read", args: { path: file }, raw: { tool: "Read", input: { file_path: file } }, cwd: "" });
          say(st, reviewWith([]));
        },
        codex: (st) => say(st, reviewWith([BUG])),
      },
    });
    await t.turn({ auto_review: "every", reviewers: [CODEX, AGY] });
    expect((await t.records()).some((r) => r.type === "taint")).toBe(true);
  }, 60_000);

  it("an AI the core cannot vouch for taints the chat only with a finding of its own, and never holds back the reviewer beside it (T-414)", async () => {
    for (const own of [false, true]) {
      let git: unknown;
      const t = await setup({
        agyUnknown: true,
        reviewers: {
          agy: (st) => say(st, reviewWith(own ? [BUG] : [])),
          codex: async (st) => {
            for (let i = 0; i < 300 && !t.reviews().some((e) => e.reviewers?.some((x) => x.cli === "agy" && x.phase === "done")); i++) await new Promise((r) => setTimeout(r, 10));
            git = await st.hooks.decide({ callId: "g1", kind: "shell", name: "shell", args: { command: "git status" }, raw: { tool: "Bash", input: { command: "git status" } }, cwd: "" });
            say(st, reviewWith(own ? [] : [BUG]));
          },
        },
      });
      await t.turn({ auto_review: "every", reviewers: [CODEX, AGY] });
      expect(git).toEqual({ action: "allow" });
      expect((await t.records()).some((r) => r.type === "taint"), String(own)).toBe(own);
    }
  }, 60_000);
});
