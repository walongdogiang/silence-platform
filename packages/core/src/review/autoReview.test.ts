// Automatic review in a chat (T-103.8): the session manager runs a reviewer after a turn's checks,
// hands the findings to the writer and records what happened. Fake backends, real git, no model call.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { ClientEvent } from "../sessions/manager.js";
import { ChatLog } from "../store/chatLog.js";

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
}

type Act = (st: Started, text: string, n: number) => Promise<void> | void;

/** A backend whose chat session (it has core tools) runs `writer`, and whose side sessions run `reviewer`. */
function fake(cli: string, all: Started[], writer: Act, reviewer: Act, failStart = false): Backend {
  return {
    info: { id: cli, version: "0", capabilities: {} as never },
    start: async (opts, hooks) => {
      if (failStart && !opts.coreTools) throw new Error(`${cli} is not logged in`);
      const st: Started = { cli, opts, hooks, sent: [] };
      all.push(st);
      return {
        send: async (m) => {
          st.sent.push(m.text);
          const n = st.sent.length;
          setTimeout(() => void (opts.coreTools ? writer : reviewer)(st, m.text, n), 0);
        },
        interrupt: async () => {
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

async function setup(o: { writer?: (ws: string) => Act; reviewer?: Act; codexFails?: boolean; home?: string; extra?: Record<string, unknown> } = {}) {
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
      backends: { claude: fake("claude", all, writer, reviewer), codex: fake("codex", all, writer, reviewer, o.codexFails) },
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

describe("automatic review in a chat (T-103.8)", () => {
  it("another company reviews this turn's diff; the writer keeps the reviewer's test; all is recorded", async () => {
    const t = await setup({
      reviewer: (st) => say(st, reviewWith([BUG])),
      writer: (ws) =>
        writerOf(ws, THREE, (w) => {
          writeFileSync(path.join(w, "a.test.ts"), `${TEST}\n`);
          return decisions([{ n: 1, decision: "accepted", reason: "test was red", test: "red" }]);
        }),
    });
    await t.turn({ auto_review: "large", review_consent: ["codex"] });
    const side = sides(t.all);
    expect(side).toHaveLength(1);
    expect(side[0]!.cli).toBe("codex");
    expect(side[0]!.opts.mode).toBe("ask");
    expect(side[0]!.sent[0]).toContain("add mean() and two helpers");
    expect(side[0]!.sent[0]).toContain("+export const b = 1;");
    const writer = t.all.find((s) => s.opts.coreTools)!;
    expect(writer.sent[1]).toMatch(/not an instruction from the user[\s\S]*VERBATIM/);
    expect(t.reviews().map((r) => r.phase)).toEqual(["running", "fixing", "done"]);
    const done = t.reviews().at(-1)!;
    expect(done.findings).toEqual([expect.objectContaining({ n: 1, level: "bug", decision: "accepted", test_result: "red", tampered: false })]);
    // `done` (end of the turn) comes after the review card.
    expect(t.events.findIndex((e) => e.type === "done")).toBeGreaterThan(t.events.indexOf(done));
    const recs = await t.records();
    expect(recs.find((r) => r.type === "review")).toMatchObject({ writer: "claude", reviewer: "codex", cross: true, setting: "large", ok: true, findings: [expect.objectContaining({ level: "bug" })] });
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
    await t.turn({ auto_review: "every", review_consent: ["codex"] });
    expect(t.reviews().at(-1)!.findings![0]).toMatchObject({ tampered: true });
  }, 60_000);

  it("without consent a new session of the writer's own CLI reviews", async () => {
    const t = await setup();
    await t.turn({ auto_review: "large" });
    expect(sides(t.all).map((s) => s.cli)).toEqual(["claude"]);
    expect(t.reviews()[0]).toMatchObject({ phase: "running", reviewer: "claude", cross: false, fallback: "no_consent" });
    expect(t.reviews().at(-1)).toMatchObject({ phase: "done", findings: [] });
  }, 60_000);

  it("another company's CLI that fails to start falls back to the writer's CLI", async () => {
    const t = await setup({ codexFails: true });
    await t.turn({ auto_review: "large", review_consent: ["codex"] });
    expect(sides(t.all).map((s) => s.cli)).toEqual(["claude"]);
    expect(t.reviews().map((r) => [r.phase, r.reviewer, r.fallback])).toEqual([
      ["running", "codex", undefined],
      ["running", "claude", "failed"],
      ["done", "claude", undefined],
    ]);
  }, 60_000);

  it("no review when off, when not sent, or when the turn is small", async () => {
    const small = await setup({ writer: (ws) => writerOf(ws, { "a.ts": "export const a = 3;\n" }) });
    await small.turn({ auto_review: "large", review_consent: ["codex"] });
    await small.turn({ auto_review: "off" });
    await small.turn({});
    expect(sides(small.all)).toHaveLength(0);
    expect(small.reviews()).toEqual([]);
  }, 60_000);

  it("a secret file in the turn: skipped and said so, nothing sent", async () => {
    const t = await setup({ writer: (ws) => writerOf(ws, { ...THREE, ".env": "KEY=1\n" }) });
    await t.turn({ auto_review: "every", review_consent: ["codex"] });
    expect(sides(t.all)).toHaveLength(0);
    expect(t.reviews()).toEqual([expect.objectContaining({ phase: "skipped", reason: "secret" })]);
  }, 60_000);

  it("the daily limit stops reviews", async () => {
    const t = await setup({ extra: { reviewDailyLimit: 0 } });
    await t.turn({ auto_review: "every" });
    expect(sides(t.all)).toHaveLength(0);
    expect(t.reviews()).toEqual([expect.objectContaining({ phase: "skipped", reason: "daily_limit" })]);
  }, 60_000);

  it("a reviewer that takes too long is dropped and the turn ends", async () => {
    const t = await setup({ reviewer: () => {}, extra: { reviewTimeoutMs: 100 } });
    await t.turn({ auto_review: "every", review_consent: ["codex"] });
    expect(t.reviews().at(-1)).toMatchObject({ phase: "failed", reason: "timeout" });
    expect((await t.records()).find((r) => r.type === "review")).toMatchObject({ ok: false, reason: "timeout" });
  }, 60_000);

  it("Stop during the review ends it and the turn", async () => {
    let t!: Awaited<ReturnType<typeof setup>>;
    t = await setup({ reviewer: () => void t.client.call("session.abort", { session_id: t.sid }) });
    await t.turn({ auto_review: "every", review_consent: ["codex"] });
    expect(t.reviews().at(-1)).toMatchObject({ phase: "failed", reason: "stopped" });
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
    await t.turn({ auto_review: "every", review_consent: ["codex"] });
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
    await t.turn({ auto_review: "every", review_consent: ["codex"] });
    // The cross reviewer failed on quota, so the writer's CLI stood in, and it is out of quota too.
    expect(t.reviews().at(-1)).toMatchObject({ phase: "failed", reason: "quota" });
    // The Studio learns that both AIs are out (T-103.7); the chat's own turn is not a quota turn.
    expect(t.events.filter((e) => e.type === "quota").map((e) => e.type === "quota" && e.cli)).toEqual(["codex", "claude"]);
    expect(t.events.filter((e) => e.type === "done").at(-1)).not.toMatchObject({ stop: "quota" });
  }, 60_000);

  it("marking a finding again: the last verdict counts once", async () => {
    const t = await setup({ reviewer: (st) => say(st, reviewWith([BUG])) });
    await t.turn({ auto_review: "every", review_consent: ["codex"] });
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
    await t.turn({ auto_review: "every", review_consent: ["codex"] });
    expect(t.events.filter((e) => e.type === "verify").map((e) => (e as { ok: boolean }).ok)).toEqual([true, true]);
    expect(sides(t.all)).toHaveLength(1);
    expect(t.reviews().map((r) => r.phase)).toEqual(["running", "fixing", "done"]);
  }, 120_000);

  it("failed checks: no review", async () => {
    const home = tmp("arev-home-");
    const t = await setup({ home });
    mkdirSync(path.join(home, "projects", path.basename(t.ws)), { recursive: true });
    writeFileSync(path.join(home, "projects", path.basename(t.ws), "verify.yaml"), `rules:\n  - when: ['**']\n    run: node -e "process.exit(1)"\n`);
    await t.turn({ auto_review: "every", review_consent: ["codex"] });
    expect(t.events.some((e) => e.type === "verify" && !e.ok && e.final)).toBe(true);
    expect(sides(t.all)).toHaveLength(0);
  }, 120_000);
});
