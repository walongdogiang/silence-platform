// A message whose AI could not start (not installed, agy signed out) has a bubble in Studio, so the core keeps it
// too (T-269): Rewind and Fork count bubbles. No AI ever gets it, and it changes nothing for the ones that answer.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { CliNotFoundError, LoginNeeded, type Backend, type BackendHooks, type StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { TranscriptMessage } from "../metrics/metrics.js";
import { ChatLog, type ChatRecord } from "../store/chatLog.js";
import { redactBroad } from "../store/redact.js";
import type { ClientEvent } from "./manager.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const notFound = () => new CliNotFoundError("CLI not found: install it");
const signedOut = () => new LoginNeeded("Authentication required", "agy login required: run `agy` once and log in");

/** A CLI that keeps its sessions (what it was sent), cut on resume like Claude's; `startError` makes `start` throw. */
function fakeCli(id: string) {
  const ctl: { startError?: () => Error; gate?: Promise<void>; onSend?: (text: string, cwd: string) => void } = {};
  const sessions = new Map<string, TranscriptMessage[]>();
  const starts: StartOptions[] = [];
  const hooks: BackendHooks[] = [];
  const got: string[] = [];
  const reverted: string[] = [];
  let closed = 0;
  let n = 0;
  const backend: Backend = {
    info: fakeInfo(id),
    start: async (opts, h) => {
      await ctl.gate;
      if (ctl.startError) throw ctl.startError();
      starts.push(opts);
      hooks.push(h);
      const bid = opts.resume && !opts.resume.fork ? opts.resume.backendSessionId : `${id}-s${starts.length}`;
      let log = [...((opts.resume && sessions.get(opts.resume.backendSessionId)) ?? [])];
      const at = opts.resume?.atMessageId;
      if (at) log = log.slice(0, log.findIndex((m) => m.uuid === at) + 1);
      sessions.set(bid, log);
      return {
        send: async ({ text }) => {
          got.push(text);
          const k = ++n;
          log.push({ type: "user", uuid: `u${k}`, message: { role: "user", content: [{ type: "text", text }] } }, { type: "assistant", uuid: `a${k}`, message: { content: [{ type: "text", text: "ok" }] } });
          ctl.onSend?.(text, opts.cwd);
          setTimeout(() => {
            h.emit({ type: "ready", backendSessionId: bid, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
            h.emit({ type: "message", role: "assistant", content: [{ type: "text", text: `${id} ok` }], messageId: `a${k}` });
            h.emit({ type: "turn.end", stop: "completed", durationMs: 1, ref: `t${k}` });
          }, 1);
        },
        interrupt: async () => {},
        close: async () => void closed++,
        ...(id === "codex" ? { revertTo: async (ref: string) => void reverted.push(ref) } : {}),
      };
    },
  };
  /** Prompts a session holds now. */
  const prompts = (bid: string) => (sessions.get(bid) ?? []).filter((m) => m.type === "user").map((m) => (m.message as { content: Array<{ text: string }> }).content[0]!.text);
  return { backend, ctl, sessions, starts, hooks, got, reverted, prompts, closed: () => closed };
}

function setup(o: { dataDir?: string; git?: boolean } = {}) {
  const dataDir = o.dataDir ?? tmp("undel-data-");
  const ai = { claude: fakeCli("claude"), codex: fakeCli("codex"), agy: fakeCli("agy") };
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("undel-home-"),
    sessions: {
      backends: { claude: ai.claude.backend, codex: ai.codex.backend, agy: ai.agy.backend },
      listExternal: async () => [],
      deleteBackend: async () => {},
      externalMessages: async (bid) => ai.claude.sessions.get(bid) ?? [],
      ...(o.git ? {} : { snapshot: async () => null }),
      claudeDir: tmp("undel-claude-"),
    },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const waiters: Array<(stop: string) => void> = [];
  client.onNotification((method, params) => {
    const ev = (params as { event?: ClientEvent }).event;
    if (method === "session.event" && ev?.type === "done") waiters.shift()?.(ev.stop);
  });
  const create = async (p: Record<string, unknown> = {}) => (await client.call<{ session_id: string }>("session.create", { workspace: tmp("undel-ws-"), ...p })).session_id;
  /** One message as Studio sends it; how its turn ended. */
  const say = async (sid: string, text: string, cli: string) => {
    const done = new Promise<string>((r) => waiters.push(r));
    await client.call("session.prompt", { session_id: sid, text, cli });
    const stop = await done;
    await core.sessions.settle();
    return stop;
  };
  const records = async (sid: string): Promise<ChatRecord[]> => {
    await core.sessions.settle();
    return new ChatLog(dataDir).read(sid);
  };
  const users = async (sid: string) => (await records(sid)).flatMap((r) => (r.type === "user" ? [r.text] : []));
  const rewind = (sid: string, keep: number, text: string, more: Record<string, unknown> = {}) => client.call("session.rewind", { session_id: sid, keep_user_turns: keep, text, ...more });
  return { core, client, ai, create, say, records, users, rewind, dataDir };
}

describe("rewind after a message whose AI could not start (T-269)", () => {
  for (const cli of ["claude", "codex", "agy"] as const) {
    it(`${cli}: cuts at the message picked, not one later`, async () => {
      const t = setup();
      const other = cli === "agy" ? "codex" : "agy";
      const sid = await t.create({ backend: cli });
      await t.say(sid, "one", cli);
      t.ai[other].ctl.startError = other === "agy" ? signedOut : notFound;
      expect(await t.say(sid, "two", other)).toBe("error");
      await t.say(sid, "three", cli);
      await t.say(sid, "four", cli);
      expect(await t.users(sid)).toEqual(["one", "two", "three", "four"]);

      await t.rewind(sid, 2, "three");
      expect(await t.users(sid)).toEqual(["one", "two"]);
      // The chat's own AI loses exactly the turns dropped.
      if (cli === "claude") expect(t.ai.claude.prompts("claude-s1")).toEqual(["one"]);
      if (cli === "codex") expect(t.ai.codex.reverted).toEqual(["t2"]);
      expect(await t.say(sid, "five", cli)).toBe("completed");
      expect(await t.users(sid)).toEqual(["one", "two", "five"]);
    });
  }

  it("to the failed message itself: it goes, and the AI that never got it is left alone", async () => {
    const t = setup();
    const sid = await t.create();
    await t.say(sid, "one", "claude");
    t.ai.codex.ctl.startError = notFound;
    await t.say(sid, "two", "codex");
    await t.rewind(sid, 1, "two");
    expect(await t.users(sid)).toEqual(["one"]);
    expect(t.ai.claude.starts).toHaveLength(1);
    expect(t.ai.claude.closed()).toBe(0);
    await t.say(sid, "two again", "claude");
    expect(t.ai.claude.got).toEqual(["one", "two again"]);
  });

  it("to the failed message with answered ones after it: they are dropped from the AI too", async () => {
    const t = setup();
    const sid = await t.create();
    await t.say(sid, "one", "claude");
    t.ai.agy.ctl.startError = signedOut;
    await t.say(sid, "two", "agy");
    await t.say(sid, "three", "claude");
    await t.rewind(sid, 1, "two");
    expect(await t.users(sid)).toEqual(["one"]);
    expect(t.ai.claude.prompts("claude-s1")).toEqual(["one"]);
  });

  it("the first message failed: cutting the next one starts a new session", async () => {
    const t = setup();
    const sid = await t.create();
    t.ai.codex.ctl.startError = notFound;
    await t.say(sid, "one", "codex");
    await t.say(sid, "two", "claude");
    await t.rewind(sid, 1, "two");
    expect(await t.users(sid)).toEqual(["one"]);
    expect(t.ai.claude.starts.map((s) => s.resume)).toEqual([undefined, undefined]);
  });

  it("codex: the first message failed: the next one is cut by a new session, not by reverting its first turn", async () => {
    const t = setup();
    const sid = await t.create({ backend: "codex" });
    t.ai.agy.ctl.startError = signedOut;
    await t.say(sid, "one", "agy");
    await t.say(sid, "two", "codex");
    await t.rewind(sid, 1, "two");
    expect(t.ai.codex.reverted).toEqual([]);
    expect(t.ai.codex.starts.map((s) => s.resume)).toEqual([undefined, undefined]);
  });

  it("dropping only a failed message keeps what was written after it: an AI that lost its session does not get it back", async () => {
    const t = setup();
    const sid = await t.create({ backend: "codex" });
    await t.say(sid, "one", "codex");
    t.ai.agy.ctl.startError = signedOut;
    await t.say(sid, "two", "agy");
    await t.say(sid, "three", "codex");
    await t.say(sid, "four", "claude");
    await t.rewind(sid, 2, "three"); // codex lost "three": its next turn starts a new session
    await t.rewind(sid, 1, "two");
    expect(await t.users(sid)).toEqual(["one"]);
    await t.say(sid, "five", "codex");
    expect(t.ai.codex.starts.at(-1)?.resume).toBeUndefined();
    expect(t.ai.codex.got.at(-1)).toContain("one");
    expect(t.ai.codex.got.at(-1)).not.toContain("three");
  });

  it("the next answered message holds a key: chat.jsonl has it redacted, Claude does not", async () => {
    const t = setup();
    const sid = await t.create();
    await t.say(sid, "one", "claude");
    t.ai.codex.ctl.startError = notFound;
    await t.say(sid, "two", "codex");
    await t.say(sid, "use password: hunter2hunter2 please", "claude");
    expect((await t.users(sid))[2]).toContain("[REDACTED]");
    await t.rewind(sid, 1, "two");
    expect(t.ai.claude.prompts("claude-s1")).toEqual(["one"]);
  });

  // T-293: `chat.jsonl` is not written again, so a chat may hold copies of both kinds.
  it.each(["before T-293", "today"])("rewinds to a message whose copy was masked %s", async (when) => {
    const t = setup();
    const sid = await t.create();
    const text = `password: getPassword() gives "password": "${"hunter2".repeat(2)}"`;
    await t.say(sid, "one", "claude");
    await t.say(sid, text, "claude");
    await t.say(sid, "three", "claude");
    const file = new ChatLog(t.dataDir).file(sid);
    const today = (await t.users(sid))[1]!;
    expect(today).toBe('password: getPassword() gives "password": "[REDACTED]"');
    const old = redactBroad(text);
    if (when !== "today") writeFileSync(file, readFileSync(file, "utf8").replace(JSON.stringify(today), JSON.stringify(old)));
    const copy = when === "today" ? today : old;
    expect((await t.users(sid))[1]).toBe(copy);
    const before = readFileSync(file, "utf8").split("\n").slice(0, 3);
    await t.rewind(sid, 1, when === "today" ? text : copy); // Studio sends what it shows: typed now, or read from the file
    expect(await t.users(sid)).toEqual(["one"]);
    expect(t.ai.claude.prompts("claude-s1")).toEqual(["one", text, "three"].slice(0, t.ai.claude.prompts("claude-s1").length));
    expect(readFileSync(file, "utf8").split("\n").slice(0, 3)).toEqual(before);
  });

  it("a chat continued from a Claude session made outside: cut at the message picked, never an earlier one", async () => {
    const start = async () => {
      const t = setup();
      const msg = (k: string, text: string): TranscriptMessage[] => [
        { type: "user", uuid: `xu${k}`, message: { role: "user", content: [{ type: "text", text }] } },
        { type: "assistant", uuid: `xa${k}`, message: { content: [{ type: "text", text: "ok" }] } },
      ];
      t.ai.claude.sessions.set("outside", msg("1", "older"));
      const sid = await t.create({ resume_backend_session: "outside" });
      t.ai.codex.ctl.startError = notFound;
      return { ...t, sid, kept: () => t.ai.claude.prompts("outside") };
    };
    const a = await start(); // bubbles: older, one, two (failed), three
    await a.say(a.sid, "one", "claude");
    await a.say(a.sid, "two", "codex");
    await a.say(a.sid, "three", "claude");
    await a.rewind(a.sid, 3, "three");
    expect(a.kept()).toEqual(["older", "one"]);
    const b = await start(); // older, one, two (failed)
    await b.say(b.sid, "one", "claude");
    await b.say(b.sid, "two", "codex");
    await b.rewind(b.sid, 1, "one");
    expect(b.kept()).toEqual(["older"]);
    const c = await start(); // older, one (failed), one (Retry)
    await c.say(c.sid, "one", "codex");
    await c.say(c.sid, "one", "claude");
    await c.rewind(c.sid, 1, "one");
    expect(c.kept()).toEqual(["older"]);
  });

  it("a chat deleted while the AI was starting does not come back on disk", async () => {
    const t = setup();
    const sid = await t.create();
    await t.say(sid, "one", "claude");
    let open = () => {};
    t.ai.codex.ctl.gate = new Promise((r) => (open = r));
    t.ai.codex.ctl.startError = notFound;
    const sent = t.client.call("session.prompt", { session_id: sid, text: "two", cli: "codex" }).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 50));
    expect(await t.client.call("session.delete", { session_ids: [sid] })).toMatchObject({ deleted: [sid] });
    open();
    await sent;
    expect(await t.records(sid)).toEqual([]);
  });

  it("the chat's own AI is still signed out: its failed message can be rewound", async () => {
    const dataDir = tmp("undel-data-");
    const ws = tmp("undel-ws-");
    const first = setup({ dataDir });
    const sid = await first.create({ workspace: ws, backend: "agy" });
    await first.say(sid, "one", "agy");
    const t = setup({ dataDir });
    t.ai.agy.ctl.startError = signedOut;
    await t.client.call("session.create", { workspace: ws, reopen_session_id: sid });
    expect(await t.say(sid, "two", "agy")).toBe("error");
    await t.rewind(sid, 1, "two");
    expect(await t.users(sid)).toEqual(["one"]);
    // Signed in: goes on with the old session.
    t.ai.agy.ctl.startError = undefined;
    expect(await t.say(sid, "two", "agy")).toBe("completed");
    expect(t.ai.agy.starts.at(-1)?.resume?.backendSessionId).toBe("agy-s1");
  });

  it("refuses when Studio's message is not the one the core would cut", async () => {
    const t = setup();
    const sid = await t.create();
    await t.say(sid, "one", "claude");
    t.ai.codex.ctl.startError = notFound;
    await t.say(sid, "two", "codex");
    await expect(t.rewind(sid, 1, "something else")).rejects.toThrow(/not found/);
    expect(await t.users(sid)).toEqual(["one", "two"]);
  });

  it("a start that fails for any other reason is kept too: Studio shows that bubble as well", async () => {
    const t = setup();
    const sid = await t.create({ backend: "agy" });
    await t.say(sid, "one", "agy");
    t.ai.codex.ctl.startError = () => new Error("boom");
    await expect(t.client.call("session.prompt", { session_id: sid, text: "two", cli: "codex" })).rejects.toThrow("boom");
    await t.say(sid, "three", "agy");
    await t.rewind(sid, 2, "three");
    expect(await t.users(sid)).toEqual(["one", "two"]);
  });

  it("fork cuts at the message picked", async () => {
    const t = setup();
    const sid = await t.create();
    await t.say(sid, "one", "claude");
    t.ai.codex.ctl.startError = notFound;
    await t.say(sid, "two", "codex");
    await t.say(sid, "three", "claude");
    const at = async (keep: number, text: string) => (await t.client.call<{ session_id: string }>("session.fork", { session_id: sid, keep_user_turns: keep, text })).session_id;
    const third = await at(2, "three");
    expect(await t.users(third)).toEqual(["one", "two"]);
    expect(t.ai.claude.starts.at(-1)?.resume).toMatchObject({ backendSessionId: "claude-s1", fork: true, atMessageId: "a1" });
    const second = await at(1, "two");
    expect(await t.users(second)).toEqual(["one"]);
    expect(t.ai.claude.starts.at(-1)?.resume).toMatchObject({ backendSessionId: "claude-s1", fork: true, atMessageId: "a1" });
  });

  it("puts the code back across a failed message, and from it", async () => {
    const t = setup({ git: true });
    const ws = tmp("undel-git-");
    const git = (...a: string[]) => execFileSync("git", a, { cwd: ws });
    git("init", "-q");
    git("config", "user.email", "t@t");
    git("config", "user.name", "t");
    git("config", "core.autocrlf", "false");
    writeFileSync(path.join(ws, "a.txt"), "v0\n");
    git("add", ".");
    git("commit", "-q", "-m", "init");
    const read = () => readFileSync(path.join(ws, "a.txt"), "utf8");
    t.ai.agy.ctl.onSend = (text, cwd) => writeFileSync(path.join(cwd, "a.txt"), `${text}\n`);
    t.ai.codex.ctl.startError = notFound;
    const sid = await t.create({ workspace: ws, backend: "agy", worktree: "off" });
    await t.say(sid, "one", "agy");
    await t.say(sid, "two", "codex");
    await t.say(sid, "three", "agy");
    expect(read()).toBe("three\n");
    expect(await t.client.call("session.rewind_preview", { session_id: sid, keep_user_turns: 1 })).toMatchObject({ other: ["a.txt"] });
    await t.rewind(sid, 1, "two", { code: true, conversation: false });
    expect(read()).toBe("one\n");
    // No AI ran since: the rewind can still be undone.
    await t.say(sid, "failed too", "codex");
    expect(await t.client.call("session.rewind_state", { session_id: sid })).toMatchObject({ undo: { restored: 1 } });
    await t.rewind(sid, 0, "one", { code: true, files: ["a.txt"] });
    expect(read()).toBe("v0\n");
    expect(await t.users(sid)).toEqual([]);
  }, 60_000);
});

