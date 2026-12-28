// `session.changes` (T-372.4): the files a chat changed, over all its turns or the last one.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { KEEP_SNAPSHOTS, keptSnapshots, snapshotRef, takeSnapshot, type SnapshotName } from "../git/snapshot.js";
import { type ChatBody, ChatLog, type ChatRecord } from "../store/chatLog.js";
import { changedFileOf, changesOf, spanOf, touchesOf } from "./changes.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import { turnFiles } from "./turnFiles.js";

const tmp = (p: string) => realpathSync.native(mkdtempSync(path.join(os.tmpdir(), p)));
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] }).trim();
const put = (root: string, file: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

function chat() {
  const root = tmp("chg-");
  git(root, "init", "-q");
  git(root, "config", "core.autocrlf", "false");
  put(root, "a.txt", "one\ntwo\n");
  put(root, "user.txt", "u\n");
  git(root, "add", "-A");
  git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "init");
  const records: ChatRecord[] = [];
  const say = (body: ChatBody) => records.push({ v: 1, seq: records.length, ts: "t", ...body });
  return {
    root,
    records,
    say,
    /** One turn: `mine` are written by the AI's tools, `others` by something else; null deletes. */
    async turn(n: number, mine: Record<string, string | null>, others: Record<string, string | null> = {}) {
      say({ type: "user", turn: n, text: "go" });
      await takeSnapshot(root, "c", n);
      for (const [f, text] of Object.entries({ ...mine, ...others })) text === null ? rmSync(path.join(root, f)) : put(root, f, text);
      const got = await turnFiles(root, "c", n, Object.keys(mine).map((f) => path.join(root, f)));
      say({ type: "turn_files", turn: n, ...got! });
      say({ type: "turn_end", turn: n, stop: "completed" });
    },
    list: async (scope: "chat" | "turn" = "chat") => (await changesOf([root], "c", records, scope)).files,
    file: (p: string, scope: "chat" | "turn" = "chat") => changedFileOf([root], "c", records, scope, p),
  };
}

/**
 * Any run of turns, code rewinds, undos and cuts on one file: the turns the list counts must be those whose work is in it.
 * `text` is what is in the file (few different ones, so that one comes back as it was), `of` the turns it is from. The
 * rewinds do what `previewRewind` does: only a file changed since is put back, and one that is the same already is not written.
 */
const RUNS = Number(process.env.CHANGES_RUNS || 80);
it("what counts as changed is what is in the file, whatever was rewound in which order", async () => {
  let seed = Number(process.env.CHANGES_SEED || 7);
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  type State = { text: number; of: number[] };
  for (let run = 0; run < RUNS; run++) {
    const log = new ChatLog(tmp("chg-any-"));
    let now: State = { text: 0, of: [] };
    let turn = 0;
    let undo: { snap: string; was: State } | null = null;
    const start = new Map<number, State>();
    let wrote: number[] = [];
    const did: string[] = [];
    for (let step = 0; step < 14; step++) {
      const what = turn ? pick(5) : 0;
      if (what <= 1) {
        turn++;
        undo = null;
        start.set(turn, now);
        const text = pick(4);
        const writes = text !== now.text;
        if (writes) {
          now = { text, of: [...now.of, turn] };
          wrote.push(turn);
        }
        did.push(`turn ${turn}${writes ? ` writes ${text}` : ""}`);
        await log.append("c", { type: "user", turn, text: "go" });
        await log.append("c", { type: "turn_files", turn, files: writes ? [{ path: "f", change: "modified", by: "tool" }] : [] });
        await log.append("c", { type: "turn_end", turn, stop: "completed" });
      } else if (what === 4 && undo) {
        now = undo.was;
        did.push("undo");
        await log.append("c", { type: "rewind_undo", snap: undo.snap });
        undo = null;
      } else {
        const to = 1 + pick(turn);
        const cut = what !== 2;
        const code = !cut || pick(3) > 0;
        const back = start.get(to)!;
        const equal = back.text === now.text;
        const touched = wrote.some((t) => t >= to) && (code || equal);
        const writes = touched && !equal;
        const snap = `rewind-${step}`;
        const body: ChatBody = { type: "rewind", to_turn: to, code: writes, conversation: cut, ...(writes ? { snap, files: ["f"] } : touched ? { same: ["f"] } : {}) };
        did.push(`rewind to ${to}${code ? " code" : ""}${cut ? " cut" : ""}`);
        if (cut) await log.truncate("c", to, [body]);
        else await log.append("c", body);
        // The turns that are cut are in no list any more, whatever of them is still in the file.
        const left = (s: State): State => (cut ? { ...s, of: s.of.filter((t) => t < to) } : s);
        if (writes) undo = { snap, was: left(now) };
        now = left(touched ? back : now);
        if (cut) {
          if (!writes) undo = null; // its record went with the cut
          turn = to - 1;
          wrote = wrote.filter((t) => t < to);
          for (const t of [...start.keys()]) if (t > turn) start.delete(t);
        }
      }
      const counted = [...(touchesOf(await log.read("c"), "chat").get("f")?.keys() ?? [])].sort((a, b) => a - b);
      expect(counted, did.join(", ")).toEqual(now.of);
    }
  }
}, 600_000);

