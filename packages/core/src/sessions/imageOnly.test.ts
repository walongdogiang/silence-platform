// A message of images only (T-342): sent to every AI, and what reads the chat later copes with a message without text.
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, UserMessage } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { typedPrompt } from "../metrics/metrics.js";
import { ChatLog, type ChatRecord } from "../store/chatLog.js";
import { messagesOf } from "../store/chatSearch.js";
import { planBackfill } from "./backfill.js";
import { buildDelta } from "./delta.js";
import { promptText } from "./images.js";
import { cutPoint } from "./rewind.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const PNG = "data:image/png;base64,QUJD";

function setup() {
  const sent: Array<UserMessage & { cli: string }> = [];
  const hooks = new Map<string, BackendHooks>();
  const fake = (id: string): Backend => ({
    info: fakeInfo(id),
    start: async (_o, h) => {
      hooks.set(id, h);
      return { send: async (m) => void sent.push({ cli: id, ...m }), interrupt: async () => {}, close: async () => {} };
    },
  });
  const dataDir = tmp("img-data-");
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("img-home-"),
    sessions: { backends: { claude: fake("claude"), codex: fake("codex"), agy: fake("agy") }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("img-claude-") },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const create = async (backend: string) => (await client.call<{ session_id: string }>("session.create", { workspace: tmp("img-ws-"), backend })).session_id;
  const end = async (cli: string) => {
    hooks.get(cli)!.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await core.sessions.settle();
  };
  const records = async (id: string) => {
    await core.sessions.settle();
    return new ChatLog(dataDir).read(id);
  };
  return { client, create, end, records, sent };
}

describe("a message of images only (T-342)", () => {
  it.each(["claude", "codex", "agy"])("reaches %s with a text that is not blank; the chat keeps it without text", async (cli) => {
    const t = setup();
    const session_id = await t.create(cli);
    await expect(t.client.call("session.prompt", { session_id, text: "", cli, images: [PNG, PNG] })).resolves.toMatchObject({ ok: true, turn: 1 });
    expect(t.sent).toEqual([{ cli, text: "[Image #1] [Image #2]", images: [{ mediaType: "image/png", data: "QUJD" }, { mediaType: "image/png", data: "QUJD" }] }]);
    expect(await t.records(session_id)).toContainEqual(expect.objectContaining({ type: "user", turn: 1, text: "", images: 2 }));
  });

  it("neither text nor an image is refused, and the chat can go on", async () => {
    const t = setup();
    const session_id = await t.create("claude");
    for (const p of [{ text: "" }, { text: " \n", images: [] }, { text: "", images: "x" }]) {
      await expect(t.client.call("session.prompt", { session_id, ...p })).rejects.toThrow(/text is required/);
    }
    await expect(t.client.call("session.prompt", { session_id, text: "", images: ["not an image"] })).rejects.toThrow(/base64 data URLs/);
    expect(t.sent).toEqual([]);
    await expect(t.client.call("session.prompt", { session_id, text: "hi" })).resolves.toMatchObject({ turn: 1 });
  });

  it("the next AI is told the turn had an image; its own text stays as typed", async () => {
    const t = setup();
    const session_id = await t.create("claude");
    await t.client.call("session.prompt", { session_id, text: "", cli: "claude", images: [PNG] });
    await t.end("claude");
    await t.client.call("session.prompt", { session_id, text: "go on", cli: "codex" });
    expect(t.sent[1]!.text).toMatch(/\[turn 1 · user\].*with 1 image \[Image #1\] that you were not sent[\s\S]*go on$/);
  });
});

describe("a message without text, later", () => {
  const rec = (b: Record<string, unknown>, seq: number) => ({ v: 1, seq, ts: "t", ...b }) as unknown as ChatRecord;
  const RECORDS = [
    { type: "chat.start", cwd: "/w", backend: "claude", mode: "agent" },
    { type: "user", turn: 1, text: "", images: 1 },
    { type: "assistant", turn: 1, cli: "claude", text: "a cat", ref: "m1" },
    { type: "turn_end", turn: 1, stop: "end_turn" },
    { type: "user", turn: 2, text: "", images: 1 },
  ].map(rec);

  it("rewind: counted as a prompt of the user, so the cut falls before it and not a message later", () => {
    const user = (uuid: string, text: string) => ({ type: "user", uuid, message: { content: [{ type: "image" }, { type: "text", text }] } });
    const transcript = [user("u1", promptText("", 1)), { type: "assistant", uuid: "a1", message: {} }, user("u2", promptText("", 1)), user("u3", "three")];
    expect(transcript.map(typedPrompt)).toEqual(["[Image #1]", null, "[Image #1]", "three"]);
    expect(cutPoint(transcript, 1, "")).toEqual({ userUuid: "u2", beforeUuid: "a1" });
    expect(cutPoint(transcript, 2, "three")).toMatchObject({ userUuid: "u3" });
  });

  it("a turn cut off before its first answer is found in the CLI's history", () => {
    const history = [
      { kind: "user" as const, text: "[Image #1]" },
      { kind: "assistant" as const, ref: "m1", text: "a cat", stop: "end_turn" },
      { kind: "user" as const, text: "[Image #1]" },
      { kind: "assistant" as const, ref: "m2", text: "a dog", stop: "end_turn" },
    ];
    expect(planBackfill(RECORDS, history, "claude")).toMatchObject({ turn: 2, stop: "end_turn", records: [{ type: "assistant", turn: 2, text: "a dog" }] });
  });

  it("cut off before the CLI wrote it down: the answer to the same image earlier is not taken for its own", () => {
    const history = [{ kind: "user" as const, text: "[Image #1]" }, { kind: "assistant" as const, ref: "m1", text: "a cat", stop: "end_turn" }];
    expect(planBackfill(RECORDS, history, "claude")).toEqual({ turn: 2, records: [], stop: "lost", edited: [] });
    // agy numbers the messages of every session anew: the same id with another text is this turn's answer.
    expect(planBackfill(RECORDS, [history[0]!, { ...history[1]!, text: "a dog" } as (typeof history)[1]], "claude")).toMatchObject({ records: [{ type: "assistant", turn: 2, text: "a dog" }] });
  });

  it("search counts it, so a hit in a later turn opens the right one", () => {
    expect(messagesOf([...RECORDS, rec({ type: "assistant", turn: 2, cli: "claude", text: "a dog", ref: "m2" }, 9)])).toMatchObject([{ msg: 0, text: "a cat" }, { msg: 1, text: "a dog" }]);
    expect(buildDelta(RECORDS, "codex", "f")).toContain("a cat");
  });
});