describe("retry after a failed start (T-269)", () => {
  it("Retry on the error card: one message in the core per bubble, and the AI gets it once", async () => {
    const t = setup();
    const sid = await t.create();
    await t.say(sid, "one", "claude");
    t.ai.codex.ctl.startError = notFound;
    expect(await t.say(sid, "two", "codex")).toBe("error");
    expect(await t.say(sid, "two", "codex")).toBe("error");
    t.ai.codex.ctl.startError = undefined;
    expect(await t.say(sid, "two", "codex")).toBe("completed");
    expect(await t.users(sid)).toEqual(["one", "two", "two", "two"]);
    expect(t.ai.codex.got).toHaveLength(1);
    expect(t.ai.codex.got[0]!.match(/two/g)).toHaveLength(1);
    expect(t.ai.codex.got[0]).toContain("one"); // the turn it has not seen
  });

  it("Retry in the message menu (rewind, then send): the message is there once", async () => {
    const t = setup();
    const sid = await t.create();
    await t.say(sid, "one", "claude");
    t.ai.codex.ctl.startError = notFound;
    await t.say(sid, "two", "codex");
    await t.rewind(sid, 1, "two");
    t.ai.codex.ctl.startError = undefined;
    expect(await t.say(sid, "two", "codex")).toBe("completed");
    expect(await t.users(sid)).toEqual(["one", "two"]);
  });
});

