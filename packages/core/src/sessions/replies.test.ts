// T-390: the replies an AI offers stand under its last answer, and a click on one is an answer to that and to nothing else.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, Decision, StartOptions, ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { REPLIES_TOOL, type Offer } from "../replies/replies.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const failed = (p: Promise<unknown>) => p.then(() => "ok", (e: { data?: { code?: string } } & Error) => e.data?.code ?? e.message);
type Ev = { type: string; [k: string]: unknown };
type Rec = { type: string; turn?: number; text?: string; replies?: Offer; reply_to?: string };

function run(o: { dataDir?: string; home?: string; max?: number } = {}) {
  const dataDir = o.dataDir ?? tmp("replies-data-");
  const home = o.home ?? tmp("replies-home-");
  const sent: string[] = [];
  const clis = new Map<string, { opts: StartOptions; hooks: BackendHooks }>();
  const backend: Backend = {
    info: fakeInfo("claude", { decide: "callback" }),
    start: async (opts, hooks) => {
      clis.set(opts.sessionId, { opts, hooks });
      return {
        send: async (m) => void sent.push(m.text),
        interrupt: async () => hooks.emit({ type: "turn.end", stop: "interrupted", durationMs: 1 }),
        close: async () => undefined,
      };
    },
  };
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home,
    sessions: { backends: { claude: backend }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("replies-claude-"), maxConcurrent: o.max ?? 4 },
  });
  const connect = (remote: boolean) => {
    const [a, b] = memoryPair();
    core.server.attach(a, remote ? { origin: "remote", allow: REMOTE_ALLOW, onClose: (ctx) => core.sessions.detach(ctx) } : {});
    const client = new RpcClient(b);
    const events: Array<{ session_id: string; event: Ev }> = [];
    client.onNotification((method, p) => void (method === "session.event" && events.push(p as never)));
    return { call: <T = Record<string, unknown>>(m: string, p?: unknown) => client.call<T>(m, p), events };
  };
  const studio = connect(false);
  const phone = connect(true);
  const ws = new Map<string, string>();
  const create = async (more: Record<string, unknown> = {}) => {
    const workspace = tmp("replies-ws-");
    const { session_id } = await studio.call<{ session_id: string }>("session.create", { workspace, ...more });
    ws.set(session_id, workspace);
    await phone.call("session.create", { reopen_session_id: session_id });
    return session_id;
  };
  let n = 0;
  const offer = async (id: string, replies: unknown, parentCallId?: string): Promise<{ d: Decision; text?: string }> => {
    const { opts, hooks } = clis.get(id)!;
    const callId = `r${++n}`;
    const args = { replies };
    const tool: ToolCall = { callId, kind: "agent", name: REPLIES_TOOL, args, raw: { tool: `mcp__silence__${REPLIES_TOOL}`, input: args }, cwd: "", ...(parentCallId ? { parentCallId } : {}) };
    const d = await hooks.decide(tool);
    if (d.action !== "allow") {
      hooks.emit({ type: "tool.end", callId, ok: false, output: "denied", untrusted: false });
      return { d };
    }
    hooks.emit({ type: "tool.start", callId, name: REPLIES_TOOL, args });
    const r = await opts.coreTools!.find((t) => t.name === REPLIES_TOOL)!.run(args);
    hooks.emit({ type: "tool.end", callId, ok: !r.isError, output: r.text, untrusted: false });
    return { d, text: r.text };
  };
  const dones = (id: string) => studio.events.filter((e) => e.session_id === id && e.event.type === "done").map((e) => e.event);
  /** What the turn ended with, as Studio hears it. */
  const end = async (id: string, stop = "completed"): Promise<Offer | undefined> => {
    const before = dones(id).length;
    clis.get(id)!.hooks.emit({ type: "turn.end", stop, durationMs: 1 } as never);
    await vi.waitFor(() => expect(dones(id).length).toBeGreaterThan(before), { timeout: 10_000, interval: 5 });
    return dones(id).at(-1)!.replies as Offer | undefined;
  };
  const say = (session_id: string, text: string, more: Record<string, unknown> = {}) => studio.call("session.prompt", { session_id, text, ...more });
  /** A whole turn that ends with `replies` offered. */
  const asks = async (id: string, replies = ["Merge", "Not yet"], text = "do it") => {
    await say(id, text);
    await offer(id, replies);
    return (await end(id))!;
  };
  const records = async (session_id: string, by = studio) => (await by.call<{ records: Rec[] }>("session.history", { session_id, ...(by === studio ? { all: true } : {}) })).records;
  const users = async (id: string) => (await records(id)).filter((r) => r.type === "user").map((r) => r.text);
  return { core, dataDir, home, ws, studio, phone, sent, clis, create, offer, end, say, asks, records, users };
}

