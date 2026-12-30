// Images are numbered through the whole chat, and the AI is told the numbers the user sees (T-372.16).
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, StartOptions, UserMessage } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { TranscriptMessage } from "../metrics/metrics.js";
import { ChatLog, type ChatBody, type ChatRecord } from "../store/chatLog.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import { planBackfill } from "./backfill.js";
import { buildDelta } from "./delta.js";
import { MAX_IMAGES_CHARS, nextImage, parseImages, promptText, renumber } from "./images.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const PNG = "data:image/png;base64,QUJD";
const pngs = (n: number) => Array.from({ length: n }, () => PNG);
const failed = (p: Promise<unknown>) => p.then(() => "ok", (e: Error) => e.message);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
type Ev = { type: string; [k: string]: unknown };

function run(o: { refuses?: () => string | undefined } = {}) {
  const sent: Array<{ cli: string } & UserMessage> = [];
  const started: Array<{ cli: string } & StartOptions> = [];
  const hooks = new Map<string, BackendHooks>();
  /** What Claude's own transcript holds. */
  const transcript: TranscriptMessage[] = [];
  const fake = (id: string): Backend => ({
    info: fakeInfo(id),
    start: async (opts, h) => {
      started.push({ cli: id, ...opts });
      hooks.set(id, h);
      return {
        send: async (m) => {
          sent.push({ cli: id, ...m });
          if (id === "claude") transcript.push({ type: "user", uuid: `u${transcript.length}`, message: { content: [{ type: "image" }, { type: "text", text: m.text }] } } as TranscriptMessage, { type: "assistant", uuid: `a${transcript.length}`, message: {} } as TranscriptMessage);
        },
        interrupt: async () => {},
        close: async () => {},
        ...(o.refuses ? { refusesImages: async () => o.refuses!() } : {}),
      };
    },
  });
  const dataDir = tmp("num-data-");
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("num-home-"),
    sessions: { backends: { claude: fake("claude"), codex: fake("codex") }, listExternal: async () => [], externalMessages: async () => transcript, snapshot: async () => null, claudeDir: tmp("num-claude-") },
  });
  const connect = (remote: boolean) => {
    const [a, b] = memoryPair();
    core.server.attach(a, remote ? { origin: "remote", allow: REMOTE_ALLOW, onClose: (ctx) => core.sessions.detach(ctx) } : {});
    const client = new RpcClient(b);
    const events: Ev[] = [];
    client.onNotification((method, p) => void (method === "session.event" && events.push((p as { event: Ev }).event)));
    return { call: <T = Record<string, unknown>>(m: string, p?: unknown) => client.call<T>(m, p), events };
  };
  const studio = connect(false);
  const phone = connect(true);
  const create = async (more: Record<string, unknown> = {}) => {
    const { session_id } = await studio.call<{ session_id: string }>("session.create", { workspace: tmp("num-ws-"), ...more });
    return session_id;
  };
  const end = async (cli = "claude") => {
    const before = studio.events.filter((e) => e.type === "done").length;
    hooks.get(cli)!.emit({ type: "ready", backendSessionId: `bs-${cli}`, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } } as never);
    hooks.get(cli)!.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await vi.waitFor(() => expect(studio.events.filter((e) => e.type === "done").length).toBeGreaterThan(before));
    await core.sessions.settle();
  };
  const users = async (id: string) => {
    await core.sessions.settle();
    return (await new ChatLog(dataDir).read(id)).flatMap((r) => (r.type === "user" ? [{ text: r.text, images: r.images, from: r.image_from }] : []));
  };
  const say = (session_id: string, text: string, images: number, more: Record<string, unknown> = {}) => studio.call("session.prompt", { session_id, text, ...(images ? { images: pngs(images) } : {}), ...more });
  return { core, dataDir, sent, started, studio, phone, create, end, users, say, transcript };
}