describe("a failed message changes nothing for the AIs that answer (T-269)", () => {
  it("the chat's AI gets no extra context", async () => {
    const t = setup();
    const sid = await t.create();
    await t.say(sid, "one", "claude");
    t.ai.codex.ctl.startError = notFound;
    await t.say(sid, "two", "codex");
    await t.say(sid, "three", "claude");
    expect(t.ai.claude.got).toEqual(["one", "three"]);
  });

  it("an AI that failed to start still gets the turns it missed before that", async () => {
    const t = setup();
    const sid = await t.create({ backend: "codex" });
    await t.say(sid, "one", "codex");
    await t.say(sid, "missed by codex", "claude");
    t.ai.codex.ctl.startError = notFound;
    await t.say(sid, "failed", "codex");
    t.ai.codex.ctl.startError = undefined;
    await t.say(sid, "four", "codex");
    expect(t.ai.codex.starts.at(-1)?.resume?.backendSessionId).toBe("codex-s1");
    expect(t.ai.codex.got.at(-1)).toContain("missed by codex");
    expect(t.ai.codex.got.at(-1)).not.toContain("failed");
  });

  it("a late message of the AI that answered stays with its own turn", async () => {
    const t = setup();
    const sid = await t.create();
    await t.say(sid, "one", "claude");
    t.ai.codex.ctl.startError = notFound;
    await t.say(sid, "two", "codex");
    // Background work Claude started in turn 1 ends now.
    t.ai.claude.hooks[0]!.emit({ type: "message", role: "assistant", content: [{ type: "text", text: "late result" }], messageId: "late" });
    expect((await t.records(sid)).at(-1)).toMatchObject({ type: "assistant", turn: 1, text: "late result" });
    t.ai.codex.ctl.startError = undefined;
    await t.say(sid, "three", "codex");
    expect(t.ai.codex.got[0]).toContain("late result");
  });

  it("the chat reopens with the AI that answered last", async () => {
    const dataDir = tmp("undel-data-");
    const ws = tmp("undel-ws-");
    const first = setup({ dataDir });
    const sid = await first.create({ workspace: ws });
    await first.say(sid, "one", "claude");
    first.ai.codex.ctl.startError = notFound;
    await first.say(sid, "two", "codex");
    const t = setup({ dataDir });
    t.ai.claude.sessions.set("claude-s1", first.ai.claude.sessions.get("claude-s1")!);
    await t.client.call("session.create", { workspace: ws, reopen_session_id: sid });
    expect(t.ai.codex.starts).toHaveLength(0);
    expect(t.ai.claude.starts[0]?.resume?.backendSessionId).toBe("claude-s1");
    await t.say(sid, "three", "claude");
    await t.rewind(sid, 1, "two");
    expect(await t.users(sid)).toEqual(["one"]);
  });

  it("the phone's history does not show it: the phone keeps the text in its box", async () => {
    const t = setup();
    const sid = await t.create();
    await t.say(sid, "one", "claude");
    t.ai.codex.ctl.startError = notFound;
    await t.say(sid, "two", "codex");
    const h = await t.client.call<{ records: ChatRecord[] }>("session.history", { session_id: sid });
    expect(h.records.map((r) => r.type)).toEqual(["user", "assistant", "turn_end"]);
  });
});