describe("replies under an answer (T-390)", () => {
  it.each(["agent", "ask", "plan"] as const)("are told when the turn ends, with no card, no step and nothing before that (%s, Manual)", async (mode) => {
    const t = run();
    const id = await t.create({ mode, permission: "manual" });
    await t.say(id, "do it");
    expect((await t.offer(id, ["Merge", "Not yet"])).d.action).toBe("allow");
    expect(JSON.stringify(t.studio.events)).not.toContain("Not yet");
    const got = await t.end(id);
    expect(got?.items).toEqual(["Merge", "Not yet"]);
    expect(t.studio.events.filter((e) => ["permission", "tool_start", "tool_end"].includes(e.event.type))).toEqual([]);
    for (const by of [t.studio, t.phone]) {
      const recs = await t.records(id, by);
      expect(recs.filter((r) => r.type === "tool")).toEqual([]);
      expect(recs.at(-1)).toMatchObject({ type: "turn_end", replies: got });
    }
  });

  it("the last call counts, a wrong one changes nothing, a sub-agent has no say", async () => {
    const t = run();
    const id = await t.create();
    await t.say(id, "do it");
    await t.offer(id, ["A"]);
    await t.offer(id, ["B"]);
    expect((await t.offer(id, ["/compact"])).text).toMatch(/plain words/);
    expect((await t.offer(id, ["C"], "agent-1")).d).toMatchObject({ action: "deny" });
    expect((await t.end(id))?.items).toEqual(["B"]);
    expect((await t.offer(id, ["late"])).text).toMatch(/turn is over/);
  });

  it("are not there after a turn that was stopped or failed, nor in the next one", async () => {
    const t = run();
    const id = await t.create();
    for (const stop of ["error", "interrupted"]) {
      await t.say(id, "do it");
      await t.offer(id, ["Merge"]);
      expect(await t.end(id, stop)).toBeUndefined();
    }
    await t.asks(id);
    await t.say(id, "and now?");
    expect(await t.end(id)).toBeUndefined();
  });

  it("go when the AI asks a question after them", async () => {
    const t = run();
    const id = await t.create();
    await t.say(id, "do it");
    await t.offer(id, ["Merge"]);
    const questions = [{ question: "Which?", header: "", options: [{ label: "A", description: "" }, { label: "B", description: "" }], multiSelect: false }];
    const asked = t.clis.get(id)!.hooks.decide({ callId: "q", kind: "question", name: "ask_user", args: { questions }, raw: { tool: "AskUserQuestion", input: { questions } }, cwd: "" });
    await vi.waitFor(() => expect(t.studio.events.some((e) => e.event.type === "question")).toBe(true));
    const { request_id } = t.studio.events.find((e) => e.event.type === "question")!.event;
    await t.studio.call("session.answer", { session_id: id, request_id, answers: { "Which?": "A" } });
    await asked;
    expect(await t.end(id)).toBeUndefined();
  });

  it("what the AI wrote before and after the call stays two paragraphs, on both screens", async () => {
    const t = run();
    const id = await t.create();
    await t.say(id, "do it");
    const { hooks } = t.clis.get(id)!;
    hooks.emit({ type: "text.delta", text: "Done." });
    await t.offer(id, ["Merge"]);
    hooks.emit({ type: "text.delta", text: "Merge" });
    hooks.emit({ type: "text.delta", text: " it?" });
    await t.end(id);
    for (const by of [t.studio, t.phone]) expect(by.events.filter((e) => e.event.type === "token").map((e) => e.event.text).join("")).toBe("Done.\n\nMerge it?");
  });

  it("also when the call was refused", async () => {
    const home = tmp("replies-home-");
    writeFileSync(path.join(home, "permissions.yaml"), "deny:\n  - mcp__silence__suggest_replies\n");
    const t = run({ home });
    const id = await t.create();
    await t.say(id, "do it");
    const { hooks } = t.clis.get(id)!;
    hooks.emit({ type: "text.delta", text: "Do" });
    await t.offer(id, ["Merge"], "agent-1"); // of a sub-agent: the main one is in the middle of a word
    hooks.emit({ type: "text.delta", text: "ne." });
    expect((await t.offer(id, ["Merge"])).d.action).toBe("deny");
    hooks.emit({ type: "text.delta", text: "Merge it?" });
    await t.end(id);
    expect(t.studio.events.filter((e) => e.event.type === "token").map((e) => e.event.text).join("")).toBe("Done.\n\nMerge it?");
  });

  it("go when the AI says more by itself while the checks still run", async () => {
    const home = tmp("replies-home-");
    const ws = tmp("replies-ws-");
    const check = `node -e "setTimeout(() => {}, 1500)"`;
    mkdirSync(path.join(home, "projects", path.basename(ws)), { recursive: true });
    writeFileSync(path.join(home, "projects", path.basename(ws), "verify.yaml"), `rules:\n  - when: ['*.txt']\n    run: ${JSON.stringify(check)}\n`);
    const t = run({ home });
    const id = await t.create({ workspace: ws });
    const { hooks } = t.clis.get(id)!;
    const turn = async (more?: string) => {
      const checked = () => t.studio.events.filter((e) => e.event.type === "verify").length;
      const before = checked();
      await t.say(id, "do it");
      writeFileSync(path.join(ws, "a.txt"), "x");
      hooks.emit({ type: "tool.start", callId: "w", name: "write", args: { path: "a.txt" } });
      hooks.emit({ type: "tool.end", callId: "w", ok: true, output: "", untrusted: false });
      await t.offer(id, ["Merge"]);
      const ended = t.end(id);
      if (more) hooks.emit({ type: "text.delta", text: more });
      const got = await ended;
      expect(checked()).toBe(before + 1);
      return got;
    };
    expect((await turn())?.items).toEqual(["Merge"]);
    expect(await turn("The tests failed. Shall I revert?")).toBeUndefined();
  }, 60_000);

  it("a check that fails takes them away, and the AI is told to offer them again", async () => {
    const home = tmp("replies-home-");
    const ws = tmp("replies-ws-");
    const check = `"${process.execPath}" -e "process.exit(require('fs').existsSync('bad') ? 1 : 0)"`;
    mkdirSync(path.join(home, "projects", path.basename(ws)), { recursive: true });
    writeFileSync(path.join(home, "projects", path.basename(ws), "verify.yaml"), `rules:\n  - when: ['*.txt']\n    run: ${JSON.stringify(process.platform === "win32" ? `& ${check}` : check)}\n`);
    writeFileSync(path.join(ws, "bad"), "");
    const t = run({ home });
    const id = await t.create({ workspace: ws });
    const { hooks } = t.clis.get(id)!;
    const round = async (n: number, replies?: string[]) => {
      if (replies) await t.offer(id, replies);
      hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
      await vi.waitFor(() => expect(t.sent).toHaveLength(n), { timeout: 20_000 });
    };
    await t.say(id, "do it");
    writeFileSync(path.join(ws, "a.txt"), "x");
    hooks.emit({ type: "tool.start", callId: "w", name: "write", args: { path: "a.txt" } });
    hooks.emit({ type: "tool.end", callId: "w", ok: true, output: "", untrusted: false });
    await round(2, ["Merge"]);
    expect(t.sent[1]).toMatch(/call it again/);
    await round(3); // nothing was offered in this round: nothing to say about it
    expect(t.sent[2]).not.toMatch(/call it again/);
    await t.offer(id, ["Merge"]);
    expect(await t.end(id)).toBeUndefined(); // the last round is over and the check still fails
  }, 60_000);
});