it("code put back to a later turn than the message named: what was gone when that one began stays gone", async () => {
  const at = { v: 1, seq: 1, ts: "t" };
  const f = { path: "b", change: "added" as const, by: "tool" as const };
  const recs: ChatRecord[] = [
    { ...at, type: "user", turn: 1, text: "" }, { ...at, type: "turn_files", turn: 1, files: [f] }, { ...at, type: "user", turn: 2, text: "", undelivered: true },
    { ...at, type: "rewind", to_turn: 1, code: true, conversation: false, snap: "rewind-1", files: ["b"] },
    { ...at, type: "user", turn: 3, text: "" }, { ...at, type: "turn_files", turn: 3, files: [f] },
    { ...at, type: "rewind", to_turn: 2, code_turn: 3, code: true, conversation: false, snap: "rewind-2", files: ["b"] },
  ];
  expect([...touchesOf(recs, "chat").keys()]).toEqual([]);
});

it("the undo of a code rewind gives each turn its work back, also on a file that was the same already", () => {
  const at = { v: 1, seq: 1, ts: "t" };
  const f = (path: string) => ({ path, change: "added" as const, by: "tool" as const });
  const recs: ChatRecord[] = [
    { ...at, type: "user", turn: 1, text: "" }, { ...at, type: "turn_files", turn: 1, files: [f("b")] }, { ...at, type: "user", turn: 2, text: "" },
    { ...at, type: "rewind", to_turn: 1, code: true, conversation: false, snap: "rewind-1", files: ["b"] },
    { ...at, type: "user", turn: 3, text: "" }, { ...at, type: "turn_files", turn: 3, files: [f("a"), f("b")] }, { ...at, type: "turn_end", turn: 3, stop: "completed" },
  ];
  const before = touchesOf(recs, "turn");
  recs.push({ ...at, type: "rewind", to_turn: 2, code: true, conversation: false, snap: "rewind-2", files: ["a"], same: ["b"] });
  expect([...touchesOf(recs, "chat")].map(([p, turns]) => [p, ...turns.keys()])).toEqual([["b", 1]]);
  recs.push({ ...at, type: "rewind_undo", snap: "rewind-2" });
  expect(touchesOf(recs, "turn")).toEqual(before);
  expect([...before.keys()]).toEqual(["a", "b"]);
});

