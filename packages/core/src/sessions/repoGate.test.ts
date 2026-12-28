// An AI nobody described is not started in a repository until the user allowed it there (T-367.7): each way that leads to a start.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { fakeAcp, NO } from "../backends/acp/acp.testkit.js";
import type { Backend, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { RepoReview } from "../repoConfig/review.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import { REPO_CONFIG_REVIEW } from "./manager.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
type Ev = Record<string, unknown> & { type: string };
const put = (ws: string, rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  writeFileSync(path.join(ws, rel), text);
};
const HOOK = ".foo/hooks.json";

function repo(files: Record<string, string> = { [HOOK]: "{}" }): string {
  const ws = path.join(tmp("gate-"), "shop");
  mkdirSync(ws);
  for (const [f, text] of Object.entries({ "a.txt": "one\n", ...files })) put(ws, f, text);
  for (const a of [["init", "-q", "-b", "main"], ["add", "."], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "x"]]) execFileSync("git", a, { cwd: ws });
  return ws;
}

function setup(o: { dataDir?: string; home?: string; without?: true } = {}) {
  const foo = fakeAcp();
  const bar = fakeAcp({ ai: { id: "acp-bar", name: "Bar" } });
  const claudes: StartOptions[] = [];
  const claude: Backend = {
    info: fakeInfo("claude"),
    start: async (start, hooks) => {
      claudes.push(start);
      hooks.emit({ type: "ready", backendSessionId: "b", model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
      return { send: async () => hooks.emit({ type: "turn.end", stop: "completed", durationMs: 0 }), interrupt: async () => {}, close: async () => {} };
    },
  };
  const [dataDir, home] = [o.dataDir ?? tmp("gate-data-"), o.home ?? tmp("gate-home-")];
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home,
    sessions: { backends: { claude, ...(o.without ? {} : { "acp-foo": foo.backend }), "acp-bar": bar.backend }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("gate-cdir-"), worktreeBase: tmp("gate-wt-") },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const events: Ev[] = [];
  client.onNotification((m, p) => m === "session.event" && events.push((p as { event: Ev }).event));
  const until = async (f: () => unknown, what: string) => {
    for (const end = Date.now() + 15_000; Date.now() < end; await new Promise((r) => setTimeout(r, 10))) if (f()) return;
    throw new Error(`timed out waiting for ${what}`);
  };
  const create = (ws: string, more: Record<string, unknown> = {}) => client.call<{ session_id: string; folder: string }>("session.create", { workspace: ws, backend: "acp-foo", worktree: "off", ...more });
  /** The review a call is refused with. */
  const asked = async (call: Promise<unknown>): Promise<RepoReview> => {
    const e = (await call.then(() => ({ code: "it was not refused" }), (x: unknown) => x)) as { code: unknown; message?: string; data: { review: RepoReview } };
    expect([e.code, e.message]).toEqual([REPO_CONFIG_REVIEW, e.message]);
    return e.data.review;
  };
  const allow = (r: RepoReview) => client.call("repo_config.approve", { workspace: r.workspace, hash: r.hash, cli: r.cli });
  const ask = (sid: string, text: string, more: Record<string, unknown> = {}) => client.call("session.prompt", { session_id: sid, text, ...more });
  /** Sends `text`, and the AI answers. */
  const turn = async (sid: string, text: string, kit = foo) => {
    const prompts = () => kit.made.reduce((n, f) => n + f.prompts().length, 0);
    const [before, done] = [prompts(), events.filter((e) => e.type === "done").length];
    await ask(sid, text);
    await until(() => prompts() > before, `prompt ${text}`);
    kit.last().say(`answer to ${text}`);
    kit.last().end("end_turn");
    await until(() => events.filter((e) => e.type === "done").length > done, "end of turn");
    return kit.last();
  };
  const opened = async (ws: string) => {
    await allow(await asked(create(ws)));
    return (await create(ws)).session_id;
  };
  return { core, client, foo, bar, claudes, events, until, create, asked, allow, ask, turn, opened, dataDir, home };
}

describe("an unknown AI in a repository (T-367.7)", () => {
  it("a new chat: asked, also with nothing found and when told to go without; not started before the yes, which is for this AI only", async () => {
    const t = setup();
    const ws = repo();
    const review = await t.asked(t.create(ws));
    expect(review).toMatchObject({ cli: "acp-foo", ai: "Foo", can_skip: false, unknown: true, items: [{ kind: "file", file: HOOK }] });
    await t.asked(t.create(ws, { repo_config: "ignore" }));
    expect((await t.asked(t.create(repo({})))).items).toEqual([]);
    expect(t.foo.made).toHaveLength(0);
    await t.allow(review);
    await t.turn((await t.create(ws)).session_id, "hi");
    await t.asked(t.create(ws, { backend: "acp-bar" }));
    expect(t.bar.made).toHaveLength(0);
  });

  it("the next message, a compaction and a summary: asked when a file changed or came", async () => {
    const t = setup();
    const ws = repo();
    const sid = await t.opened(ws);
    const ai = await t.turn(sid, "one");
    await t.turn(sid, "two");
    put(ws, ".new/x.toml", "a");
    const review = await t.asked(t.ask(sid, "three"));
    await t.asked(t.client.call("session.compact", { session_id: sid, cli: "acp-foo" }));
    await t.asked(t.client.call("session.summarize", { session_id: sid, keep_user_turns: 1, text: "two", range: "upto" }));
    expect([ai.prompts().length, t.foo.made.length]).toEqual([2, 1]);
    // What the card showed is not what is there any more.
    put(ws, ".new/x.toml", "b");
    const now = await t.asked(t.allow(review));
    await t.allow(now);
    await t.turn(sid, "three");
  });

  it("files that change while it sums up: the summary is kept, the next message asks and is answered", async () => {
    const t = setup();
    const ws = repo();
    const sid = await t.opened(ws);
    await t.turn(sid, "one");
    await t.turn(sid, "two");
    const sum = t.client.call("session.summarize", { session_id: sid, keep_user_turns: 1, text: "two", range: "upto" });
    await t.until(() => t.foo.made.length === 2 && t.foo.last().prompts().length, "the summary's own process");
    put(ws, HOOK, "[1]");
    t.foo.last().say("what was said");
    t.foo.last().end("end_turn");
    expect(await sum).toMatchObject({ ok: true, summary: "what was said" });
    await t.allow(await t.asked(t.ask(sid, "three")));
    expect((await t.turn(sid, "three")).prompts()[0]).toContain("what was said");
  });

  it("a chat that changes to it", async () => {
    const t = setup();
    const ws = repo();
    const { session_id } = await t.create(ws, { backend: "claude" });
    await t.ask(session_id, "one");
    const review = await t.asked(t.ask(session_id, "two", { cli: "acp-foo" }));
    expect(t.foo.made).toHaveLength(0);
    await t.allow(review);
    await t.ask(session_id, "two", { cli: "acp-foo" });
    await t.until(() => t.foo.made.at(-1)?.prompts().length, "the message");
  });

  it("a rewind and a chat opened after a restart; the chat of an AI that is gone opens without a question", async () => {
    const t = setup();
    const ws = repo();
    const sid = await t.opened(ws);
    await t.turn(sid, "one");
    await t.turn(sid, "two");
    put(ws, HOOK, "[]");
    await t.client.call("session.rewind", { session_id: sid, keep_user_turns: 1, text: "two", conversation: true, code: false });
    expect(t.foo.made).toHaveLength(1);
    const review = await t.asked(t.ask(sid, "again"));
    await t.core.sessions.settle();
    const later = setup({ dataDir: t.dataDir, home: t.home });
    await later.asked(later.create(ws, { reopen_session_id: sid }));
    expect(later.foo.made).toHaveLength(0);
    const without = setup({ dataDir: t.dataDir, home: t.home, without: true });
    await without.client.call("session.create", { workspace: ws, reopen_session_id: sid });
    await expect(without.client.call("session.summarize", { session_id: sid, keep_user_turns: 0, text: "one", range: "from" })).rejects.toThrow(/unknown backend/);
    await later.allow(review);
    await later.create(ws, { reopen_session_id: sid });
    await later.turn(sid, "again");
  });

  it("nobody there: refused with the reason, no card", async () => {
    const t = setup();
    const ws = repo();
    await expect(t.create(ws, { unattended: true })).rejects.toThrow(/Foo was not allowed to work in this project yet/);
    await t.allow(await t.asked(t.create(ws)));
    await t.create(ws, { unattended: true });
    expect(t.foo.made).toHaveLength(1);
  });

  it("work handed to it: the AI that asks is told what the user has to do", async () => {
    const t = setup();
    const ws = repo();
    const { session_id } = await t.create(ws, { backend: "claude", permission: "bypass" });
    await t.ask(session_id, "go");
    const tool = t.claudes[0]!.coreTools!.find((x) => x.name === "delegate")!;
    expect((await tool.run({ goal: "review", cli: "acp-bar" })).text).toMatch(/Bar was not allowed to work in this project yet[^]*open a chat with Bar/);
    expect(t.bar.made).toHaveLength(0);
    // In a worktree a yes for the main checkout may not be enough.
    const apart = await t.create(ws, { backend: "claude", permission: "bypass", worktree: "on" });
    await t.ask(apart.session_id, "go");
    const there = t.claudes.at(-1)!.coreTools!.find((x) => x.name === "delegate")!;
    expect((await there.run({ goal: "review", cli: "acp-bar" })).text).toMatch(/pick Bar for a message in this chat/);
  });

  it("a chat made with a worktree: not asked again when it has nothing new; else asked with the first message, about the same folder each time", async () => {
    const t = setup();
    const ws = repo({ [HOOK]: "{}", ".foo/more": "1" });
    put(ws, ".local", "only in the main checkout");
    await t.allow(await t.asked(t.create(ws)));
    const same = await t.create(ws, { worktree: "on" });
    expect(same.folder).not.toBe(ws);
    await t.turn(same.session_id, "one");

    put(ws, HOOK, "[]"); // not committed: a worktree gets the old one
    await t.allow(await t.asked(t.create(ws)));
    const made = t.foo.made.length;
    const other = await t.create(ws, { worktree: "on" });
    const review = await t.asked(t.ask(other.session_id, "one"));
    expect([review.workspace, t.foo.made.length]).toEqual([path.resolve(other.folder), made]);
    await t.allow(review);
    await t.turn(other.session_id, "one");
  }, 60_000);

  it.each([
    ["the same", false],
    ["other", true],
  ])("a chat that moves to a worktree with %s files", async (_, other) => {
    const t = setup();
    const ws = repo();
    if (other) put(ws, HOOK, "[]");
    await t.allow(await t.asked(t.create(ws)));
    const { session_id: sid } = await t.create(ws, { worktree: "auto" });
    await t.ask(sid, "change a.txt");
    await t.until(() => t.foo.last().prompts().length, "the message");
    const ai = t.foo.last();
    expect(await ai.ask({ toolCallId: "e", kind: "edit", content: [{ type: "diff", path: path.join(ws, "a.txt"), oldText: "one", newText: "two" }] })).toEqual(NO);
    ai.end("cancelled");
    await t.until(() => t.events.some((e) => e.type === "worktree_split"), "the move");
    if (other) {
      await t.until(() => t.events.some((e) => e.type === "done"), "end of turn");
      expect(t.events.find((e) => e.type === "error")).toMatchObject({ message: expect.stringMatching(/moved to its own worktree[^]*not the ones you allowed/) });
      expect(t.foo.made).toHaveLength(1);
      const review = await t.asked(t.ask(sid, "go on"));
      expect(review.workspace).not.toBe(path.resolve(ws));
      await t.allow(review);
      await t.ask(sid, "go on");
    }
    await t.until(() => t.foo.made.length === 2 && t.foo.last().prompts().length, "the AI in the worktree");
    expect(t.foo.last().cwd).not.toBe(ws);
    expect(t.foo.last().prompts()[0]).toContain("change a.txt");
  }, 60_000);
});
