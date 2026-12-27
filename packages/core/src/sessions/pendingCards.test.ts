// T-213: Studio's page reloads (Ctrl+R, or main reloads it after a crash) and asks the core again for the
// cards still waiting, so they show again and the turn can go on. `session.pending` answers from the core's
// own waiting promises: the card's event as it was sent, the questions, and which chats run a turn.
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, Decision, ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { ClientEvent } from "./manager.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

interface Proc {
  hooks: BackendHooks;
  ask(call: ToolCall): Promise<Decision>;
}

function fakeCli() {
  const procs: Proc[] = [];
  let sent: () => void = () => {};
  const backend: Backend = {
    info: fakeInfo("claude"),
    start: async (_opts, hooks) => {
      const p: Proc = { hooks, ask: (call) => hooks.decide(call) };
      procs.push(p);
      return {
        send: async () => {
          hooks.emit({ type: "ready", backendSessionId: `b-${procs.length}`, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
          sent();
        },
        interrupt: async () => {},
        close: async () => {},
      };
    },
  };
  const nextSend = () => new Promise<void>((r) => (sent = r));
  return { backend, procs, nextSend };
}

function client(core: ReturnType<typeof createCoreWithSessions>) {
  const [a, b] = memoryPair();
  core.server.attach(a);
  const c = new RpcClient(b);
  const events: ClientEvent[] = [];
  const seqs: number[] = [];
  const waiters: Array<{ pred: (e: ClientEvent) => boolean; resolve: (e: ClientEvent) => void }> = [];
  c.onNotification((method, params) => {
    if (method !== "session.event") return;
    const ev = (params as { event: ClientEvent; seq: number }).event;
    seqs.push((params as { seq: number }).seq);
    events.push(ev);
    for (const w of [...waiters]) if (w.pred(ev)) waiters.splice(waiters.indexOf(w), 1), w.resolve(ev);
  });
  const next = (pred: (e: ClientEvent) => boolean) =>
    new Promise<ClientEvent>((resolve) => {
      const hit = events.find(pred);
      if (hit) resolve(hit);
      else waiters.push({ pred, resolve });
    });
  return { c, events, seqs, next };
}

function setup() {
  const cli = fakeCli();
  const ws = tmp("pending-ws-");
  writeFileSync(path.join(ws, "a.txt"), "hello\n");
  const core = createCoreWithSessions({ host: "test", dataDir: tmp("pending-data-"), home: tmp("pending-home-"), sessions: { backends: { claude: cli.backend }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("pending-claude-") } });
  const main = client(core);
  const prompt = async (sid: string, text: string) => {
    const sending = cli.nextSend();
    await main.c.call("session.prompt", { session_id: sid, text });
    await sending;
  };
  return { cli, core, main, prompt, ws };
}

const shell = (id: string, command: string): ToolCall => ({ callId: id, kind: "shell", name: "shell", args: { command }, raw: { tool: "Bash", input: { command } }, cwd: "" });
const question = (id: string): ToolCall => ({
  callId: id,
  kind: "question",
  name: "ask_user",
  args: { questions: [{ question: "Which one?", header: "Pick", options: [{ label: "A", description: "a" }, { label: "B", description: "b" }], multiSelect: false }] },
  raw: { tool: "AskUserQuestion", input: {} },
  cwd: "",
});

type Pending = { seq: number; running: Array<{ session_id: string; started_at: number }>; cards: Array<{ session_id: string; event: ClientEvent }> };

describe("event order number (T-213)", () => {
  it("every session event carries a number that only goes up", async () => {
    const t = setup();
    const { session_id: sid } = await t.main.c.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.prompt(sid, "install it");
    void t.cli.procs[0]!.ask(shell("c1", "npm install lodash"));
    await t.main.next((e) => e.type === "permission");
    expect(t.main.seqs.length).toBeGreaterThan(1);
    for (let i = 1; i < t.main.seqs.length; i++) expect(t.main.seqs[i]).toBeGreaterThan(t.main.seqs[i - 1]!);
  });
});

describe("cards still waiting after Studio's page reloads (T-213)", () => {
  it("returns the waiting permission card as it was sent, and the chat as running; the card still answers", async () => {
    const t = setup();
    const { session_id: sid } = await t.main.c.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.prompt(sid, "install it");
    const asked = t.cli.procs[0]!.ask(shell("c1", "npm install lodash"));
    const card = await t.main.next((e) => e.type === "permission");

    const got = await t.main.c.call<Pending>("session.pending", {});
    expect(got.running).toEqual([{ session_id: sid, started_at: expect.any(Number) }]);
    expect(got.running[0]!.started_at).toBeLessThanOrEqual(Date.now());
    expect(got.cards).toEqual([{ session_id: sid, event: card }]);
    // The snapshot already counts the card's event: a client compares `seq` to tell older events from newer.
    expect(got.seq).toBe(t.main.seqs.at(-1));

    await expect(t.main.c.call("session.permission", { session_id: sid, request_id: (card as { request_id: string }).request_id, decision: "allow_once" })).resolves.toEqual({ ok: true });
    await expect(asked).resolves.toMatchObject({ action: "allow" });
    expect((await t.main.c.call<Pending>("session.pending", {})).cards).toEqual([]);
    // The answer closes the card on every client (a page that asked meanwhile, the phone).
    await t.main.next((e) => e.type === "permission_expired" && e.request_id === (card as { request_id: string }).request_id);
  });

  it("returns a waiting question card too", async () => {
    const t = setup();
    const { session_id: sid } = await t.main.c.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.prompt(sid, "ask me");
    void t.cli.procs[0]!.ask(question("q1"));
    const card = await t.main.next((e) => e.type === "question");

    const got = await t.main.c.call<Pending>("session.pending", {});
    expect(got.cards).toEqual([{ session_id: sid, event: card }]);
    expect(card).toMatchObject({ type: "question", questions: [{ question: "Which one?" }] });
  });

  it("a countdown card comes back with the seconds left, not the full countdown", async () => {
    const t = setup();
    // A hard block under Bypass is the card with a countdown (BYPASS_COUNTDOWN_SEC).
    const { session_id: sid } = await t.main.c.call<{ session_id: string }>("session.create", { workspace: t.ws, permission: "bypass" });
    await t.prompt(sid, "go");
    void t.cli.procs[0]!.ask(shell("c1", "format C: /q"));
    const card = (await t.main.next((e) => e.type === "permission")) as unknown as { risk: { countdown_s: number } };
    const full = card.risk.countdown_s;
    expect(full).toBeGreaterThan(1);
    await new Promise((r) => setTimeout(r, 1100));
    const got = await t.main.c.call<Pending>("session.pending", {});
    const left = (got.cards[0]!.event as unknown as { risk: { countdown_s: number } }).risk.countdown_s;
    expect(left).toBeLessThan(full);
    expect(left).toBeGreaterThan(0);
  });

  it("an ended turn leaves nothing waiting", async () => {
    const t = setup();
    const { session_id: sid } = await t.main.c.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.prompt(sid, "install it");
    const p = t.cli.procs[0]!;
    void p.ask(shell("c1", "npm install lodash"));
    await t.main.next((e) => e.type === "permission");
    p.hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await t.main.next((e) => e.type === "done");
    expect(await t.main.c.call<Pending>("session.pending", {})).toMatchObject({ running: [], cards: [] });
  });

  it("only chats this client gets events of: another client's chat is not listed", async () => {
    const t = setup();
    const { session_id: sid } = await t.main.c.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.prompt(sid, "install it");
    void t.cli.procs[0]!.ask(shell("c1", "npm install lodash"));
    await t.main.next((e) => e.type === "permission");
    const other = client(t.core);
    expect(await other.c.call<Pending>("session.pending", {})).toMatchObject({ running: [], cards: [] });
  });
});

const plan = (id: string, markdown: string): ToolCall => ({ callId: id, kind: "plan", name: "submit_plan", args: { markdown }, raw: { tool: "ExitPlanMode", input: { plan: markdown } }, cwd: "" });
type WithPlans = Pending & { plans: Array<{ session_id: string; markdown: string }> };

describe("the plan waiting for approval after Studio's page reloads (T-214)", () => {
  // A Plan turn that handed in a plan and ended.
  async function planned() {
    const t = setup();
    const { session_id: sid } = await t.main.c.call<{ session_id: string }>("session.create", { workspace: t.ws, mode: "plan" });
    await t.prompt(sid, "plan it");
    const p = t.cli.procs[0]!;
    await p.ask(plan("p1", "1. edit a.txt"));
    p.hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await t.main.next((e) => e.type === "done");
    const plans = async () => (await t.main.c.call<WithPlans>("session.pending", {})).plans;
    return { ...t, sid, plans };
  }

  it("returns it after the turn ended; only to clients of that chat", async () => {
    const t = await planned();
    expect(await t.plans()).toEqual([{ session_id: t.sid, markdown: "1. edit a.txt" }]);
    expect((await client(t.core).c.call<WithPlans>("session.pending", {})).plans).toEqual([]);
  });

  it("a new turn answers it: gone", async () => {
    const t = await planned();
    await t.prompt(t.sid, "go ahead");
    expect(await t.plans()).toEqual([]);
  });

  it("rewinding the conversation drops it", async () => {
    const t = await planned();
    await t.main.c.call("session.rewind", { session_id: t.sid, keep_user_turns: 0 });
    expect(await t.plans()).toEqual([]);
  });
});

describe("each chat's work mode after Studio's page reloads (T-216)", () => {
  it("returns the mode the core holds, only for this client's chats", async () => {
    const t = setup();
    const { session_id: planning } = await t.main.c.call<{ session_id: string }>("session.create", { workspace: t.ws, mode: "plan" });
    const { session_id: asking } = await t.main.c.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.main.c.call("session.set_mode", { session_id: asking, mode: "ask" });
    type WithModes = { modes: Array<{ session_id: string; mode: string }> };
    expect((await t.main.c.call<WithModes>("session.pending", {})).modes).toEqual([
      { session_id: planning, mode: "plan" },
      { session_id: asking, mode: "ask" },
    ]);
    expect((await client(t.core).c.call<WithModes>("session.pending", {})).modes).toEqual([]);
  });
});