it("a mark from a later cut is not taken for one of an older cut that is still in the log", async () => {
  const log = new ChatLog(tmp("chg-cuts-"));
  const turn = async (n: number, wrote: boolean) => {
    await log.append("c", { type: "user", turn: n, text: "go" });
    await log.append("c", { type: "turn_files", turn: n, files: wrote ? [{ path: "b", change: "modified", by: "tool" }] : [] });
    await log.append("c", { type: "turn_end", turn: n, stop: "completed" });
  };
  const back = (to_turn: number, conversation: boolean, code: boolean, snap: string): ChatBody => ({ type: "rewind", to_turn, conversation, code, ...(code ? { snap, files: ["b"] } : {}) });
  await turn(1, true);
  await turn(2, false);
  await log.truncate("c", 2, [back(2, true, false, "")]);
  await turn(2, true);
  await turn(3, false);
  await log.append("c", back(1, false, true, "rewind-1"));
  await log.truncate("c", 3, [back(3, true, false, "")]);
  await turn(3, true);
  await log.truncate("c", 2, [back(2, true, true, "rewind-2")]);
  expect([...(touchesOf(await log.read("c"), "chat").get("b")?.keys() ?? [])]).toEqual([1]);
});

describe("changesOf", { timeout: 120_000 }, () => {
  it("one line per file over all turns; hand edits between them, and files back as they were, are not there", async () => {
    const c = chat();
    await c.turn(1, { "a.txt": "one\n2\n", "tmp.txt": "x\n", "deep/new.ts": "1\n" });
    put(c.root, "user.txt", "by hand\n");
    await c.turn(2, { "a.txt": "one\n2\n3\n", "tmp.txt": null }, { "made.log": "l\n" });
    expect(await c.list()).toEqual([
      { path: "a.txt", change: "modified", by: "tool", added: 2, removed: 1 },
      { path: "deep/new.ts", change: "added", by: "tool", added: 1, removed: 0 },
      { path: "made.log", change: "added", by: "other", added: 1, removed: 0 },
    ]);
    expect((await c.list("turn")).map((f) => [f.path, f.change, f.added, f.removed])).toEqual([["a.txt", "modified", 1, 0], ["tmp.txt", "deleted", 0, 1], ["made.log", "added", 1, 0]]);
    expect(await c.file("a.txt")).toEqual({ before: "one\ntwo\n", after: "one\n2\n3\n" });
    expect(await c.file("a.txt", "turn")).toEqual({ before: "one\n2\n", after: "one\n2\n3\n" });
    // Only what the chat changed is read.
    expect(await c.file("user.txt")).toEqual({ gone: true });
    // A turn that runs, and one that changed nothing.
    c.say({ type: "user", turn: 3, text: "go" });
    expect((await c.list("turn")).length).toBe(3);
    c.say({ type: "turn_end", turn: 3, stop: "completed" });
    expect(await c.list("turn")).toEqual([]);
  });

  it("says when a file was also edited between the turns that touched it", async () => {
    const c = chat();
    await c.turn(1, { "a.txt": "1\n", "b.txt": "1\n" });
    put(c.root, "a.txt", "by hand\n1\n");
    await c.turn(2, { "a.txt": "by hand\n2\n", "b.txt": "2\n" });
    expect((await c.list()).map((f) => [f.path, f.kept])).toEqual([["a.txt", "mixed"], ["b.txt", undefined]]);
    expect((await c.list("turn")).every((f) => !f.kept)).toBe(true);
  });

  it("neither a fork nor a chat cut after it counts what a code rewind took back", async () => {
    const log = new ChatLog(tmp("chg-log-"));
    const f = (path: string) => ({ path, change: "added" as const, by: "tool" as const });
    for (const b of [{ type: "user", turn: 1, text: "go" }, { type: "turn_files", turn: 1, files: [f("a"), f("b")] }, { type: "turn_end", turn: 1, stop: "completed" }, { type: "rewind", to_turn: 1, code: true, conversation: false, snap: "rewind-1", files: ["b"] }] as ChatBody[]) await log.append("one", b);
    await log.copyConversation("one", "two");
    expect([...touchesOf(await log.read("two"), "chat").keys()]).toEqual(["a"]);
    // A later turn is cut away, and the rewind record with it.
    for (const b of [{ type: "user", turn: 2, text: "go" }, { type: "turn_end", turn: 2, stop: "completed" }, { type: "rewind", to_turn: 1, code: true, conversation: false, snap: "rewind-2", files: ["a"] }] as ChatBody[]) await log.append("one", b);
    const kept = await log.truncate("one", 2, [{ type: "rewind", to_turn: 2, code: false, conversation: true }]);
    expect(kept.at(-1)).toMatchObject({ type: "rewind", undone: { after: [[1, "a"], [1, "b"]] } });
    expect(kept.find((r) => r.type === "turn_files")).toMatchObject({ files: [{ path: "a" }, { path: "b" }] });
    expect([...touchesOf(await log.read("one"), "chat").keys()]).toEqual([]);
  });

  it("a code rewind takes its files back out, its undo puts them back", async () => {
    const c = chat();
    await c.turn(1, { "a.txt": "1\n" });
    await c.turn(2, { "a.txt": "2\n", "b.txt": "b\n" });
    c.say({ type: "rewind", to_turn: 2, code: true, conversation: false, snap: "rewind-1", files: ["a.txt", "b.txt"] });
    expect((await c.list()).map((f) => f.path)).toEqual(["a.txt"]);
    expect(await c.file("a.txt")).toMatchObject({ after: "1\n" });
    c.say({ type: "rewind_undo", snap: "rewind-1" });
    expect((await c.list()).map((f) => f.path)).toEqual(["a.txt", "b.txt"]);
    expect(await c.file("a.txt")).toMatchObject({ after: "2\n" });
  });

  it("a second code rewind to a later turn brings back what the first took from the turns before it", async () => {
    const c = chat();
    await c.turn(1, { "b.txt": "1\n" });
    await c.turn(2, { "b.txt": "2\n" });
    c.say({ type: "rewind", to_turn: 1, code: true, conversation: false, snap: "rewind-1", files: ["b.txt"] });
    expect(await c.list()).toEqual([]);
    c.say({ type: "rewind", to_turn: 2, code: true, conversation: false, snap: "rewind-2", files: ["b.txt"] });
    expect(await c.file("b.txt")).toEqual({ before: "", after: "1\n" });
    c.say({ type: "rewind_undo", snap: "rewind-2" });
    expect(await c.list()).toEqual([]);
    // Turn 3 began without it: going back there brings nothing.
    await c.turn(3, { "b.txt": "3\n" });
    c.say({ type: "rewind", to_turn: 3, code: true, conversation: false, snap: "rewind-3", files: ["b.txt"] });
    expect(await c.list()).toEqual([]);
  });

  it("the root is spelled like the chat's folder, also from a folder inside the repo", async () => {
    const c = chat();
    await c.turn(1, { "sub/a.ts": "1\n" });
    const link = path.join(tmp("chg-link-"), "repo");
    symlinkSync(c.root, link, "junction");
    const slash = (p: string) => p.split(path.sep).join("/");
    expect(await changesOf([link], "c", c.records, "chat")).toMatchObject({ root: slash(link), files: [{ path: "sub/a.ts" }] });
    expect((await changesOf([path.join(c.root, "sub")], "c", c.records, "chat")).root).toBe(slash(c.root));
  });

  it("a binary file, no snapshots (a fork), and no git", async () => {
    const c = chat();
    await c.turn(1, { "pic.png": "\0\u0001\0", "a.txt": "1\n" });
    expect(await c.file("pic.png")).toEqual({ binary: true });
    const fork = await changesOf([c.root], "other", c.records, "chat");
    expect(path.resolve(fork.root!)).toBe(path.resolve(c.root));
    expect(fork.files).toEqual([{ path: "a.txt", change: "modified", by: "tool", kept: "gone" }, { path: "pic.png", change: "added", by: "tool", kept: "gone" }]);
    expect(await changedFileOf([c.root], "other", c.records, "chat", "a.txt")).toEqual({ gone: true });
    expect(await changesOf([tmp("chg-nogit-")], "c", [], "chat")).toEqual({ files: [], no_git: true });
    // The chat's own folder is gone: its project still has the snapshots.
    expect((await changesOf([path.join(c.root, "gone"), c.root], "c", c.records, "chat")).files).toHaveLength(2);
  });

  it("a long chat: the first start is kept when old turns are pruned, and says that it is mixed", async () => {
    const c = chat();
    await c.turn(1, { "a.txt": "1\n" });
    const at = git(c.root, "rev-parse", snapshotRef("c", "1-end"));
    const names = Array.from({ length: KEEP_SNAPSHOTS - 1 }, (_, i) => [`${i + 2}`, `${i + 2}-end`]).flat();
    execFileSync("git", ["update-ref", "--stdin"], { cwd: c.root, input: names.map((n) => `create ${snapshotRef("c", n)} ${at}\n`).join("") });
    const last = KEEP_SNAPSHOTS + 1;
    await c.turn(last, { "a.txt": "last\n", "b.txt": "b\n" });
    const kept = await keptSnapshots(c.root, "c");
    expect(kept.starts.get(1)).toBe("first-1");
    expect(kept.starts.size).toBe(KEEP_SNAPSHOTS + 1);
    expect(kept.ends.has(1)).toBe(false);
    // What was done between the two turns is not known any more.
    expect(await c.list()).toEqual([
      { path: "a.txt", change: "modified", by: "tool", added: 1, removed: 2, kept: "mixed" },
      { path: "b.txt", change: "added", by: "tool", added: 1, removed: 0 },
    ]);
    // A rewind to before the first turn: the new first turn starts anew.
    await takeSnapshot(c.root, "c", 1);
    expect(git(c.root, "for-each-ref", "--format=%(refname)", "refs/silence/snap/c/")).toBe("refs/silence/snap/c/1");
  });

  it("which snapshots a file is compared between", () => {
    const kept = { starts: new Map([[1, "first-1"], [10, 10], [11, 11], [40, 40]] as Array<[number, SnapshotName]>), ends: new Set([10, 11]) };
    expect(spanOf([10, 11], kept, 11)).toEqual({ from: 10, to: "11-end" });
    expect(spanOf([5, 11], kept, 11)).toEqual({ from: "first-1", to: "11-end", kept: "mixed" });
    expect(spanOf([1, 5], kept, 11)).toEqual({ from: "first-1", to: 10, kept: "mixed" });
    // 40 is left of a turn that was rewound away.
    expect(spanOf([12], kept, 12)).toBeNull();
    expect(spanOf([3, 11], { ...kept, starts: new Map<number, SnapshotName>([[10, 10]]) }, 11)).toEqual({ from: 10, to: "11-end", kept: "part" });
    expect(spanOf([3], { starts: new Map(), ends: new Set() }, 3)).toBeNull();
  });

  it("a turn whose AI never started is not the last one", () => {
    const at = { v: 1, seq: 1, ts: "t" };
    const f = { path: "a", change: "added" as const, by: "tool" as const };
    const recs: ChatRecord[] = [{ ...at, type: "user", turn: 1, text: "" }, { ...at, type: "turn_files", turn: 1, files: [f] }, { ...at, type: "turn_end", turn: 1, stop: "completed" }, { ...at, type: "user", turn: 2, text: "", undelivered: true }, { ...at, type: "turn_end", turn: 2, stop: "error" }];
    expect([...touchesOf(recs, "turn").keys()]).toEqual(["a"]);
  });
});

