// Reopening a chat after the app restarted (T-032.2): the core starts again on the same data folder,
// the renderer still holds the chat's old id, and Claude must continue the same conversation.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, HistoryItem, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { ChatLog } from "../store/chatLog.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function repo(): string {
  const root = path.join(tmp("reopen-parent-"), "shop");
  mkdirSync(root);
  sh(root, "init", "-q", "-b", "main");
  sh(root, "config", "user.name", "t");
  sh(root, "config", "user.email", "t@t");
  sh(root, "config", "core.autocrlf", "false");
  sh(root, "commit", "-q", "--allow-empty", "-m", "init");
  return root;
}

type Created = { session_id: string; worktree: { path: string; branch?: string; base?: string; reason?: string } | null; reopened?: boolean; shared_with_running?: boolean };

/** One run of the core on `dataDir` (a new run = the app restarted). Fake backend: Claude id `b-<n>`. */
function run(dataDir: string, prefix: string, renamed: Array<[string, string, string | undefined]> = [], history?: (sid: string) => Promise<HistoryItem[]>, wtBase = tmp("reopen-wt-")) {
  const started: StartOptions[] = [];
  /** Turn numbers the core took a git snapshot for. */
  const snaps: number[] = [];
  const hooks: BackendHooks[] = [];
  const sent: string[] = [];
  const fake: Backend = {
    info: fakeInfo("claude"),
    start: async (o, h) => {
      started.push(o);
      hooks.push(h);
      return { send: async (m) => void sent.push(m.text), interrupt: async () => {}, close: async () => {} };
    },
    ...(history ? { history } : {}),
  };
  let n = 0;
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home: tmp("reopen-home-"),
    sessions: {
      backends: { claude: fake },
      listExternal: async () => [],
      renameBackend: async (id, title, dir) => void renamed.push([id, title, dir]),
      snapshot: async (_root, _id, turn) => {
        if (typeof turn === "number") snaps.push(turn);
        return null;
      },
      worktreeBase: wtBase,
      newId: () => `${prefix}-${++n}`,
    },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  /** Claude reports its session id, as the SDK does at the start of the first turn. */
  const ready = async (i: number, backendSessionId: string) => {
    hooks[i]!.emit({ type: "ready", backendSessionId, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
    await new Promise((r) => setTimeout(r, 20));
  };
  /** The backend of session `i` ends its turn. */
  const end = async (i: number) => {
    hooks[i]!.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await new Promise((r) => setTimeout(r, 20));
  };
  return { client, started, sent, ready, renamed, snaps, end, core, hooks };
}

describe("the folder a chat works in (T-082)", () => {
  type WithFolder = Created & { folder?: string };
  const folderOf = (r: { client: RpcClient }, id: string) => r.client.call<{ folder: string | null }>("session.folder", { session_id: id }).then((x) => x.folder);

  it("is the worktree's matching subfolder, live and after a restart, and null once the worktree is gone", async () => {
    const root = repo();
    mkdirSync(path.join(root, "pkg"));
    writeFileSync(path.join(root, "pkg", "a.txt"), "a\n");
    sh(root, "add", "-A");
    sh(root, "commit", "-q", "-m", "pkg");
    const dataDir = tmp("folder-data-");
    const wtBase = tmp("folder-wt-");
    const first = run(dataDir, "a", [], undefined, wtBase);
    const made = await first.client.call<WithFolder>("session.create", { workspace: path.join(root, "pkg"), worktree: "on" });
    const folder = path.join(made.worktree!.path, "pkg");
    expect(made.folder).toBe(folder);
    expect(await folderOf(first, made.session_id)).toBe(folder);
    await first.ready(0, "claude-1");

    const second = run(dataDir, "b", [], undefined, wtBase);
    expect(await folderOf(second, made.session_id)).toBe(folder);
    const fork = await second.client.call<WithFolder>("session.create", { workspace: path.join(root, "pkg"), reopen_session_id: made.session_id }).then(() =>
      second.client.call<{ session_id: string }>("session.fork", { session_id: made.session_id }),
    );
    expect(await folderOf(second, fork.session_id)).toBe(folder);
    // Discard is refused while the fork shares the worktree (T-196), so the fork goes first.
    await second.client.call("session.delete", { session_ids: [fork.session_id] });
    // Watched while it is discarded, as the Explorer does: the worktree must still go away.
    await second.client.call("fs.watch", { workspace: folder });
    await second.client.call("worktree.discard", { session_id: made.session_id });
    expect(existsSync(made.worktree!.path)).toBe(false);
    expect(await folderOf(second, made.session_id)).toBeNull();
    await second.client.call("fs.unwatch", { workspace: folder });
  }, 120_000);

  // Git spells the repo root its own way (no junction, no 8.3 short name): the split chat's folder
  // must still be the matching one inside its worktree, not a path built from the two spellings.
  it("stays inside the worktree when the opened folder is reached through a junction", async () => {
    const root = repo();
    mkdirSync(path.join(root, "pkg"));
    writeFileSync(path.join(root, "pkg", "a.txt"), "a\n");
    sh(root, "add", "-A");
    sh(root, "commit", "-q", "-m", "pkg");
    const link = path.join(tmp("folder-link-"), "shop");
    symlinkSync(root, link, "junction");
    const r = run(tmp("folder-data-"), "a");
    const made = await r.client.call<WithFolder>("session.create", { workspace: path.join(link, "pkg"), worktree: "on" });
    const folder = path.join(made.worktree!.path, "pkg");
    expect(made.folder).toBe(folder);
    expect(r.started[0]!.cwd).toBe(folder);
    expect(existsSync(path.join(folder, "a.txt"))).toBe(true);
  }, 60_000);

  it("is the opened folder for a plain chat, null for a chat the core does not know", async () => {
    const ws = tmp("folder-ws-");
    const r = run(tmp("folder-data-"), "a");
    const made = await r.client.call<WithFolder>("session.create", { workspace: ws });
    expect(made.folder).toBe(path.resolve(ws));
    expect(await folderOf(r, made.session_id)).toBe(path.resolve(ws));
    expect(await folderOf(r, "engine-42")).toBeNull();
    expect(await folderOf(r, "../x")).toBeNull();
  });
});

describe("reopen a chat after a restart", () => {
  it("keeps the id, resumes the same Claude session in the old folder, one chat in the list", async () => {
    const ws = tmp("reopen-ws-");
    const dataDir = tmp("reopen-data-");
    const first = run(dataDir, "a");
    const { session_id: old } = await first.client.call<Created>("session.create", { workspace: ws });
    await first.ready(0, "claude-1");

    const second = run(dataDir, "b");
    const r = await second.client.call<Created>("session.create", { workspace: ws, reopen_session_id: old });
    expect(r).toMatchObject({ session_id: old, reopened: true });
    expect(second.started[0]).toMatchObject({ cwd: path.resolve(ws), resume: { backendSessionId: "claude-1", fork: false } });
    const list = await second.client.call<{ sessions: Array<{ session_id: string }> }>("session.list", { external: false });
    expect(list.sessions.map((s) => s.session_id)).toEqual([old]);
    // The reopened chat is live again: a turn can be sent with the old id.
    await expect(second.client.call("session.prompt", { session_id: old, text: "câu trước mình nói gì?" })).resolves.toMatchObject({ ok: true });
  });

  it("a chat that read outside content is still tainted after a restart; one that did not is not (T-162)", async () => {
    const ws = tmp("reopen-ws-");
    const dataDir = tmp("reopen-data-");
    const first = run(dataDir, "a");
    const { session_id: dirty } = await first.client.call<Created>("session.create", { workspace: ws });
    const { session_id: clean } = await first.client.call<Created>("session.create", { workspace: tmp("reopen-ws-") });
    await first.ready(0, "claude-1");
    await first.ready(1, "claude-2");
    await first.client.call("session.prompt", { session_id: dirty, text: "read the page" });
    first.hooks[0]!.emit({ type: "tool.start", callId: "w1", name: "web_fetch", args: { url: "https://example.com" } });
    first.hooks[0]!.emit({ type: "tool.end", callId: "w1", ok: true, output: "page", untrusted: true });
    await first.end(0);
    await first.client.call("session.prompt", { session_id: clean, text: "hi" });
    await first.end(1);
    await first.core.sessions.settle();

    const second = run(dataDir, "b");
    await second.client.call<Created>("session.create", { workspace: ws, reopen_session_id: dirty });
    await second.client.call<Created>("session.create", { workspace: ws, reopen_session_id: clean });
    const peek = (id: string) => (second.core.sessions as unknown as { sessions: Map<string, { tainted: boolean }> }).sessions.get(id)!.tainted;
    expect(peek(dirty)).toBe(true);
    expect(peek(clean)).toBe(false);
  });

  it("asking twice in the same run returns the live chat, not a second one", async () => {
    const ws = tmp("reopen-ws-");
    const dataDir = tmp("reopen-data-");
    const first = run(dataDir, "a");
    const { session_id: old } = await first.client.call<Created>("session.create", { workspace: ws });
    const again = await first.client.call<Created>("session.create", { workspace: ws, reopen_session_id: old });
    expect(again).toMatchObject({ session_id: old, reopened: true });
    expect(first.started).toHaveLength(1);
  });

  it("a chat that never sent a turn reopens without resume", async () => {
    const ws = tmp("reopen-ws-");
    const dataDir = tmp("reopen-data-");
    const { session_id: old } = await run(dataDir, "a").client.call<Created>("session.create", { workspace: ws });
    const second = run(dataDir, "b");
    expect(await second.client.call<Created>("session.create", { workspace: ws, reopen_session_id: old })).toMatchObject({ session_id: old, reopened: true });
    expect(second.started[0]!.resume).toBeUndefined();
  });

  it("an unknown id (an Engine chat) or a folder that is gone starts a new chat, reopened false", async () => {
    const ws = tmp("reopen-ws-");
    const dataDir = tmp("reopen-data-");
    const first = run(dataDir, "a");
    const gone = tmp("reopen-gone-");
    const { session_id: old } = await first.client.call<Created>("session.create", { workspace: gone });
    await first.ready(0, "claude-1");
    rmSync(gone, { recursive: true, force: true });

    const second = run(dataDir, "b");
    const lost = await second.client.call<Created>("session.create", { workspace: ws, reopen_session_id: old });
    expect(lost).toMatchObject({ session_id: "b-1", reopened: false });
    expect(second.started[0]).toMatchObject({ cwd: path.resolve(ws) });
    expect(second.started[0]!.resume).toBeUndefined();
    const engine = await second.client.call<Created>("session.create", { workspace: ws, reopen_session_id: "engine-42" });
    expect(engine).toMatchObject({ session_id: "b-2", reopened: false });
  });

  it("only_reopen (a fork, T-383): refused when the chat or its folder is gone, and no chat is made; else as usual", async () => {
    const ws = tmp("reopen-ws-");
    const gone = tmp("reopen-gone-");
    const dataDir = tmp("reopen-data-");
    const first = run(dataDir, "a");
    const { session_id: old } = await first.client.call<Created>("session.create", { workspace: ws });
    const { session_id: lost } = await first.client.call<Created>("session.create", { workspace: gone });
    rmSync(gone, { recursive: true, force: true });

    const second = run(dataDir, "b");
    for (const id of [lost, "engine-42"]) {
      await expect(second.client.call("session.create", { workspace: ws, reopen_session_id: id, only_reopen: true })).rejects.toThrow(/not there any more/);
    }
    expect(second.started).toHaveLength(0);
    expect(await second.client.call<Created>("session.create", { workspace: ws, reopen_session_id: old, only_reopen: true })).toMatchObject({ session_id: old, reopened: true });
  });

  it("another chat running in the same checkout: reopens there anyway (no worktree), says so", async () => {
    const root = repo();
    const dataDir = tmp("reopen-data-");
    const first = run(dataDir, "a");
    const { session_id: old } = await first.client.call<Created>("session.create", { workspace: root });
    await first.ready(0, "claude-1");

    const second = run(dataDir, "b");
    const other = await second.client.call<Created>("session.create", { workspace: root });
    await second.client.call("session.prompt", { session_id: other.session_id, text: "chạy đi" });
    const r = await second.client.call<Created>("session.create", { workspace: root, reopen_session_id: old });
    expect(r).toMatchObject({ session_id: old, reopened: true, shared_with_running: true, worktree: null });
    expect(second.started[1]).toMatchObject({ cwd: path.resolve(root), resume: { backendSessionId: "claude-1" } });
  });

  it("a chat split into a worktree gets its worktree and merge card back when reopened (T-166)", async () => {
    const root = repo();
    const dataDir = tmp("reopen-data-");
    const wtBase = tmp("reopen-wt-");
    const first = run(dataDir, "a", [], undefined, wtBase);
    const made = await first.client.call<Created>("session.create", { workspace: root, worktree: "on" });
    expect(made.worktree).toMatchObject({ base: "main", reason: "forced" });
    await first.ready(0, "claude-1");
    writeFileSync(path.join(made.worktree!.path, "new.txt"), "from chat\n");

    const second = run(dataDir, "b", [], undefined, wtBase);
    // Before it is opened again: Studio shows the worktree, and a conflict left in it, as soon as the chat is on screen (T-372.6).
    expect(await second.client.call("worktree.status", { session_id: made.session_id })).toMatchObject({ worktree: { path: made.worktree!.path, base: "main" }, files: [{ path: "new.txt" }], unmerged: [] });
    const r = await second.client.call<Created>("session.create", { workspace: root, reopen_session_id: made.session_id });
    expect(r).toMatchObject({ session_id: made.session_id, reopened: true, worktree: { path: made.worktree!.path, branch: made.worktree!.branch, base: "main", reason: "forced" } });
    const st = await second.client.call<{ files: Array<{ path: string }> }>("worktree.status", { session_id: made.session_id });
    expect(st.files.map((f) => f.path)).toEqual(["new.txt"]);
    await expect(second.client.call("worktree.merge", { session_id: made.session_id, title: "t" })).resolves.toMatchObject({ ok: true });
    expect(readFileSync(path.join(root, "new.txt"), "utf8")).toBe("from chat\n");

    // Reopened again after that merge: the card counts only what came after it.
    const third = run(dataDir, "c", [], undefined, wtBase);
    await third.client.call<Created>("session.create", { workspace: root, reopen_session_id: made.session_id });
    expect(await third.client.call("worktree.status", { session_id: made.session_id })).toMatchObject({ files: [], commits: 0 });
  }, 120_000);

  it("turn numbers go on after a restart, from chat.jsonl or, for an older chat, its git snapshots (T-098)", async () => {
    const ws = tmp("reopen-ws-");
    const dataDir = tmp("reopen-data-");
    const first = run(dataDir, "a");
    const { session_id: old } = await first.client.call<Created>("session.create", { workspace: ws });
    for (const i of [1, 2]) {
      expect(await first.client.call("session.prompt", { session_id: old, text: `turn ${i}` })).toMatchObject({ turn: i });
      await first.end(0);
    }
    const second = run(dataDir, "b");
    await second.client.call<Created>("session.create", { workspace: ws, reopen_session_id: old });
    expect(await second.client.call("session.prompt", { session_id: old, text: "turn 3" })).toMatchObject({ turn: 3 });
    expect([...first.snaps, ...second.snaps]).toEqual([1, 2, 3]);

    // A chat from before chat.jsonl: its snapshot refs say how far it got.
    const root = repo();
    const third = run(dataDir, "c");
    const { session_id: legacy } = await third.client.call<Created>("session.create", { workspace: root });
    rmSync(path.join(dataDir, "chats", legacy), { recursive: true, force: true });
    for (const n of [1, 2, 3, 4]) sh(root, "update-ref", `refs/silence/snap/${legacy}/${n}`, "HEAD");
    const fourth = run(dataDir, "d");
    await fourth.client.call<Created>("session.create", { workspace: root, reopen_session_id: legacy });
    expect(await fourth.client.call("session.prompt", { session_id: legacy, text: "next" })).toMatchObject({ turn: 5 });
    expect(fourth.snaps).toEqual([5]);
    // Reopening imported its start before the new turn (T-103.10).
    await fourth.core.sessions.settle(); // the prompt returns before its record is on disk (T-125)
    const types = (await new ChatLog(dataDir).read(legacy)).map((r) => r.type);
    expect(types.slice(0, 2)).toEqual(["chat.start", "imported"]);
    expect(types.indexOf("user")).toBeGreaterThan(1);
  });

  it("a turn cut off by the restart is filled in from Claude's history and closed, once (T-103.12)", async () => {
    const ws = tmp("reopen-ws-");
    const dataDir = tmp("reopen-data-");
    const first = run(dataDir, "a");
    const { session_id: old } = await first.client.call<Created>("session.create", { workspace: ws });
    await first.ready(0, "claude-1");
    await first.client.call("session.prompt", { session_id: old, text: "go" });
    // The core dies before the turn ends; Claude wrote its answer to its own history.
    const asked: string[] = [];
    const hist = async (sid: string) => (asked.push(sid), [{ kind: "user", text: "go" }, { kind: "assistant", text: "done", ref: "m1", stop: "end_turn" }] as HistoryItem[]);
    const second = run(dataDir, "b", [], hist);
    await second.client.call<Created>("session.create", { workspace: ws, reopen_session_id: old });
    expect(asked).toEqual(["claude-1"]);
    const recs = await new ChatLog(dataDir).read(old);
    expect(recs.slice(-2).map(({ v: _v, seq: _s, ts: _t, ...b }) => b)).toEqual([
      { type: "assistant", turn: 1, cli: "claude", text: "done", ref: "m1", backfilled: true },
      { type: "turn_end", turn: 1, stop: "end_turn", backfilled: true },
    ]);
    expect(await second.client.call("session.prompt", { session_id: old, text: "next" })).toMatchObject({ turn: 2 });

    // A history that cannot be read does not stop the chat from opening.
    const data2 = tmp("reopen-data-");
    const cut = run(data2, "c");
    const { session_id: c } = await cut.client.call<Created>("session.create", { workspace: ws });
    await cut.ready(0, "claude-2");
    await cut.client.call("session.prompt", { session_id: c, text: "go" });
    const broken = run(data2, "d", [], async () => {
      throw new Error("transcript unreadable");
    });
    await expect(broken.client.call<Created>("session.create", { workspace: ws, reopen_session_id: c })).resolves.toMatchObject({ session_id: c, reopened: true });
    expect(await broken.client.call("session.prompt", { session_id: c, text: "next" })).toMatchObject({ turn: 2 });
  });

  it("a chat cut off by the restart is told of until the next message, which tells the AI, once (T-359)", async () => {
    const ws = tmp("reopen-ws-");
    const dataDir = tmp("reopen-data-");
    const first = run(dataDir, "a");
    const { session_id: id } = await first.client.call<Created>("session.create", { workspace: ws });
    await first.ready(0, "claude-1");
    await first.client.call("session.prompt", { session_id: id, text: "push it" });
    await first.core.sessions.settle();
    expect(await first.client.call("session.cut_off"), "it runs").toEqual({ chats: [] });

    const second = run(dataDir, "b", [], async () => [{ kind: "user", text: "push it" }, { kind: "assistant", text: "Pushing.", ref: "m1" }]);
    const cut = [{ session_id: id, at: expect.any(String) as string, cli: "claude", text: "push it", answers: ["Pushing."] }];
    expect(await second.client.call("session.cut_off")).toEqual({ chats: cut });
    await second.client.call<Created>("session.create", { workspace: ws, reopen_session_id: id });
    expect(await second.client.call("session.cut_off"), "opened, nothing said").toEqual({ chats: cut });
    expect(await second.client.call("session.history", { session_id: id })).toMatchObject({ cut: true });
    await second.client.call("session.prompt", { session_id: id, text: "go on" });
    expect(second.sent.at(-1)).toMatch(/^go on\n\n<silence-cut-off>/);
    expect(await second.client.call("session.cut_off")).toEqual({ chats: [] });
    await second.end(0);
    await second.core.sessions.settle();
    expect(await second.client.call("session.history", { session_id: id })).not.toHaveProperty("cut");
    await second.client.call("session.prompt", { session_id: id, text: "and now?" });
    expect(second.sent.at(-1)).toBe("and now?");
  });

  it("renaming an id the core never saw reports not synced instead of failing", async () => {
    const t = run(tmp("reopen-data-"), "a");
    expect(await t.client.call("session.rename", { session_id: "engine-42", title: "Tên" })).toEqual({ ok: true, synced: false });
    expect(t.renamed).toEqual([]);
  });
});
