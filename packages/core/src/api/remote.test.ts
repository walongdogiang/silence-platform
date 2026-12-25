// Remote clients over WebSocket (T-014): loopback + token, an allow-list, no way around Bypass or hard blocks.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { toToolCall } from "../backends/claude/toolMap.js";
import type { Backend, BackendHooks } from "../backends/types.js";
import { createCoreWithSessions, type Core, type CoreOptions } from "../core.js";
import { browser } from "../push/push.testkit.js";
import { RpcClient } from "./jsonrpc.js";
import { REMOTE_HOST, REMOTE_PATH, REMOTE_PROTOCOL, wsTransport } from "./remote.js";
import { memoryPair } from "./transport.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const NOT_ALLOWED = -32011;

interface Setup {
  core: Core;
  local: RpcClient;
  localEvents: Array<{ session_id: string; event: { type: string } }>;
  hooks: () => BackendHooks;
  sent: string[];
  dataDir: string;
  ws: string;
}

const cores: Core[] = [];
const sockets: WebSocket[] = [];
afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  for (const c of cores.splice(0)) await c.remote.stop();
});

function setup(opts: { heartbeatMs?: number } = {}, remoteWebDir?: string, more: Partial<CoreOptions> = {}): Setup {
  const dataDir = tmp("remote-data-");
  let hooks: BackendHooks | undefined;
  const sent: string[] = [];
  const fake: Backend = {
    info: { id: "fake", version: "0", capabilities: {} as never },
    start: async (_o, h) => {
      hooks = h;
      return { send: async (m: unknown) => void sent.push(JSON.stringify(m)), interrupt: async () => {}, close: async () => {} };
    },
  };
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("remote-home-"),
    remote: { port: 0, ...opts },
    ...(remoteWebDir ? { remoteWebDir } : {}),
    ...more,
    sessions: { backends: { claude: fake, codex: fake }, listExternal: async () => [], snapshot: async () => null },
  });
  cores.push(core);
  const [a, b] = memoryPair();
  core.server.attach(a);
  const local = new RpcClient(b);
  const localEvents: Setup["localEvents"] = [];
  local.onNotification((m, p) => {
    if (m === "session.event") localEvents.push(p as never);
  });
  return { core, local, localEvents, hooks: () => hooks!, sent, dataDir, ws: tmp("remote-ws-") };
}

async function enable(t: Setup): Promise<{ token: string; port: number }> {
  const r = await t.local.call<{ token: string; port: number; listening: boolean }>("remote.set", { enabled: true });
  expect(r.listening).toBe(true);
  return r;
}