describe("the numbers", () => {
  it("run on through the chat, and stand after the user's text", async () => {
    const t = run();
    const id = await t.create();
    await t.say(id, "look", 3, { image_from: 1 });
    await t.end();
    await t.say(id, "no picture", 0);
    await t.end();
    await t.say(id, "like [Image #2], see [Image #4]", 2, { image_from: 4, context: "ctx" });
    expect(t.sent.map((m) => m.text)).toEqual([
      "look\n\nAttached to this message, in this order: [Image #1], [Image #2], [Image #3]",
      "no picture",
      "like [Image #2], see [Image #4]\n\nAttached to this message, in this order: [Image #4], [Image #5]\n\nctx",
    ]);
    expect(await t.users(id)).toEqual([{ text: "look", images: 3, from: 1 }, { text: "no picture" }, { text: "like [Image #2], see [Image #4]", images: 2, from: 4 }].map((u) => ({ images: undefined, from: undefined, ...u })));
    expect(t.studio.events.some((e) => e.type === "images_numbered")).toBe(false);
  });

  it("a client that shows an old number is told the new one, and its text follows; earlier images keep theirs", async () => {
    const t = run();
    const id = await t.create();
    await t.say(id, "", 3);
    await t.end();
    await t.say(id, "[Image #2] and [Image #3]", 2, { image_from: 2 });
    expect(t.sent[1]!.text).toMatch(/^\[Image #4\] and \[Image #5\]\n\nAttached.*: \[Image #4\], \[Image #5\]$/);
    expect(t.studio.events.filter((e) => e.type === "images_numbered")).toEqual([{ type: "images_numbered", text: "[Image #4] and [Image #5]", image_from: 4 }]);
    await t.end();
    // It counts a message the core never got: its number is taken.
    await t.say(id, "x", 1, { image_from: 9 });
    expect((await t.users(id)).at(-1)).toMatchObject({ from: 9 });
  });

  it("a message of the phone that waits gets its number when it goes out, after what Studio sent meanwhile", async () => {
    const t = run();
    const id = await t.create();
    await t.phone.call("session.create", { reopen_session_id: id });
    await t.say(id, "one", 2, { image_from: 1 });
    expect(await t.phone.call("session.prompt", { session_id: id, text: "see [Image #1]", images: pngs(2), request_id: uuid(1) })).toMatchObject({ waiting: true });
    await t.end();
    await vi.waitFor(() => expect(t.sent).toHaveLength(2));
    // "[Image #1]" is the chat's first: the phone shows no numbers of its own.
    expect(t.sent[1]!.text).toMatch(/^see \[Image #1\]\n\n.*: \[Image #3\], \[Image #4\]$/);
    expect(t.studio.events.find((e) => e.type === "user_prompt")).toMatchObject({ images: 2, image_from: 3 });
    // Studio had not heard of it yet.
    expect(await failed(t.say(id, "two", 1, { image_from: 3 }))).toContain("already running");
    await t.end();
    await t.say(id, "two", 1, { image_from: 3 });
    expect((await t.users(id)).map((u) => u.from)).toEqual([1, 3, 5]);
  });

  it("a message no AI got keeps its numbers", async () => {
    let why: string | undefined = "this AI takes none";
    const t = run({ refuses: () => why });
    const id = await t.create();
    expect(await failed(t.say(id, "a", 2))).toContain("takes none");
    why = undefined;
    await t.say(id, "a", 2);
    expect((await t.users(id)).map((u) => u.from)).toEqual([1, 3]);
  });

  it("another AI is told which images it does not have, and goes on counting", async () => {
    const t = run();
    const id = await t.create();
    await t.say(id, "a", 3, { cli: "claude" });
    await t.end();
    await t.say(id, "b", 1, { cli: "codex" });
    expect(t.sent[1]).toMatchObject({ cli: "codex" });
    expect(t.sent[1]!.text).toContain("a (with 3 images [Image #1]–[Image #3] that you were not sent)");
    expect(t.sent[1]!.text).toMatch(/b\n\nAttached to this message, in this order: \[Image #4\]$/);
  });
});

describe("limits", () => {
  it("20 images go out; more, or too much together, is refused with the reason and nothing is sent", async () => {
    const t = run();
    const id = await t.create();
    expect(await failed(t.say(id, "x", 21))).toContain("21 images in one message, at most 20");
    const big = `data:image/png;base64,${"A".repeat(5 * 1024 * 1024)}`;
    expect(parseImages([big, big, big, big])).toHaveLength(4);
    expect(5 * big.length).toBeGreaterThan(MAX_IMAGES_CHARS);
    expect(() => parseImages([big, big, big, big, PNG])).toThrow(/larger than 20 MB together/);
    expect(t.sent).toEqual([]);
    await t.say(id, "x", 20);
    expect(t.sent[0]!.images).toHaveLength(20);
  });

  it("the phone: 4, and a fifth is refused, not left out", async () => {
    const t = run();
    const id = await t.create();
    await t.phone.call("session.create", { reopen_session_id: id });
    expect(await failed(t.phone.call("session.prompt", { session_id: id, text: "x", images: pngs(5), request_id: uuid(1) }))).toContain("at most 4");
    expect(t.sent).toEqual([]);
    await t.phone.call("session.prompt", { session_id: id, text: "x", images: pngs(4), request_id: uuid(2) });
    expect(t.sent[0]!.images).toHaveLength(4);
  });
});

describe("rewind and fork", () => {
  /** Two images with a text, then one without, then text only. */
  const three = async () => {
    const t = run();
    const id = await t.create();
    await t.say(id, "first", 2, { image_from: 1 });
    await t.end();
    await t.say(id, "", 3, { image_from: 3 });
    await t.end();
    await t.say(id, "third", 0);
    await t.end();
    return { ...t, id };
  };

  it("a rewind of images only cuts there, and their numbers are given again", async () => {
    const t = await three();
    await t.studio.call("session.rewind", { session_id: t.id, keep_user_turns: 1, text: "[Image #3]" });
    expect(await t.users(t.id)).toEqual([{ text: "first", images: 2, from: 1 }]);
    expect(t.started.at(-1)).toMatchObject({ resume: { fork: false, atMessageId: expect.any(String) } });
    await t.say(t.id, "again", 1, { image_from: 3 });
    expect((await t.users(t.id)).at(-1)).toMatchObject({ from: 3 });
  });

  it("a client that counts one message too many is refused, not cut a message later", async () => {
    const t = await three();
    expect(await failed(t.studio.call("session.rewind", { session_id: t.id, keep_user_turns: 2, text: "[Image #3]" }))).toContain("message not found");
    expect(await failed(t.studio.call("session.fork", { session_id: t.id, keep_user_turns: 2, text: "[Image #3]" }))).toContain("message not found");
    expect(await t.users(t.id)).toHaveLength(3);
  });

  it("the same for an AI whose history the core cannot read, and for a summary", async () => {
    const t = run();
    const id = await t.create({ backend: "codex" });
    await t.say(id, "", 2, { cli: "codex" });
    await t.end("codex");
    await t.say(id, "", 1, { cli: "codex" });
    await t.end("codex");
    for (const m of ["session.rewind", "session.fork"]) expect(await failed(t.studio.call(m, { session_id: id, keep_user_turns: 1, text: "[Image #1]" })), m).toContain("message not found");
    expect(await failed(t.studio.call("session.summarize", { session_id: id, keep_user_turns: 1, text: "[Image #1]", range: "from" }))).toContain("message not found");
    await t.studio.call("session.rewind", { session_id: id, keep_user_turns: 1, text: "[Image #3]" });
    expect(await t.users(id)).toHaveLength(1);
  });

  it("a fork there goes on from the same number", async () => {
    const t = await three();
    const { session_id } = await t.studio.call<{ session_id: string }>("session.fork", { session_id: t.id, keep_user_turns: 1, text: "[Image #3]" });
    await t.say(session_id, "", 1, { image_from: 3 });
    expect((await t.users(session_id)).map((u) => u.from)).toEqual([1, 3]);
  });

  it("a chat from before the numbers still rewinds, and goes on counting", async () => {
    const t = run();
    const id = await t.create();
    const log = new ChatLog(t.dataDir);
    const old = (b: ChatBody) => log.append(id, b);
    for (const [turn, text] of [[1, "old"], [2, ""], [3, "later"]] as const) {
      await old({ type: "user", turn, text, cli: "claude", ...(turn < 3 ? { images: 2 } : {}) });
      await old({ type: "turn_end", turn, stop: "completed" });
      t.transcript.push({ type: "user", uuid: `u${turn}`, message: { content: [{ type: "text", text: text || "[Image #1] [Image #2]" }] } } as TranscriptMessage, { type: "assistant", uuid: `a${turn}`, message: {} } as TranscriptMessage);
    }
    await old({ type: "link", cli: "claude", session: "bs-claude" });
    await t.studio.call("session.rewind", { session_id: id, keep_user_turns: 1, text: "" });
    expect(await t.users(id)).toEqual([{ text: "old", images: 2, from: undefined }]);
    await t.say(id, "x", 1);
    expect((await t.users(id)).at(-1)).toMatchObject({ from: 3 });
  });
});

describe("later", () => {
  const rec = (b: Record<string, unknown>, seq: number) => ({ v: 1, seq, ts: "t", ...b }) as unknown as ChatRecord;

  it("backfill finds a message of images only by its numbers", () => {
    const records = [{ type: "chat.start", cwd: "/w", backend: "claude", mode: "agent" }, { type: "user", turn: 1, text: "", images: 2, image_from: 1 }, { type: "turn_end", turn: 1, stop: "end_turn" }, { type: "user", turn: 2, text: "", images: 1, image_from: 3 }].map(rec);
    const history = [
      { kind: "user" as const, text: promptText("", 2, 1) },
      { kind: "assistant" as const, ref: "m1", text: "a cat", stop: "end_turn" },
      { kind: "user" as const, text: promptText("", 1, 3) },
      { kind: "assistant" as const, ref: "m2", text: "a dog", stop: "end_turn" },
    ];
    expect(planBackfill(records, history, "claude")).toMatchObject({ turn: 2, records: [{ text: "a dog" }] });
    expect(planBackfill(records, history.slice(0, 2), "claude")).toMatchObject({ turn: 2, stop: "lost", records: [] });
    // With a text it is found by that, whatever stands after it.
    const typed = [records[0]!, rec({ type: "user", turn: 1, text: "what", images: 1, image_from: 1 }, 2)];
    expect(planBackfill(typed, [{ kind: "user", text: promptText("what", 1, 1) }, history[3]!], "claude")).toMatchObject({ records: [{ text: "a dog" }] });
  });

  it("counting and renumbering", () => {
    expect(nextImage([{ type: "user", images: 2 }, { type: "assistant" }, { type: "user", images: 1 }, { type: "user", images: 2, image_from: 7 }, { type: "user" }])).toBe(9);
    expect(renumber("[Image #1] [Image #4] [Image #5] [Image #12] Image #4", 4, 2, 11)).toBe("[Image #1] [Image #11] [Image #12] [Image #12] Image #4");
    expect(buildDelta([rec({ type: "chat.start", backend: "claude" }, 1), rec({ type: "user", turn: 1, text: "a", images: 1, image_from: 4 }, 2)], "codex", "f")).toContain("with 1 image [Image #4] that you were not sent");
  });
});
