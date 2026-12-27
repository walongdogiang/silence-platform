// T-107: a CLI (Claude, Codex, agy) that dies or restarts while an approval card waits. The card's
// decision is a deny (never an allow), the old card's answer is refused and reaches no other process,
// and no card shows up after the turn it belongs to has ended.
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, Decision, ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { EventLog } from "../store/eventLog.js";
import type { ClientEvent } from "./manager.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

/** One process of the fake CLI: the test drives its tool calls and its death. */
interface Proc {
  gen: number;
  hooks: BackendHooks;
  /** Decisions this process got back, in order. */
  decisions: Decision[];
  ask(call: ToolCall): Promise<Decision>;
  /** The process dies mid-turn, as each adapter reports it: `backend_crashed`, then the turn ends. */
  crash(): void;
  closed: boolean;
}

function fakeCli() {
  const procs: Proc[] = [];
  let sent: () => void = () => {};
  const backend: Backend = {
    info: fakeInfo("claude"),
    start: async (_opts, hooks) => {
      const p: Proc = {
        gen: procs.length + 1,
        hooks,
        decisions: [],
        closed: false,
        ask: async (call) => {
          const d = await hooks.decide(call);
          p.decisions.push(d);
          return d;
        },
        crash: () => {
          hooks.emit({ type: "error", code: "backend_crashed", message: "process exited with code 1", retryable: true });
          hooks.emit({ type: "turn.end", stop: "error", durationMs: 1 });
        },
      };
      procs.push(p);
      return {
        send: async () => {
          hooks.emit({ type: "ready", backendSessionId: `b-${p.gen}`, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
          sent();
        },
        interrupt: async () => {},
        close: async () => void (p.closed = true),
      };
    },
  };
  const nextSend = () => new Promise<void>((r) => (sent = r));
  return { backend, procs, nextSend };
}

function setup() {
  const cli = fakeCli();
  const dataDir = tmp("stale-data-");
  const ws = tmp("stale-ws-");
  writeFileSync(path.join(ws, "a.txt"), "hello\n");
  const core = createCoreWithSessions({ host: "test", dataDir, home: tmp("stale-home-"), sessions: { backends: { claude: cli.backend }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("stale-claude-") } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const events: ClientEvent[] = [];
  const waiters: Array<{ pred: (e: ClientEvent) => boolean; resolve: (e: ClientEvent) => void }> = [];
  client.onNotification((method, params) => {
    if (method !== "session.event") return;
    const ev = (params as { event: ClientEvent }).event;
    events.push(ev);
    for (const w of [...waiters]) if (w.pred(ev)) waiters.splice(waiters.indexOf(w), 1), w.resolve(ev);
  });
  const next = (pred: (e: ClientEvent) => boolean, from = 0) =>
    new Promise<ClientEvent>((resolve) => {
      const hit = events.slice(from).find(pred);
      if (hit) resolve(hit);
      else waiters.push({ pred, resolve });
    });
  const prompt = async (sid: string, text: string) => {
    const sending = cli.nextSend();
    await client.call("session.prompt", { session_id: sid, text });
    await sending;
  };
  return { cli, core, client, events, next, prompt, dataDir, ws };
}

const shell = (id: string, command: string): ToolCall => ({ callId: id, kind: "shell", name: "shell", args: { command }, raw: { tool: "Bash", input: { command } }, cwd: "" });
const write = (id: string, file: string): ToolCall => ({ callId: id, kind: "write", name: "write", args: { path: file, content: "new\n" }, raw: { tool: "Write", input: { file_path: file, content: "new\n" } }, cwd: "" });
const question = (id: string): ToolCall => ({
  callId: id,
  kind: "question",
  name: "question",
  args: { questions: [{ question: "Which one?", header: "Pick", options: [{ label: "A" }, { label: "B" }], multiSelect: false }] },
  raw: { tool: "AskUserQuestion", input: {} },
  cwd: "",
});

describe("approval cards when the CLI dies or restarts (T-107)", () => {
  it("Auto: the CLI dies while a card waits → deny; the old card's answer is refused; the next turn's card is its own", async () => {
    const t = setup();
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.prompt(sid, "install it");
    const p1 = t.cli.procs[0]!;
    const asked = p1.ask(shell("c1", "npm install lodash"));
    const card = await t.next((e) => e.type === "permission");
    if (card.type !== "permission") throw new Error("unreachable");

    p1.crash();
    await expect(asked).resolves.toMatchObject({ action: "deny" });
    await t.next((e) => e.type === "done");
    // The user clicks Allow on the card after the CLI died: refused, nothing runs.
    await expect(t.client.call("session.permission", { session_id: sid, request_id: card.request_id, decision: "allow_once" })).resolves.toEqual({ ok: false });
    expect(p1.decisions).toEqual([expect.objectContaining({ action: "deny" })]);

    // Next turn: a new card with its own id; the old id still answers nothing.
    const from = t.events.length;
    await t.prompt(sid, "again");
    const asked2 = t.cli.procs.at(-1)!.ask(shell("c2", "npm install lodash"));
    const card2 = await t.next((e) => e.type === "permission", from);
    if (card2.type !== "permission") throw new Error("unreachable");
    expect(card2.request_id).not.toBe(card.request_id);
    await expect(t.client.call("session.permission", { session_id: sid, request_id: card.request_id, decision: "allow_once" })).resolves.toEqual({ ok: false });
    await expect(t.client.call("session.permission", { session_id: sid, request_id: card2.request_id, decision: "deny" })).resolves.toEqual({ ok: true });
    await expect(asked2).resolves.toMatchObject({ action: "deny" });
    // No answer ever turned into an allow, in the dead turn or the next one.
    expect(t.cli.procs.flatMap((p) => p.decisions).map((d) => d.action)).toEqual(["deny", "deny"]);

    // Audit: the crashed card is an expiry, not a "user declined".
    await t.core.sessions.settle();
    const recs = await new EventLog(t.dataDir).read(sid);
    const by = recs.flatMap((r) => (r.body.type === "decision" ? [[r.body.callId, r.body.action, r.body.by]] : []));
    expect(by).toEqual([
      ["c1", "deny", "policy"],
      ["c2", "deny", "user"],
    ]);
  });

  it("Manual: the CLI dies while the card is still being prepared → no card after the turn ended, the call is denied", async () => {
    const t = setup();
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws, permission: "manual" });
    await t.prompt(sid, "write it");
    const p1 = t.cli.procs[0]!;
    // The card for a write waits for the file's diff (an await) before it shows; the CLI dies meanwhile.
    const asked = p1.ask(write("w1", "a.txt"));
    p1.crash();
    await t.next((e) => e.type === "done");
    await expect(asked).resolves.toMatchObject({ action: "deny" });
    await t.core.sessions.settle();
    const recs = await new EventLog(t.dataDir).read(sid);
    expect(recs.flatMap((r) => (r.body.type === "decision" ? [[r.body.action, r.body.by]] : []))).toEqual([["deny", "policy"]]);
    const done = t.events.findIndex((e) => e.type === "done");
    expect(t.events.slice(done).some((e) => e.type === "permission")).toBe(false);
  });

  it("T-193: a permission card the core ends on its own (turn over) is closed on every client", async () => {
    const t = setup();
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.prompt(sid, "install it");
    const p1 = t.cli.procs[0]!;
    const asked = p1.ask(shell("c1", "npm install lodash"));
    const card = await t.next((e) => e.type === "permission");
    if (card.type !== "permission") throw new Error("unreachable");
    p1.crash();
    await expect(asked).resolves.toMatchObject({ action: "deny" });
    expect(t.events).toContainEqual({ type: "permission_expired", request_id: card.request_id });
  });

  it("T-230: at the end of the turn `done` comes before the card is closed, so Studio can still say it expired", async () => {
    const t = setup();
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.prompt(sid, "install it");
    const p1 = t.cli.procs[0]!;
    const asked = p1.ask(shell("c1", "npm install lodash"));
    const card = await t.next((e) => e.type === "permission");
    if (card.type !== "permission") throw new Error("unreachable");
    p1.crash();
    await expect(asked).resolves.toMatchObject({ action: "deny" });
    await t.next((e) => e.type === "permission_expired" && e.request_id === card.request_id);
    const done = t.events.findIndex((e) => e.type === "done");
    const closed = t.events.findIndex((e) => e.type === "permission_expired" && e.request_id === card.request_id);
    expect(done).toBeGreaterThanOrEqual(0);
    expect(done).toBeLessThan(closed);
  });

  it("T-193: a question card the core ends on its own (turn over) is closed on every client", async () => {
    const t = setup();
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.prompt(sid, "ask me");
    const p1 = t.cli.procs[0]!;
    const withDescriptions = question("q1");
    withDescriptions.name = "ask_user";
    withDescriptions.args = { questions: [{ question: "Which one?", header: "Pick", options: [{ label: "A", description: "a" }, { label: "B", description: "b" }], multiSelect: false }] };
    const asked = p1.ask(withDescriptions);
    const q = await t.next((e) => e.type === "question");
    if (q.type !== "question") throw new Error("unreachable");
    p1.crash();
    await expect(asked).resolves.toMatchObject({ action: "deny" });
    expect(t.events).toContainEqual({ type: "question_resolved", request_id: q.request_id });
  });

  it("T-230: a question card is closed after `done` too, not before", async () => {
    const t = setup();
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.prompt(sid, "ask me");
    const p1 = t.cli.procs[0]!;
    const withDescriptions = question("q1");
    withDescriptions.name = "ask_user";
    withDescriptions.args = { questions: [{ question: "Which one?", header: "Pick", options: [{ label: "A", description: "a" }, { label: "B", description: "b" }], multiSelect: false }] };
    const asked = p1.ask(withDescriptions);
    const q = await t.next((e) => e.type === "question");
    if (q.type !== "question") throw new Error("unreachable");
    p1.crash();
    await expect(asked).resolves.toMatchObject({ action: "deny" });
    await t.next((e) => e.type === "question_resolved" && e.request_id === q.request_id);
    const done = t.events.findIndex((e) => e.type === "done");
    const closed = t.events.findIndex((e) => e.type === "question_resolved" && e.request_id === q.request_id);
    expect(done).toBeGreaterThanOrEqual(0);
    expect(done).toBeLessThan(closed);
  });

  it("a question asked as the CLI dies shows no card after the turn ended and is skipped", async () => {
    const t = setup();
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.prompt(sid, "ask me");
    const p1 = t.cli.procs[0]!;
    const asked = p1.ask(question("q1"));
    p1.crash();
    await t.next((e) => e.type === "done");
    await expect(asked).resolves.toMatchObject({ action: "deny" });
    const done = t.events.findIndex((e) => e.type === "done");
    expect(t.events.slice(done).some((e) => e.type === "question")).toBe(false);
  });
});