/** Open a WebSocket; resolves on open, rejects with the HTTP status when the handshake is refused. */
function open(port: number, protocols: string[], pathname = REMOTE_PATH): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${REMOTE_HOST}:${port}${pathname}`, protocols);
    sockets.push(ws);
    ws.once("open", () => resolve(ws));
    ws.once("unexpected-response", (_req, res) => reject(new Error(`status ${res.statusCode}`)));
    ws.once("error", (e) => reject(e));
  });
}

async function remoteClient(port: number, token: string) {
  const ws = await open(port, [REMOTE_PROTOCOL, `auth.${token}`]);
  expect(ws.protocol).toBe(REMOTE_PROTOCOL);
  const client = new RpcClient(wsTransport(ws));
  const events: Array<{ session_id: string; event: { type: string } }> = [];
  client.onNotification((m, p) => {
    if (m === "session.event") events.push(p as never);
  });
  return { ws, client, events };
}

const until = async (ok: () => boolean, what: string) => {
  for (const end = Date.now() + 10_000; !ok(); ) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: { code?: number }) => e.code);

describe("remote access (T-014)", () => {
  it("is off by default: no port until enabled", async () => {
    const t = setup();
    const st = await t.core.remote.start();
    expect(st).toMatchObject({ enabled: false, listening: false });
    expect(await t.local.call("remote.status")).toMatchObject({ enabled: false, listening: false });
  });

  it("listens on 127.0.0.1 only and keeps only the token's hash", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const addr = (t.core.remote as unknown as { http: { address(): { address: string } } }).http.address();
    expect(addr.address).toBe("127.0.0.1");
    const file = readFileSync(path.join(t.dataDir, "remote.json"), "utf8");
    expect(file).not.toContain(token);
    expect(JSON.parse(file)).toMatchObject({ enabled: true, tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    // The token is shown once: asking again does not give it back.
    expect(await t.local.call("remote.set", { enabled: true })).not.toHaveProperty("token");
    expect(port).toBeGreaterThan(0);
  });

  it("refuses plain HTTP, other paths, a missing or wrong token", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const status = await new Promise<number>((resolve, reject) => {
      request({ host: REMOTE_HOST, port, path: "/" }, (res) => resolve(res.statusCode ?? 0)).on("error", reject).end();
    });
    expect(status).toBe(404);
    await expect(open(port, [REMOTE_PROTOCOL, `auth.${token}`], "/other")).rejects.toThrow("status 404");
    await expect(open(port, [REMOTE_PROTOCOL])).rejects.toThrow("status 401");
    await expect(open(port, [REMOTE_PROTOCOL, "auth.wrong"])).rejects.toThrow("status 401");
    await expect(open(port, [`auth.${token}`])).rejects.toThrow("status 401");
  });

  it("with the token: lists chats, attaches to a running chat, prompts it, and Studio sees the turn too", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const { session_id } = await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws });
    const r = await remoteClient(port, token);
    expect(await r.client.call("core.ping")).toBe("pong");
    const list = await r.client.call<{ sessions: Array<{ session_id?: string; id?: string }> }>("session.list");
    expect(JSON.stringify(list)).toContain(session_id);
    await expect(r.client.call("session.create", { reopen_session_id: session_id, permission: "bypass", workspace: "C:\\" })).resolves.toMatchObject({
      session_id,
      reopened: true,
    });
    await r.client.call("session.prompt", { session_id, text: "hello from the phone", cli: "codex", reviewers: ["x"] });
    await until(() => t.sent.length > 0, "the prompt to reach the backend");
    expect(t.sent.join("\n")).toContain("hello from the phone");
    t.hooks().emit({ type: "text.delta", text: "hi phone\n" });
    await until(() => r.events.some((e) => e.event.type === "token"), "the remote client's event");
    await until(() => t.localEvents.some((e) => e.event.type === "token"), "Studio's event");
    // The core does not wait for these audit lines before it answers, so they may land a moment later.
    const audit = () => readFileSync(path.join(t.dataDir, "audit.jsonl"), "utf8");
    await until(() => audit().includes('"kind":"remote"') && audit().includes('"method":"session.prompt"'), "the audit lines of the remote calls");
  });

  it("refuses what a remote client must not do", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const { session_id } = await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws });
    const r = await remoteClient(port, token);
    for (const [method, params] of [
      ["terminal.start", { session_id }],
      ["terminal.write", { session_id, data: "dir\r" }],
      ["fs.read", { workspace: os.homedir(), path: ".ssh/id_rsa" }],
      ["session.set_permission", { session_id, permission: "bypass" }],
      ["remote.set", { enabled: false }],
      ["remote.status", {}],
      ["worktree.merge", { session_id }],
    ] as const) {
      expect(await code(r.client.call(method, params)), method).toBe(NOT_ALLOWED);
    }
    // No new chats and no reopening of chats that are not running.
    expect(await code(r.client.call("session.create", { workspace: t.ws }))).toBe(NOT_ALLOWED);
    expect(await code(r.client.call("session.create", { workspace: t.ws, reopen_session_id: "not-live" }))).toBe(NOT_ALLOWED);
  });

  it("never runs a remote turn in Bypass, even when Bypass is turned on during the turn", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const r = await remoteClient(port, token);
    // A chat already in Bypass: the phone may watch it but not prompt it.
    const byp = await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws, permission: "bypass" });
    await r.client.call("session.create", { reopen_session_id: byp.session_id });
    expect(await code(r.client.call("session.prompt", { session_id: byp.session_id, text: "go" }))).toBe(NOT_ALLOWED);

    // Bypass switched on while a remote turn runs: hard blocks still apply.
    const ws2 = tmp("remote-ws-");
    const { session_id } = await t.local.call<{ session_id: string }>("session.create", { workspace: ws2 });
    await r.client.call("session.create", { reopen_session_id: session_id });
    await r.client.call("session.prompt", { session_id, text: "go" });
    await t.local.call("session.set_permission", { session_id, permission: "bypass" });
    const format = toToolCall({ toolName: "Bash", input: { command: "format C: /q" }, toolUseId: "f1", cwd: ws2 });
    await expect(t.hooks().decide(format)).resolves.toMatchObject({ action: "deny" });
  });

  it("a new token or turning off disconnects remote clients", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const r1 = await remoteClient(port, token);
    const closed1 = new Promise((res) => r1.ws.once("close", res));
    const { token: token2 } = await t.local.call<{ token: string }>("remote.set", { rotate: true });
    await closed1;
    expect(token2).not.toBe(token);
    await expect(open(port, [REMOTE_PROTOCOL, `auth.${token}`])).rejects.toThrow("status 401");
    const r2 = await remoteClient(port, token2);
    const closed2 = new Promise((res) => r2.ws.once("close", res));
    await expect(t.local.call("remote.set", { enabled: false })).resolves.toMatchObject({ enabled: false, listening: false });
    await closed2;
    await expect(open(port, [REMOTE_PROTOCOL, `auth.${token2}`])).rejects.toThrow();
    // Turned on again: the same token still works (only `rotate` makes a new one).
    await expect(t.local.call("remote.set", { enabled: true })).resolves.not.toHaveProperty("token");
  });

  it("a client that drops mid-request or mid-stream does not hurt the core and is removed from the chat", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const { session_id } = await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws });
    const r = await remoteClient(port, token);
    await r.client.call("session.create", { reopen_session_id: session_id });
    await r.client.call("session.prompt", { session_id, text: "go" });
    const clients = () => (t.core.sessions as unknown as { sessions: Map<string, { clients: Set<unknown> }> }).sessions.get(session_id)!.clients;
    expect(clients().size).toBe(2);
    // A request whose answer has nowhere to go, then the socket is gone.
    void r.client.call("session.list").catch(() => undefined);
    r.ws.terminate();
    await until(() => clients().size === 1, "the remote client to be detached");
    for (let i = 0; i < 50; i++) t.hooks().emit({ type: "text.delta", text: `x${i}` });
    expect(await t.local.call("core.ping")).toBe("pong");
    await until(() => t.localEvents.filter((e) => e.event.type === "token").length >= 50, "Studio's events");
  });

  it("answers broken JSON with a parse error", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const { ws } = await remoteClient(port, token);
    const reply = new Promise<string>((res) => ws.once("message", (d) => res(String(d))));
    ws.send("{ not json");
    expect(JSON.parse(await reply)).toMatchObject({ id: null, error: { code: -32700 } });
  });

  it("the real Studio core starts it from remote.json; tests and fake-AI runs never do", () => {
    // host "test" without `remote`: nothing listens even if remote.json says enabled (start is never called).
    const core = createCoreWithSessions({ host: "test", dataDir: tmp("remote-data-"), home: tmp("remote-home-"), sessions: { listExternal: async () => [] } });
    cores.push(core);
    expect(core.remote.status()).toMatchObject({ listening: false });
  });
});

const QUESTIONS = [{ question: "Which color?", header: "Color", options: [{ label: "Red", description: "" }, { label: "Blue", description: "" }], multiSelect: false }];

describe("phone support in the core (T-015)", () => {
  const sess = (t: Setup, id: string) =>
    (t.core.sessions as unknown as { sessions: Map<string, { autoReview: string; reviewers: unknown[] }> }).sessions.get(id)!;

  it("Studio and the phone sending at once start one turn, not two", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const { session_id } = await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws });
    const r = await remoteClient(port, token);
    await r.client.call("session.create", { reopen_session_id: session_id });
    const results = await Promise.allSettled([
      t.local.call("session.prompt", { session_id, text: "from studio" }),
      r.client.call("session.prompt", { session_id, text: "from the phone" }),
    ]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(String(refused.reason?.message ?? refused.reason)).toContain("a turn is already running");
    await until(() => t.sent.length > 0, "the prompt to reach the backend");
    await new Promise((res) => setTimeout(res, 50));
    expect(t.sent).toHaveLength(1);
  });

  it("a phone turn keeps the review setting and reviewers Studio set for the chat", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const { session_id } = await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.local.call("session.prompt", { session_id, text: "studio turn", auto_review: "every", reviewers: [{ cli: "claude" }] });
    const before = { autoReview: sess(t, session_id).autoReview, reviewers: sess(t, session_id).reviewers };
    expect(before.autoReview).toBe("every");
    t.hooks().emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await until(() => t.localEvents.some((e) => e.event.type === "done"), "the first turn to end");
    const r = await remoteClient(port, token);
    await r.client.call("session.create", { reopen_session_id: session_id });
    await r.client.call("session.prompt", { session_id, text: "phone turn", auto_review: "off", reviewers: [] });
    expect(sess(t, session_id).autoReview).toBe(before.autoReview);
    expect(sess(t, session_id).reviewers).toEqual(before.reviewers);
  });

  it("the phone's message reaches Studio as user_prompt; Studio's own message does not echo", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const { session_id } = await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws });
    const r = await remoteClient(port, token);
    await r.client.call("session.create", { reopen_session_id: session_id });
    await t.local.call("session.prompt", { session_id, text: "typed in studio" });
    t.hooks().emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await until(() => t.localEvents.some((e) => e.event.type === "done"), "the first turn to end");
    expect(t.localEvents.concat(r.events).some((e) => e.event.type === "user_prompt")).toBe(false);
    await r.client.call("session.prompt", { session_id, text: "typed on the phone" });
    await until(() => t.localEvents.some((e) => e.event.type === "user_prompt"), "Studio's user_prompt");
    expect(t.localEvents.find((e) => e.event.type === "user_prompt")!.event).toEqual({ type: "user_prompt", text: "typed on the phone" });
    await until(() => r.events.some((e) => e.event.type === "user_prompt"), "the phone's own user_prompt");
  });

  it("history gives the last records, whether a turn runs, and the waiting question; answering closes the card everywhere", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const { session_id } = await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.local.call("session.prompt", { session_id, text: "first question" });
    t.hooks().emit({ type: "message", role: "assistant", content: [{ type: "text", text: "first answer" }], messageId: "m1" });
    t.hooks().emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await until(() => t.localEvents.some((e) => e.event.type === "done"), "the first turn to end");
    const r = await remoteClient(port, token);
    await r.client.call("session.create", { reopen_session_id: session_id });
    await r.client.call("session.prompt", { session_id, text: "second, from the phone" });
    const ask = t.hooks().decide(toToolCall({ toolName: "AskUserQuestion", input: { questions: QUESTIONS }, toolUseId: "q1", cwd: t.ws }));
    await until(() => r.events.some((e) => e.event.type === "question"), "the question card");
    type H = { records: Array<{ type: string; text?: string }>; running: boolean; questions: Array<{ request_id: string; questions: unknown }> };
    const h = await r.client.call<H>("session.history", { session_id });
    expect(h.running).toBe(true);
    expect(h.records.map((x) => x.type)).toEqual(expect.arrayContaining(["user", "assistant", "turn_end"]));
    expect(h.records.some((x) => x.type === "assistant" && x.text === "first answer")).toBe(true);
    expect(h.records.some((x) => x.type === "user" && x.text === "second, from the phone")).toBe(true);
    expect(h.questions).toHaveLength(1);
    expect(h.questions[0]!.questions).toEqual(QUESTIONS.map((q) => expect.objectContaining({ question: q.question })));
    const limited = await r.client.call<H>("session.history", { session_id, limit: 1 });
    expect(limited.records).toHaveLength(1);
    await r.client.call("session.answer", { session_id, request_id: h.questions[0]!.request_id, answers: { "Which color?": "Blue" } });
    await expect(ask).resolves.toMatchObject({ action: "answer" });
    await until(() => t.localEvents.some((e) => e.event.type === "question_resolved"), "Studio's question_resolved");
    expect((await r.client.call<H>("session.history", { session_id })).questions).toEqual([]);
    expect(await code(r.client.call("session.history", { session_id: "not-live" }))).not.toBe("ok");
  });

  it("a phone turn runs the AI, model and effort Studio's picker shows, even before Studio sent a turn", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    // A new chat on the default model; then the user picks Haiku / Medium in Studio without sending.
    const { session_id } = await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.local.call("session.turn_defaults", { session_id, cli: "claude", model: "haiku", effort: "medium", auto_review: "every", reviewers: [{ cli: "codex", model: "gpt-5.5" }] });
    const r = await remoteClient(port, token);
    await r.client.call("session.create", { reopen_session_id: session_id });
    // The phone may not set them itself.
    expect(await code(r.client.call("session.turn_defaults", { session_id, model: "opus" }))).toBe(NOT_ALLOWED);
    await r.client.call("session.prompt", { session_id, text: "which model?" });
    type H = { records: Array<{ type: string; model?: string; effort?: string; cli?: string }> };
    const user = (await r.client.call<H>("session.history", { session_id })).records.find((x) => x.type === "user")!;
    expect(user).toMatchObject({ cli: "claude", model: "haiku", effort: "medium" });
    expect(sess(t, session_id).autoReview).toBe("every");
    expect(sess(t, session_id).reviewers).toEqual([{ cli: "codex", model: "gpt-5.5" }]);
  });

  it("the phone is told what its next turn runs on, and the turn runs on that (T-191)", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const { session_id } = await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws, model: "opus", effort: "high" });
    const r = await remoteClient(port, token);
    await r.client.call("session.create", { reopen_session_id: session_id });
    type H = { next: unknown; records: Array<{ type: string; model?: string; effort?: string; cli?: string }> };
    const next = async () => (await r.client.call<H>("session.history", { session_id })).next;
    const told = () => r.events.filter((e) => e.event.type === "next_turn").map((e) => e.event);
    // Studio has not said anything yet: what the chat was made with.
    expect(await next()).toEqual({ cli: "claude", model: "opus", effort: "high" });
    // Only another AI: the model of the first one does not go along.
    await t.local.call("session.turn_defaults", { session_id, cli: "codex" });
    expect(await next()).toEqual({ cli: "codex" });
    await t.local.call("session.turn_defaults", { session_id, cli: "claude", model: "haiku", effort: "low" });
    await t.local.call("session.turn_defaults", { session_id, cli: "claude", model: "haiku", effort: "low", auto_review: "every" });
    expect(await next()).toEqual({ cli: "claude", model: "haiku", effort: "low" });
    expect(told()).toEqual([
      { type: "next_turn", cli: "codex" },
      { type: "next_turn", cli: "claude", model: "haiku", effort: "low" },
    ]);
    await r.client.call("session.prompt", { session_id, text: "go" });
    const h = await r.client.call<H>("session.history", { session_id });
    expect(h.records.find((x) => x.type === "user")).toMatchObject({ cli: "claude", model: "haiku", effort: "low" });
  });

  it("a chat without a name shows the phone its first message, secrets masked before it is cut (T-191)", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const { session_id } = await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws });
    const secret = "hunter2" + "hunter2".repeat(8);
    await t.local.call("session.prompt", { session_id, text: `log in with "password": "${secret}"\nplease` });
    const r = await remoteClient(port, token);
    type L = { sessions: Array<{ title: string; first_message?: string }> };
    const row = async (c: RpcClient) => (await c.call<L>("session.list", { external: false })).sessions[0]!;
    expect((await row(r.client)).first_message).toBe('log in with "password": [REDACTED]');
    expect(await row(t.local)).not.toHaveProperty("first_message");
    await t.local.call("session.rename", { session_id, title: "Login" });
    expect(await row(r.client)).toMatchObject({ title: "Login" });
    expect(await row(r.client)).not.toHaveProperty("first_message");
  });

  it("new turn defaults never change a turn that is already running", async () => {
    const t = setup();
    await enable(t);
    const { session_id } = await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.local.call("session.prompt", { session_id, text: "go", auto_review: "off" });
    await t.local.call("session.turn_defaults", { session_id, auto_review: "every", reviewers: [{ cli: "codex", model: "gpt-5.5" }] });
    expect(sess(t, session_id).autoReview).toBe("off");
    expect(await code(t.local.call("session.turn_defaults", { session_id, cli: "nope" }))).not.toBe("ok");
  });

  it("writes in chats for the phone only while the user lets it; looking and stopping stay (T-280.7)", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const { session_id } = await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws });
    const r = await remoteClient(port, token);
    for (const m of ["phone.settings", "phone.set"]) expect(await code(r.client.call(m, { chats: true })), m).toBe(NOT_ALLOWED);
    expect(await t.local.call("phone.set", { chats: false })).toEqual({ projects: [], chats: false, approve: false, pin: "none" });
    expect(await r.client.call("core.info")).toMatchObject({ chats: false });
    for (const [m, p] of [["session.prompt", { text: "hi" }], ["session.answer", { request_id: "q", cancel: true }]] as const) {
      await expect(r.client.call(m, { session_id, ...p }), m).rejects.toMatchObject({ code: NOT_ALLOWED, data: { code: "chats_off" } });
    }
    expect(t.sent).toEqual([]);
    await r.client.call("session.create", { reopen_session_id: session_id });
    expect(await r.client.call("session.history", { session_id })).toMatchObject({ running: false });
    expect(await code(r.client.call("session.abort", { session_id }))).toBe("ok");
    await t.local.call("phone.set", { chats: true });
    await r.client.call("session.prompt", { session_id, text: "hi" });
    expect(t.sent).toHaveLength(1);
    // Damaged: nobody knows what the user chose.
    const again = setup();
    writeFileSync(path.join(again.dataDir, "phone.json"), "{");
    expect(await again.local.call("phone.settings")).toEqual({ projects: [], chats: false, approve: false, pin: "none", broken: true });
  });

  it("core.info tells a remote client only the version and what it may do", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const r = await remoteClient(port, token);
    expect(Object.keys(await r.client.call<object>("core.info"))).toEqual(["version", "chats", "approve"]);
    expect(await t.local.call<object>("core.info")).toHaveProperty("dataDir");
  });

  it("drops a client that stops answering pings (phone asleep, network gone)", async () => {
    const t = setup({ heartbeatMs: 40 });
    const { token, port } = await enable(t);
    const alive = await remoteClient(port, token);
    const dead = new WebSocket(`ws://${REMOTE_HOST}:${port}${REMOTE_PATH}`, [REMOTE_PROTOCOL, `auth.${token}`], { autoPong: false });
    sockets.push(dead);
    await new Promise((res, rej) => {
      dead.once("open", res);
      dead.once("error", rej);
    });
    const closed = new Promise((res) => dead.once("close", res));
    await closed;
    expect(alive.ws.readyState).toBe(WebSocket.OPEN);
  });
});

