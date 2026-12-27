// Chats cut off when 5ilence went away (T-359): which ones, asked of the CLI's own history, and nothing written.
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AiList } from "../ais/list.js";
import type { Backend, HistoryItem } from "../backends/types.js";
import { ChatLog } from "../store/chatLog.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import { CutOffs } from "./cutOff.js";

const HALF: HistoryItem[] = [{ kind: "user", text: "go" }, { kind: "assistant", text: "Looking.", ref: "m1" }, { kind: "tool", name: "shell", args: { command: "npm test" }, ok: true, ref: "m1" }, { kind: "assistant", text: "Now the fix.", ref: "m2" }];
const WHOLE: HistoryItem[] = [...HALF, { kind: "assistant", text: "Done.", ref: "m3", stop: "end_turn" }];

async function setup(cli: string, history?: () => Promise<HistoryItem[]>) {
  const chats = new ChatLog(mkdtempSync(path.join(os.tmpdir(), "cut-")));
  await chats.append("c", { type: "chat.start", cwd: "D:/x", backend: cli, mode: "agent" });
  await chats.append("c", { type: "link", cli, session: "s1" });
  await chats.append("c", { type: "user", turn: 1, text: "go" });
  await chats.append("c", { type: "assistant", turn: 1, cli, text: "Looking.", ref: "m1" });
  const read = vi.fn(history ?? (async () => HALF));
  const cuts = new CutOffs({ chats, ais: new AiList({ [cli]: { info: fakeInfo(cli), history: read } as unknown as Backend }), list: async () => [{ id: "c", cwd: "D:/x" }] });
  const file = () => readFileSync(chats.file("c"), "utf8");
  const ended = async () => cuts.ended("c", await chats.state("c"));
  return { chats, cuts, read, file, ended, list: () => cuts.list(() => false) };
}

describe("chats cut off (T-359)", () => {
  it("one in the middle of a turn, with what only the CLI's history has of it; the chat's file stays as it is", async () => {
    const t = await setup("claude");
    const before = t.file();
    expect(await t.list()).toEqual([{ session_id: "c", at: expect.any(String) as string, cli: "claude", text: "go", answers: ["Looking.", "Now the fix."], turn: 1 }]);
    expect(await t.ended()).toMatchObject({ outcome: "stopped", cut: true });
    expect(t.file()).toBe(before);
    await t.list();
    expect(t.read).toHaveBeenCalledTimes(1);
  });

  it.each(["claude", "codex"])("not one whose turn was over in the history of %s, only its last record is missing", async (cli) => {
    const t = await setup(cli, async () => WHOLE);
    expect(await t.list()).toEqual([]);
    expect(await t.ended()).toEqual({ at: expect.any(String) as string, outcome: "done" });
  });

  it("says nothing about a chat while its history is being read", async () => {
    let go = (_: HistoryItem[]) => {};
    const t = await setup("claude", () => new Promise((r) => (go = r)));
    const done = t.cuts.check();
    await vi.waitFor(() => expect(t.read).toHaveBeenCalled());
    expect(await t.ended()).toBeUndefined();
    go(HALF);
    await done;
    expect(await t.ended()).toMatchObject({ cut: true });
  });

  it("a history that cannot be read: cut off; agy is never started for it", async () => {
    const broken = await setup("claude", async () => {
      throw new Error("gone");
    });
    expect((await broken.list()).map((c) => c.answers)).toEqual([["Looking."]]);
    const agy = await setup("agy");
    expect(await agy.list()).toHaveLength(1);
    expect(agy.read).not.toHaveBeenCalled();
  });

  it("not one the user stopped, put away, wrote in since, or that runs again", async () => {
    const stopped = await setup("claude");
    await stopped.chats.append("c", { type: "turn_end", turn: 1, stop: "interrupted" });
    expect(await stopped.list()).toEqual([]);
    const t = await setup("claude");
    expect(await t.cuts.list(() => true)).toEqual([]);
    expect(await t.list()).toHaveLength(1);
    await t.chats.append("c", { type: "turn_end", turn: 1, stop: "lost", backfilled: true }); // opened again, nothing said yet
    expect(await t.list()).toHaveLength(1);
    await t.chats.append("c", { type: "archived", value: true });
    expect(await t.list()).toEqual([]);
    await t.chats.append("c", { type: "archived", value: false });
    await t.chats.append("c", { type: "user", turn: 2, text: "go on" });
    expect(await t.list()).toEqual([]);
  });

  it("not one whose end is known, though 5ilence quit before its files were worked out; asked of no CLI", async () => {
    for (const [stop, outcome] of [["interrupted", "stopped"], ["quota", "failed"], ["completed", "done"]]) {
      const t = await setup("agy");
      await t.chats.append("c", { type: "turn_stop", turn: 1, stop: stop! });
      expect(await t.list()).toEqual([]);
      expect(await t.ended()).toEqual({ at: expect.any(String) as string, outcome });
    }
  });

  it("opening the chat again does not make it newer", async () => {
    const t = await setup("claude");
    const at = (await t.ended())!.at;
    await new Promise((r) => setTimeout(r, 5));
    await t.chats.append("c", { type: "assistant", turn: 1, cli: "claude", text: "Now the fix.", backfilled: true });
    await t.chats.append("c", { type: "turn_end", turn: 1, stop: "lost", backfilled: true });
    expect(await t.ended()).toEqual({ at, outcome: "stopped", cut: true });
  });

  it("the phone is told of each once, also by the next core", async () => {
    const t = await setup("claude");
    expect(await t.cuts.news(await t.list())).not.toBeNull();
    const told = await t.cuts.news(await t.list()); // not sent yet: still news
    await told!();
    expect(await t.cuts.news(await t.list())).toBeNull();
    const next = new CutOffs({ chats: t.chats, ais: new AiList({}), list: async () => [{ id: "c", cwd: "D:/x" }] });
    expect(await next.news(await next.list(() => false))).toBeNull();
    expect(await next.news([{ session_id: "c", turn: 2 }])).not.toBeNull();
    expect(await next.news([])).toBeNull();
    // One told of and then put away for a while is not news again after another one was.
    await (await next.news([{ session_id: "d", turn: 1 }]))!();
    expect(await next.news([{ session_id: "c", turn: 1 }])).toBeNull();
  });
});