it("both calls are for local clients only, and check the scope", async () => {
  const core = createCoreWithSessions({ host: "test", dataDir: tmp("chg-data-"), home: tmp("chg-home-"), sessions: { listExternal: async () => [] } });
  const connect = (origin?: "remote") => {
    const [a, b] = memoryPair();
    core.server.attach(a, origin ? { origin } : undefined);
    return new RpcClient(b);
  };
  for (const m of ["session.changes", "session.changed_file"]) {
    await expect(connect("remote").call(m, { session_id: "x", scope: "chat", path: "a" })).rejects.toThrow(/local/);
    await expect(connect().call(m, { session_id: "x", scope: "all", path: "a" })).rejects.toThrow(/scope/);
  }
});

/** A chat whose turns do what the test says, and the calls Studio makes. */
async function live() {
  const c = chat();
  let hooks!: BackendHooks;
  const backend: Backend = {
    info: fakeInfo("claude", { decide: "callback" }),
    start: async (_o, h) => {
      hooks = h;
      return { send: async () => {}, interrupt: async () => {}, close: async () => {} };
    },
  };
  const core = createCoreWithSessions({ host: "test", dataDir: tmp("chg-data-"), home: tmp("chg-home-"), sessions: { backends: { claude: backend }, listExternal: async () => [] } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const { session_id } = await client.call<{ session_id: string }>("session.create", { workspace: c.root, permission: "auto", worktree: "off" });
  let done = () => {};
  client.onNotification((_m, p) => void ((p as { event?: { type?: string } }).event?.type === "done" && done()));
  const turn = async (work: () => void) => {
    const over = new Promise<void>((r) => (done = r));
    await client.call("session.prompt", { session_id, text: "go" });
    await core.sessions.settle();
    work();
    hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await over;
  };
  const list = async () => (await client.call<{ files: Array<{ path: string }> }>("session.changes", { session_id, scope: "chat" })).files.map((f) => f.path);
  const rewind = (keep_user_turns: number, more: object) => client.call("session.rewind", { session_id, keep_user_turns, ...more });
  return { c, turn, list, rewind };
}

it("through session.rewind: a file made again as it was", { timeout: 120_000 }, async () => {
  const { c, turn, list, rewind } = await live();
  await turn(() => put(c.root, "b.txt", "1\n"));
  await turn(() => {});
  await rewind(0, { code: true, conversation: false, files: ["b.txt"] });
  expect(await list()).toEqual([]);
  await turn(() => put(c.root, "b.txt", "1\n"));
  // Nothing differs from the start of turn 2, so Studio asks for the conversation alone.
  await rewind(1, {});
  expect(await list()).toEqual(["b.txt"]);
});

it("through session.rewind: nothing is marked now, but it was when the turn gone back to began", { timeout: 120_000 }, async () => {
  const { c, turn, list, rewind } = await live();
  const code = { code: true, conversation: false, files: ["b.txt"] };
  await turn(() => put(c.root, "b.txt", "1\n"));
  await turn(() => {});
  await rewind(0, code);
  await turn(() => {});
  await turn(() => put(c.root, "b.txt", "2\n"));
  await rewind(1, code);
  expect(await list()).toEqual(["b.txt"]);
  await rewind(3, {});
  await turn(() => rmSync(path.join(c.root, "b.txt")));
  await rewind(2, {});
  expect(await list()).toEqual([]);
});

it("a chat whose own worktree was discarded: still read through its project", { timeout: 60_000 }, async () => {
  const c = chat();
  let hooks!: BackendHooks;
  const backend: Backend = {
    info: fakeInfo("claude", { decide: "callback" }),
    start: async (_o, h) => ((hooks = h), { send: async () => {}, interrupt: async () => {}, close: async () => {} }),
  };
  const core = createCoreWithSessions({ host: "test", dataDir: tmp("chg-data-"), home: tmp("chg-home-"), sessions: { backends: { claude: backend }, listExternal: async () => [], worktreeBase: tmp("chg-wtb-") } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const { session_id, folder } = await client.call<{ session_id: string; folder: string }>("session.create", { workspace: c.root, permission: "auto", worktree: "on" });
  expect(path.resolve(folder)).not.toBe(path.resolve(c.root));
  const done = new Promise<void>((resolve) => client.onNotification((_m, p) => (p as { event?: { type?: string } }).event?.type === "done" && resolve()));
  await client.call("session.prompt", { session_id, text: "go" });
  await core.sessions.settle();
  put(folder, "made.txt", "x\n");
  hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
  await done;
  const ask = () => client.call<{ files: Array<{ path: string }> }>("session.changes", { session_id, scope: "chat", workspace: c.root });
  expect((await ask()).files.map((f) => f.path)).toEqual(["made.txt"]);
  await client.call("worktree.discard", { session_id });
  expect((await ask()).files.map((f) => f.path)).toEqual(["made.txt"]);
  expect(await client.call("session.changed_file", { session_id, scope: "chat", path: "made.txt", workspace: c.root })).toEqual({ before: "", after: "x\n" });
});