describe("chats on the phone: states, pull requests, secrets (T-327.1)", () => {
  const SECRET = "hunter2-hunter2-hunter2";
  type States = { chats: Array<{ session_id: string; state: string; ended?: { outcome: string } }>; cards: Array<{ session_id: string; event: { type: string; locked?: boolean } }> };
  type Rows = { sessions: Array<{ session_id: string; workspace: string; state: string; ended?: { outcome: string }; prs: Array<{ number: number }> }> };
  const chat = async (t: Setup) => (await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws })).session_id;

  it("says which chat needs the user, runs or is over, without attaching to it", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const id = await chat(t);
    const r = await remoteClient(port, token);
    const states = () => r.client.call<States>("session.states");
    const row = async () => (await r.client.call<Rows>("session.list")).sessions.find((x) => x.session_id === id)!;
    expect(await states()).toEqual({ chats: [{ session_id: id, state: "idle" }], cards: [] });
    const turn = async (stop: "completed" | "interrupted" | "error") => {
      const n = t.localEvents.filter((e) => e.event.type === "done").length;
      t.hooks().emit({ type: "turn.end", stop, durationMs: 1 });
      await until(() => t.localEvents.filter((e) => e.event.type === "done").length > n, "the turn to end");
    };
    await t.local.call("session.prompt", { session_id: id, text: "go" });
    expect((await states()).chats).toEqual([{ session_id: id, state: "running" }]);
    expect(await row()).not.toHaveProperty("ended");
    const ask = t.hooks().decide(toToolCall({ toolName: "AskUserQuestion", input: { questions: QUESTIONS }, toolUseId: "q1", cwd: t.ws }));
    await until(() => t.localEvents.some((e) => e.event.type === "question"), "the question card");
    const waiting = await states();
    expect(waiting.chats[0]!.state).toBe("needs_you");
    expect(waiting.cards).toEqual([{ session_id: id, event: expect.objectContaining({ type: "question" }) }]);
    expect(r.events).toEqual([]);
    const { request_id } = waiting.cards[0]!.event as unknown as { request_id: string };
    await r.client.call("session.answer", { session_id: id, request_id, answers: { "Which color?": "Blue" } });
    await ask;
    await turn("completed");
    for (const [stop, outcome] of [["interrupted", "stopped"], ["error", "failed"], ["completed", "done"]] as const) {
      await t.local.call("session.prompt", { session_id: id, text: stop });
      await turn(stop);
      expect((await states()).chats[0]).toMatchObject({ state: "idle", ended: { outcome } });
      expect(await row()).toMatchObject({ state: "idle", ended: { outcome } });
    }
  });

  it("gives the folder's name, not its path, and the chat's pull requests", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const id = await chat(t);
    const pr = { url: "https://github.com/a/b/pull/7", repo: "a/b", number: 7, title: "x", state: "merged", draft: false, conflict: false, checks: "pass", additions: 1, deletions: 1, sessions: [id], linked_at: 1 };
    t.core.prs.list = async () => [pr, { ...pr, number: 8, sessions: ["other"] }] as never;
    const r = await remoteClient(port, token);
    const res = await r.client.call<Rows>("session.list");
    expect(res.sessions[0]).toMatchObject({ session_id: id, workspace: path.basename(t.ws), prs: [{ url: pr.url, number: 7, state: "merged", draft: false, checks: "pass" }] });
    expect(res.sessions[0]!.prs).toHaveLength(1);
    const opened = await r.client.call("session.create", { reopen_session_id: id });
    expect(opened).toEqual({ session_id: id, reopened: true });
    expect(JSON.stringify([res, opened])).not.toContain(path.basename(os.tmpdir()));
  });

  it("masks secrets in all it sends of a chat; Studio still sees them", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const id = await chat(t);
    const r = await remoteClient(port, token);
    await r.client.call("session.create", { reopen_session_id: id });
    await r.client.call("session.prompt", { session_id: id, text: `my password: ${SECRET}` });
    const h = t.hooks();
    // In pieces, and with the value on the next line.
    for (const text of ["The pass", "word: hunter2-", "hunter2-hunter2\nThe token:\n", "hunter2-hunter2", "-hunter2\nAnd the end"]) h.emit({ type: "text.delta", text });
    h.emit({ type: "thinking.delta", text: SECRET });
    h.emit({ type: "message", role: "assistant", content: [{ type: "text", text: `password: ${SECRET}` }], messageId: "m1" });
    await until(() => r.events.some((e) => JSON.stringify(e).includes("And the end")), "the rest of the message, before the turn ends");
    h.emit({ type: "tool.start", callId: "c1", name: "shell", args: { command: `curl -H "token: ${SECRET}"`, content: SECRET } } as never);
    h.emit({ type: "tool.end", callId: "c1", ok: true, output: SECRET } as never);
    const questions = [{ ...QUESTIONS[0]!, question: `Is it password=${SECRET}?` }];
    const ask = h.decide(toToolCall({ toolName: "AskUserQuestion", input: { questions }, toolUseId: "q1", cwd: t.ws }));
    await until(() => r.events.some((e) => e.event.type === "question"), "the question card");
    expect(r.events.find((e) => e.event.type === "question")!.event).toMatchObject({ locked: true });
    const history = await r.client.call("session.history", { session_id: id });
    const seen = JSON.stringify([r.events, history, await r.client.call("session.states"), await r.client.call("session.list")]);
    expect(seen).not.toContain(SECRET);
    expect(seen).toContain("[REDACTED]");
    expect(JSON.stringify(t.localEvents)).toContain(SECRET);
    await t.local.call("session.abort", { session_id: id });
    await ask;
  });

  it("a phone that comes in the middle of a line does not get the second half of a secret", async () => {
    const t = setup();
    const { token, port } = await enable(t);
    const id = await chat(t);
    await t.local.call("session.prompt", { session_id: id, text: "go" });
    t.hooks().emit({ type: "text.delta", text: "password: hunter2-" });
    const r = await remoteClient(port, token);
    await r.client.call("session.create", { reopen_session_id: id });
    t.hooks().emit({ type: "text.delta", text: "hunter2-hunter2\n" });
    await until(() => r.events.some((e) => e.event.type === "token"), "the line");
    expect(JSON.stringify(r.events)).not.toContain("hunter2");
  });
});