describe("a click (T-390)", () => {
  it("is a message of the user with the words of the button, marked as one", async () => {
    const t = run();
    const id = await t.create();
    const { id: reply_to } = await t.asks(id);
    await t.say(id, "Merge", { reply_to });
    expect(t.sent).toEqual(["do it", "Merge"]);
    expect(await t.end(id)).toBeUndefined();
    expect((await t.records(id)).filter((r) => r.type === "user").map((r) => r.text)).toEqual(["do it", "Merge"]);
    const log = await t.core.sessions["o" as never]["chats" as never];
    expect((await (log as { read(id: string): Promise<Rec[]> }).read(id)).filter((r) => r.type === "user").map((r) => r.reply_to)).toEqual([undefined, reply_to]);
  });

  it("answers no permission card", async () => {
    const t = run();
    const id = await t.create({ permission: "manual" });
    const { id: reply_to } = await t.asks(id, ["Allow", "Deny"]);
    await t.say(id, "go on");
    const card = t.clis.get(id)!.hooks.decide({ callId: "x", kind: "shell", name: "shell", args: { command: "npm install left-pad" }, raw: { tool: "Bash", input: { command: "npm install left-pad" } }, cwd: "" });
    await vi.waitFor(() => expect(t.studio.events.some((e) => e.event.type === "permission")).toBe(true));
    for (const by of [t.studio, t.phone]) expect(await failed(by.call("session.prompt", { session_id: id, text: "Allow", reply_to, request_id: uuid(1) }))).toBe("reply_over");
    const { request_id } = t.studio.events.find((e) => e.event.type === "permission")!.event;
    await t.studio.call("session.permission", { session_id: id, request_id, decision: "deny" });
    expect((await card).action).toBe("deny");
  });

  it("on an answer that is not the last one is refused, everywhere, and leaves nothing", async () => {
    const t = run();
    const id = await t.create();
    const old = await t.asks(id);
    const now = await t.asks(id, ["Delete it", "Keep it"], "next");
    const click = (by: typeof t.phone, text: string, reply_to: string, n: number) => failed(by.call("session.prompt", { session_id: id, text, reply_to, request_id: uuid(n) }));
    for (const by of [t.studio, t.phone]) {
      expect(await click(by, "Merge", old.id, 1)).toBe("reply_over");
      // Words that were not on a button of this answer.
      expect(await click(by, "Merge", now.id, 2)).toBe("reply_over");
    }
    expect(t.sent).toEqual(["do it", "next"]);
    expect(await t.users(id)).toEqual(["do it", "next"]);
    expect((await t.phone.call<{ waiting: unknown[] }>("session.history", { session_id: id })).waiting).toEqual([]);
    expect(await click(t.phone, "Keep it", now.id, 3)).toBe("ok");
    expect(t.sent.at(-1)).toBe("Keep it");
  });

  it("is refused once the AI said more by itself, and no screen offers it any more", async () => {
    const t = run();
    const id = await t.create();
    const { id: reply_to } = await t.asks(id);
    const { hooks } = t.clis.get(id)!;
    hooks.emit({ type: "text.delta", text: "The tests failed. Shall I revert?" });
    hooks.emit({ type: "message", role: "assistant", content: "The tests failed. Shall I revert?" } as never);
    expect(await t.end(id)).toBeUndefined();
    for (const by of [t.studio, t.phone]) expect(await failed(by.call("session.prompt", { session_id: id, text: "Merge", reply_to, request_id: uuid(1) }))).toBe("reply_over");
    const recs = (await t.records(id, t.phone)).filter((r) => r.type !== "tool");
    expect(recs.at(-1)!.replies).toBeUndefined();
    expect(t.sent).toEqual(["do it"]);
  });

  it("that another message overtook does not wait in line", async () => {
    const t = run();
    const id = await t.create();
    const { id: reply_to } = await t.asks(id);
    const [first, second] = await Promise.all([failed(t.say(id, "wait, look again")), failed(t.phone.call("session.prompt", { session_id: id, text: "Merge", reply_to, request_id: uuid(1) }))]);
    expect([first, second]).toContain("ok"); // whichever was first
    await t.end(id);
    await new Promise((r) => setTimeout(r, 100));
    expect(t.sent).toHaveLength(2);
    expect((await t.phone.call<{ waiting: unknown[] }>("session.history", { session_id: id })).waiting).toEqual([]);
  });

  it("sent twice by the phone is one message, also after 5ilence was started again", async () => {
    const t = run();
    const id = await t.create();
    const { id: reply_to } = await t.asks(id);
    const click = (by: typeof t.phone) => by.call("session.prompt", { session_id: id, text: "Merge", reply_to, request_id: uuid(5) });
    expect(await Promise.all([click(t.phone), click(t.phone)])).toMatchObject([{ turn: 2 }, { turn: 2 }]);
    await t.end(id);
    expect(await click(t.phone)).toMatchObject({ turn: 2 });
    await t.core.sessions.settle();
    const t2 = run({ dataDir: t.dataDir, home: t.home });
    await t2.studio.call("session.create", { workspace: t.ws.get(id), reopen_session_id: id });
    expect(await click(t2.phone)).toMatchObject({ turn: 2 });
    expect([t.sent, t2.sent]).toEqual([["do it", "Merge"], []]);
  });

  it("works in a chat that was opened again, and in a fork of it", async () => {
    const t = run();
    const id = await t.create();
    const { id: reply_to } = await t.asks(id);
    await t.core.sessions.settle();
    const t2 = run({ dataDir: t.dataDir, home: t.home });
    await t2.studio.call("session.create", { workspace: t.ws.get(id), reopen_session_id: id });
    expect((await t2.records(id)).at(-1)?.replies?.id).toBe(reply_to);
    const fork = await t2.studio.call<{ session_id: string }>("session.fork", { session_id: id });
    expect((await t2.records(fork.session_id)).at(-1)?.replies?.id).toBe(reply_to);
    await t2.say(fork.session_id, "Not yet", { reply_to });
    await t2.say(id, "Merge", { reply_to });
    expect(t2.sent.map((x) => x.split("\n").at(-1))).toEqual(["Not yet", "Merge"]);
  });

  it("waits for a free slot as a message of Studio does", async () => {
    const t = run({ max: 1 });
    const [id, other] = [await t.create(), await t.create()];
    const { id: reply_to } = await t.asks(id);
    await t.say(other, "long work");
    await t.phone.call("session.prompt", { session_id: id, text: "Merge", reply_to, request_id: uuid(9) });
    expect(t.sent).toEqual(["do it", "long work"]);
    await t.end(other);
    await vi.waitFor(() => expect(t.sent).toEqual(["do it", "long work", "Merge"]));
  });

  it("after a rewind answers what is the last answer then", async () => {
    const t = run();
    const id = await t.create();
    const first = await t.asks(id);
    const second = await t.asks(id, ["Delete it"], "next");
    await t.studio.call("session.rewind", { session_id: id, keep_user_turns: 1, code: false });
    expect(await failed(t.say(id, "Delete it", { reply_to: second.id }))).toBe("reply_over");
    expect(await failed(t.say(id, "Merge", { reply_to: first.id }))).toBe("ok");
  });
});

describe("a reply clicked on the phone that stands in line for a slot (T-429)", () => {
  it("does not go out when the phone may not write any more; clicked again once it may, it does", async () => {
    const t = run({ max: 1 });
    const [id, other] = [await t.create(), await t.create()];
    const { id: reply_to } = await t.asks(id);
    await t.say(other, "long");
    const click = (n: number) => t.phone.call("session.prompt", { session_id: id, text: "Merge", request_id: uuid(n), reply_to });
    await click(1);
    await t.studio.call("phone.set", { chats: false });
    await t.end(other);
    await vi.waitFor(() => expect(t.phone.events.filter((e) => e.session_id === id && e.event.type === "error").map((e) => e.event.error)).toMatchObject([{ code: "chats_off" }]));
    expect(t.sent).toEqual(["do it", "long"]);
    expect(await t.users(id)).toEqual(["do it"]);
    await t.studio.call("phone.set", { chats: true });
    await click(2);
    await vi.waitFor(() => expect(t.sent).toEqual(["do it", "long", "Merge"]));
  });
});
