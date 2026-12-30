// A client may show a message the core has no record of (refused, or stopped while it waited in line) and count it (T-405).
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { TranscriptMessage } from "../metrics/metrics.js";
import { ChatLog, type ChatBody } from "../store/chatLog.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const failed = (p: Promise<unknown>) => p.then(() => "ok", (e: Error) => e.message);

function setup() {
  const dataDir = tmp("miscount-data-");
  const hooks = new Map<string, BackendHooks>(); // by folder: one chat each
  const reverted: string[] = [];
  const starts: StartOptions[] = [];
  const sent: string[] = [];
  /** Claude's own history. */
  const transcript: TranscriptMessage[] = [];
  const prompt = (text: string, uuid: string) => transcript.push({ type: "user", uuid, message: { content: [{ type: "text", text }] } } as TranscriptMessage, { type: "assistant", uuid: `${uuid}-a`, message: {} } as TranscriptMessage);
  let n = 0;
  const fake = (id: string): Backend => ({
    info: fakeInfo(id),
    start: async (opts, h) => {
      hooks.set(opts.cwd, h);
      starts.push(opts);
      return { send: async (m) => {
        n++;
        sent.push(m.text);
        if (id === "claude") prompt(m.text, `u${n}`);
      }, interrupt: async () => {}, close: async () => {}, ...(id === "codex" ? { revertTo: async (ref: string) => void reverted.push(ref) } : {}) };
    },
  });
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("miscount-home-"),
    sessions: { backends: { claude: fake("claude"), codex: fake("codex"), agy: fake("agy") }, maxConcurrent: 1, listExternal: async () => [], externalMessages: async () => transcript, snapshot: async () => null, claudeDir: tmp("miscount-claude-") },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const usersOf = async (id: string) => {
    await core.sessions.settle();
    return (await new ChatLog(dataDir).read(id)).flatMap((r) => (r.type === "user" ? [r.text] : []));
  };
  let done = 0;
  client.onNotification((_m, p) => void ((p as { event?: { type: string } }).event?.type === "done" && done++));
  const create = async (backend: string) => {
    const workspace = tmp("miscount-ws-");
    const { session_id: id } = await client.call<{ session_id: string }>("session.create", { workspace, backend });
    const send = (text: string) => client.call<{ queued?: boolean }>("session.prompt", { session_id: id, text, cli: backend });
    const ready = () => hooks.get(workspace)!.emit({ type: "ready", backendSessionId: `bs-${id}`, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
    const end = async () => {
      const before = done;
      ready();
      hooks.get(workspace)!.emit({ type: "turn.end", stop: "completed", durationMs: 1, ref: `t${n}` });
      await vi.waitFor(() => expect(done).toBeGreaterThan(before));
      await core.sessions.settle();
    };
    const say = async (text: string) => {
      await send(text);
      await end();
    };
    const users = () => usersOf(id);
    /** As Studio asks: `shown` is all it shows, `!` before a message it knows was never sent. */
    const cut = (method: string, shown: string[], pick: number, more = {}) =>
      failed(client.call(method, { session_id: id, keep_user_turns: pick, text: shown[pick], shown: shown.map((x) => (x.startsWith("!") ? { text: x.slice(1), unsent: true } : { text: x })), pick, ...more }));
    const fork = async (p: object) => {
      const { session_id } = await client.call<{ session_id: string }>("session.fork", { session_id: id, ...p });
      return { id: session_id, users: () => usersOf(session_id), send: (text: string) => client.call("session.prompt", { session_id, text, cli: backend }) };
    };
    const log = (b: ChatBody) => new ChatLog(dataDir).append(id, b);
    return { id, send, ready, end, say, users, cut, fork, log, abort: () => client.call("session.abort", { session_id: id }) };
  };
  return { create, reverted, starts, sent, prompt };
}

const NOT_FOUND = /message not found/;

for (const cli of ["claude", "codex", "agy"]) {
  describe(cli, () => {
    /** A chat with a message refused while the second turn ran; what the screen shows of it. */
    const refused = async (lost = "lost", later = ["three", "four"]) => {
      const t = setup();
      const c = await t.create(cli);
      await c.say("one");
      await c.send("two");
      expect(await failed(c.send(lost))).toContain("already running");
      await c.end();
      for (const x of later) await c.say(x);
      expect(await c.users()).toEqual(["one", "two", ...later]);
      return { ...t, c, shown: ["one", "two", lost, ...later] };
    };

    it("a refused message on the screen: a rewind goes to the message picked, also in the AI's own history", async () => {
      const { c, shown, reverted, starts } = await refused();
      expect(await c.cut("session.rewind", shown, 3)).toBe("ok");
      expect(await c.users()).toEqual(["one", "two"]);
      if (cli === "codex") expect(reverted).toEqual(["t3"]);
      if (cli === "claude") expect(starts.at(-1)!.resume).toMatchObject({ fork: false, atMessageId: "u2-a" });
    });

    it("the same words sent again: to the right one when the client says which was refused, else refused and nothing changed", async () => {
      const { c, shown } = await refused("go on", ["go on", "go on"]);
      expect(await c.cut("session.rewind", shown, 3)).toMatch(NOT_FOUND);
      expect(await c.users()).toEqual(["one", "two", "go on", "go on"]);
      expect(await c.cut("session.rewind", ["one", "two", "!go on", "go on", "go on"], 3)).toBe("ok");
      expect(await c.users()).toEqual(["one", "two"]);
    });

    it("to the refused message itself: what came after it goes; when nothing did, the chat and its AI are left alone", async () => {
      const { c, starts } = await refused("lost", []);
      const n = starts.length;
      expect(await c.cut("session.rewind", ["one", "two", "!lost"], 2)).toBe("ok");
      expect(await c.users()).toEqual(["one", "two"]);
      expect(starts).toHaveLength(n);
      await c.say("three");
      expect(await c.cut("session.rewind", ["one", "two", "!lost", "three"], 2)).toBe("ok");
      expect(await c.users()).toEqual(["one", "two"]);
    });

    it("a restore of code only, its preview and a summary look for the message too", async () => {
      const { c, shown } = await refused();
      const other = shown.map((x) => (x === "three" ? "other" : x));
      expect(await c.cut("session.rewind", other, 3, { conversation: false, code: true })).toMatch(NOT_FOUND);
      expect(await c.cut("session.rewind", shown, 3, { conversation: false, code: true })).toContain("turn 3 ");
      expect(await c.cut("session.rewind_preview", other, 3)).toMatch(NOT_FOUND);
      expect(await c.cut("session.rewind_preview", shown, 3)).toBe("ok");
      expect(await c.cut("session.summarize", other, 3, { range: "from" })).toMatch(NOT_FOUND);
      expect(await c.users()).toHaveLength(4);
    });

    it("a fork from the middle, and of all of it: the copy has a session of its own, and its AI knows what stays", async () => {
      const { c, shown, starts, sent } = await refused();
      const mid = await c.fork({ keep_user_turns: 3, text: "three", shown: shown.map((text) => ({ text })), pick: 3 });
      expect(await mid.users()).toEqual(["one", "two"]);
      const whole = await c.fork({});
      expect(await whole.users()).toEqual(["one", "two", "three", "four"]);
      if (cli === "claude") expect(starts.slice(-2).map((x) => x.resume)).toMatchObject([{ fork: true, atMessageId: "u2-a" }, { fork: true }]);
      else {
        expect(starts.slice(-2).map((x) => x.resume)).toEqual([undefined, undefined]);
        await whole.send("five");
        expect(sent.at(-1)).toMatch(/one[^]*four[^]*five/);
      }
      expect(await c.users()).toEqual(["one", "two", "three", "four"]);
    });

    it("stopped while it waited for its turn: the same", async () => {
      const t = setup();
      const [c, other] = [await t.create(cli), await t.create("agy")];
      await c.say("one");
      await other.send("busy");
      expect((await c.send("lost")).queued).toBe(true);
      await c.abort();
      await other.end();
      await c.say("three");
      await c.say("four");
      expect(await c.users()).toEqual(["one", "three", "four"]);
      expect(await c.cut("session.rewind", ["one", "lost", "three", "four"], 2)).toBe("ok");
      expect(await c.users()).toEqual(["one"]);
    });

    it("a chat the core has no messages of, but its AI does: Claude goes back, another AI starts anew", async () => {
      const t = setup();
      t.prompt("old", "o1");
      t.prompt("newer", "o2");
      const c = await t.create(cli);
      c.ready();
      const n = t.starts.length;
      expect(await c.cut("session.rewind", ["old", "newer"], 1)).toBe("ok");
      expect(t.starts.slice(n).map((x) => x.resume?.atMessageId)).toEqual([cli === "claude" ? "o1-a" : undefined]);
    });

    it("a client that only counts: as before", async () => {
      const { c } = await refused();
      expect(await c.cut("session.rewind", ["one", "two", "three"], 2, { shown: undefined })).toBe("ok");
      expect(await c.users()).toEqual(["one", "two"]);
    });
  });
}

describe("Claude", () => {
  it("to a message from outside, when no AI got the one sent here: Claude goes back too, and so does a fork", async () => {
    const t = setup();
    t.prompt("a", "o1");
    t.prompt("b", "o2");
    const c = await t.create("claude");
    c.ready();
    await c.log({ type: "user", turn: 1, text: "c", cli: "claude", undelivered: true });
    await c.log({ type: "turn_end", turn: 1, stop: "error" });
    const shown = [{ text: "a", outside: true }, { text: "b", outside: true }, { text: "c" }];
    const copy = await c.fork({ keep_user_turns: 1, text: "b", shown, pick: 1 });
    expect(await copy.users()).toEqual([]);
    expect(t.starts.at(-1)!.resume).toMatchObject({ fork: true, atMessageId: "o1-a" });
    expect(await c.cut("session.rewind", ["a", "b", "c"], 1, { shown })).toBe("ok");
    expect(await c.users()).toEqual([]);
    expect(t.starts.at(-1)!.resume).toMatchObject({ fork: false, atMessageId: "o1-a" });
  });

  it("not certain where it is in Claude's history: the chat is cut right, and a new session is told what stays", async () => {
    const t = setup();
    const c = await t.create("claude");
    for (const x of ["one", "go"]) await c.say(x);
    t.prompt("go", "typed in a terminal");
    await c.say("three");
    expect(await c.cut("session.rewind", ["one", "go", "three"], 1)).toBe("ok");
    expect(await c.users()).toEqual(["one"]);
    expect(t.starts.at(-1)!.resume).toBeUndefined();
    await c.say("next");
    expect(t.sent.at(-1)).toMatch(/one[^]*next/);
  });

  it("two rewinds in a row: its history still has what the first one cut", async () => {
    const t = setup();
    const c = await t.create("claude");
    for (const x of ["one", "two", "three", "four"]) await c.say(x);
    expect(await c.cut("session.rewind", ["one", "lost", "two", "three", "four"], 4)).toBe("ok");
    expect(await c.cut("session.rewind", ["one", "lost", "two", "three"], 2)).toBe("ok");
    expect(await c.users()).toEqual(["one"]);
    expect(t.starts.at(-1)!.resume).toMatchObject({ atMessageId: "u1-a" });
    expect(await c.cut("session.rewind", ["one", "!lost"], 1)).toBe("ok");
    expect(await c.users()).toEqual(["one"]);
  });

  it("compacted, its history cannot be cut by count: the chat is cut at the message picked all the same", async () => {
    const t = setup();
    const c = await t.create("claude");
    for (const x of ["one", "two", "three"]) await c.say(x);
    await c.log({ type: "compact", cli: "claude", turn: 3 } as unknown as ChatBody);
    expect(await c.cut("session.rewind", ["one", "lost", "two", "three"], 2)).toBe("ok");
    expect(await c.users()).toEqual(["one"]);
  });

  it("a chat with messages from outside: to one of ours, and to one from outside", async () => {
    const t = setup();
    t.prompt("go", "o1");
    t.prompt("old", "o2");
    const c = await t.create("claude");
    for (const x of ["go", "two", "three"]) await c.say(x);
    const shown = [{ text: "go", outside: true }, { text: "old", outside: true }, { text: "go" }, { text: "two" }, { text: "three" }];
    expect(await c.cut("session.rewind", ["go", "old", "go", "two", "three"], 4, { shown })).toBe("ok");
    expect(await c.users()).toEqual(["go", "two"]);
    expect(t.starts.at(-1)!.resume).toMatchObject({ atMessageId: "u2-a" });
    expect(await c.cut("session.rewind", ["go", "old", "go", "two"], 1, { shown: shown.slice(0, 4) })).toBe("ok");
    expect(await c.users()).toEqual([]);
    expect(t.starts.at(-1)!.resume).toMatchObject({ atMessageId: "o1-a" });
  });
});