describe("the phone web app on the remote port (T-015.2)", () => {
  type Res = { status: number; headers: Record<string, string | string[] | undefined>; body: string };
  const get = (port: number, p: string, method = "GET", host?: string) =>
    new Promise<Res>((resolve, reject) => {
      const req = request({ host: REMOTE_HOST, port, path: p, method, ...(host ? { headers: { host } } : {}) }, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      });
      req.on("error", reject).end();
    });

  function webDir() {
    const dir = tmp("remote-web-");
    mkdirSync(path.join(dir, "assets"));
    writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>5ilence</title>");
    writeFileSync(path.join(dir, "assets", "app-1.js"), "console.log(1)");
    writeFileSync(path.join(dir, "manifest.webmanifest"), "{}");
    writeFileSync(path.join(dir, ".secret"), "no");
    writeFileSync(path.join(dir, "notes.txt"), "no");
    return dir;
  }

  it("serves the listed files without the token, with strict headers", async () => {
    const t = setup({}, webDir());
    const { port } = await enable(t);
    const page = await get(port, "/", "GET", "box.tail1234.ts.net");
    expect(page.status).toBe(200);
    expect(page.body).toContain("<title>5ilence</title>");
    expect(page.headers["content-type"]).toContain("text/html");
    const csp = String(page.headers["content-security-policy"]);
    for (const d of ["default-src 'none'", "script-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "connect-src 'self' ws://box.tail1234.ts.net wss://box.tail1234.ts.net"]) expect(csp).toContain(d);
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
    expect(page.headers["cache-control"]).toBe("no-cache");
    const js = await get(port, "/assets/app-1.js?v=1");
    expect(js.status).toBe(200);
    expect(js.headers["content-type"]).toContain("text/javascript");
    expect(js.headers["cache-control"]).toContain("immutable");
    expect((await get(port, "/manifest.webmanifest")).headers["content-type"]).toContain("application/manifest+json");
    const head = await get(port, "/index.html", "HEAD");
    expect(head.status).toBe(200);
    expect(head.body).toBe("");
  });

  it("serves nothing outside the list: dotfiles, other types, traversal, other methods, odd hosts in the CSP", async () => {
    const t = setup({}, webDir());
    const { port } = await enable(t);
    for (const p of ["/.secret", "/notes.txt", "/../package.json", "/assets/../index.html", "/%2e%2e/index.html", "/assets%5capp-1.js", "/ASSETS/app-1.js", "/rpc"]) {
      expect((await get(port, p)).status, p).toBe(404);
    }
    expect((await get(port, "/index.html", "POST")).status).toBe(405);
    const odd = await get(port, "/", "GET", "evil.example;script-src *");
    expect(String(odd.headers["content-security-policy"])).toContain("connect-src 'self';");
  });

  it("finds files of a rebuild made while it runs", async () => {
    const dir = webDir();
    const t = setup({}, dir);
    const { port } = await enable(t);
    writeFileSync(path.join(dir, "assets", "app-2.js"), "console.log(2)");
    await new Promise((r) => setTimeout(r, 2100));
    expect((await get(port, "/assets/app-2.js")).status).toBe(200);
  });

  it("without a web folder every page is a 404, as before", async () => {
    const t = setup();
    const { port } = await enable(t);
    expect((await get(port, "/")).status).toBe(404);
  });
});

describe("steps allowed from the phone (T-327.4)", () => {
  type Seen = { cards: Array<{ event: { request_id: string; computer?: string; input: Record<string, string> } }> };
  async function world() {
    const t = setup();
    const { token, port } = await enable(t);
    const { session_id } = await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.local.call("session.prompt", { session_id, text: "go" });
    const r = await remoteClient(port, token);
    let n = 0;
    /** The AI asks for a step: its card on the phone, and what the core decides in the end. */
    const ask = async (toolName: string, input: Record<string, unknown>) => {
      const answer = t.hooks().decide(toToolCall({ toolName, input, toolUseId: `c${++n}`, cwd: t.ws }));
      let card: Seen["cards"][number]["event"] | undefined;
      for (const end = Date.now() + 5_000; !card && Date.now() < end; ) card = (await r.client.call<Seen>("session.states")).cards.at(-1)?.event;
      return { answer, card: card!, say: (decision: string, more = {}) => r.client.call("session.permission", { session_id, request_id: card!.request_id, decision, ...more }) };
    };
    const waiting = async () => (await r.client.call<Seen>("session.states")).cards.length;
    return { t, r, session_id, ask, waiting };
  }
  const on = (t: Setup) => t.local.call("phone.set", { approve: true });

  it("only when the user turned it on; refusing always works", async () => {
    const w = await world();
    const a = await w.ask("Bash", { command: "npm install left-pad" });
    expect(await w.r.client.call("core.info")).toMatchObject({ approve: false });
    await expect(a.say("allow_once")).rejects.toMatchObject({ code: NOT_ALLOWED, data: { code: "approve_off" } });
    expect(await a.say("deny")).toEqual({ ok: true });
    expect(await a.answer).toMatchObject({ action: "deny" });
    await on(w.t);
    expect(await w.r.client.call("core.info")).toMatchObject({ approve: true });
    const b = await w.ask("Bash", { command: "npm install left-pad" });
    expect(b.card).toMatchObject({ input: { command: "npm install left-pad" } });
    expect(b.card.computer).toBeUndefined();
    expect(await b.say("allow_once")).toEqual({ ok: true });
    expect(await b.answer).toMatchObject({ action: "allow" });
    expect(await b.say("allow_once"), "answered already").toEqual({ ok: false });
    expect(readFileSync(path.join(w.t.dataDir, "audit.jsonl"), "utf8")).toContain(`"method":"session.permission","request_id":"${b.card.request_id}","decision":"allow_once"`);
  });

  it("this step only: no rule, no older words for one", async () => {
    const w = await world();
    await on(w.t);
    const a = await w.ask("Bash", { command: "npm install left-pad" });
    for (const p of [["allow_always"], ["deny_always"], [undefined, { allow: true, remember: true }]] as const) expect(await code(a.say(p[0] as string, p[1]))).not.toBe("ok");
    expect(await w.waiting()).toBe(1);
    await a.say("allow_once", { remember: true, scope: "workspace" });
    expect(await a.answer).toMatchObject({ action: "allow" });
    const b = await w.ask("Bash", { command: "npm install left-pad" });
    expect(await w.waiting(), "asks again").toBe(1);
    // Studio is faster: the phone's word comes to nothing.
    await w.t.local.call("session.permission", { session_id: w.session_id, request_id: b.card.request_id, decision: "deny" });
    expect(await b.say("allow_once")).toEqual({ ok: false });
    expect(await b.answer).toMatchObject({ action: "deny" });
  });

  it("not what the phone cannot show in full, and nothing in Bypass", async () => {
    const w = await world();
    await on(w.t);
    await w.t.local.call("session.set_permission", { session_id: w.session_id, permission: "manual" });
    for (const [tool, input, computer] of [
      ["Write", { file_path: path.join(w.t.ws, "a.ts"), content: "x" }, "edit"],
      ["mcp__db__drop", { table: "users" }, "tool"],
      ["Bash", { command: "curl -H 'Authorization: Bearer abcdef1234567890abcdef' https://x.dev" }, "text"],
      ["Bash", { command: "echo a \u202e b; npm i x" }, "text"],
    ] as const) {
      const a = await w.ask(tool, input);
      expect(a.card.computer, tool).toBe(computer);
      await expect(a.say("allow_once"), tool).rejects.toMatchObject({ code: NOT_ALLOWED, data: { code: "card_computer" } });
      expect(await w.waiting(), tool).toBe(1);
      await a.say("deny");
      expect(await a.answer).toMatchObject({ action: "deny" });
    }
    const late = await w.ask("Bash", { command: "npm install left-pad" });
    expect(late.card.computer).toBeUndefined();
    await w.t.local.call("session.set_permission", { session_id: w.session_id, permission: "bypass" });
    if (await w.waiting()) await expect(late.say("allow_once")).rejects.toMatchObject({ data: { code: "card_computer" } });
    await late.say("deny");
  });

  it("tells the phone once of a chat that waits, and of none that was answered in time", async () => {
    const sent: string[] = [];
    const t = setup({}, undefined, { tellPhoneMs: 300, sendPush: async (_k, _p, what) => (sent.push(what), { ok: true }) });
    await enable(t);
    await t.local.call("push.subscribe", { subscription: browser().subscription });
    const { session_id } = await t.local.call<{ session_id: string }>("session.create", { workspace: t.ws });
    await t.local.call("session.prompt", { session_id, text: "go" });
    const ask = (id: string) => t.hooks().decide(toToolCall({ toolName: "Bash", input: { command: "npm i x" }, toolUseId: id, cwd: t.ws }));
    const cards = () => t.core.sessions.states().cards.map((c) => c.event.request_id);
    const deny = (request_id: string) => t.local.call("session.permission", { session_id, request_id, decision: "deny" });
    void ask("a");
    await until(() => cards().length === 1, "a card");
    await deny(cards()[0]!);
    await new Promise((r) => setTimeout(r, 500));
    expect(sent).toEqual([]);
    void ask("b");
    void ask("c");
    await until(() => sent.length > 0, "the notice");
    await new Promise((r) => setTimeout(r, 300));
    expect(sent).toEqual(["chat"]);
    for (const id of cards()) await deny(id);
  });
});
