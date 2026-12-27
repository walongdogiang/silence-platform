// `session.overview` (T-351.2): where the chat works, what the AI made, and the outside tools its CLI reports.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendEvent, BackendHooks, Connector, ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { takeSnapshot } from "../git/snapshot.js";
import { ChatLog, type ChatBody, type ChatRecord } from "../store/chatLog.js";
import { type ChatEnvironment, type ChatOutput, environmentOf, MAX_OUTPUTS, outputsOf } from "./overview.js";
import { turnFiles } from "./turnFiles.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => realpathSync.native(mkdtempSync(path.join(os.tmpdir(), p)));
const sh = (cwd: string, args: string[], env: Record<string, string> = {}) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "ignore"] }).trim();
const put = (root: string, file: string, text = "x\n") => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
/** An hour ago or at `date`, so that a commit is surely older than a turn that starts now. */
const commit = (root: string, file: string, date = new Date(Date.now() - 3_600_000).toISOString()) => {
  put(root, file);
  sh(root, ["add", "--", file]);
  sh(root, ["commit", "-q", "-m", file], { GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date });
};
function repo(): string {
  const root = path.join(tmp("ov-"), "shop");
  mkdirSync(root);
  sh(root, ["init", "-q", "-b", "main"]);
  for (const [k, v] of [["user.email", "t@example.invalid"], ["user.name", "t"], ["core.autocrlf", "false"]]) sh(root, ["config", k!, v!]);
  commit(root, "old.txt");
  return root;
}
let seq = 0;
const rec = (b: ChatBody): ChatRecord => ({ v: 1, seq: ++seq, ts: "t", ...b }) as ChatRecord;
const added = (p: string) => ({ path: p, change: "added" as const, by: "tool" as const });

describe("environmentOf", { timeout: 60_000 }, () => {
  it("main checkout, a folder in it, a worktree, no branch, and no git at all", async () => {
    const root = repo();
    expect(await environmentOf(root)).toEqual({ folder: root, name: "shop", branch: "main" });
    put(root, "web/app.ts");
    expect(await environmentOf(path.join(root, "web"))).toEqual({ folder: path.join(root, "web"), name: "web", branch: "main" });

    const wt = path.join(tmp("ov-wt-"), "20261226-0931-a1b2");
    sh(root, ["worktree", "add", "-q", "-b", "silence/x", wt]);
    expect(await environmentOf(wt)).toEqual({ folder: wt, name: "shop", branch: "silence/x", worktree: true });
    sh(wt, ["checkout", "-q", "--detach"]);
    expect(await environmentOf(wt)).toEqual({ folder: wt, name: "shop", commit: sh(wt, ["rev-parse", "--short", "HEAD"]), worktree: true });

    const plain = tmp("ov-plain-");
    expect(await environmentOf(plain)).toEqual({ folder: plain, name: path.basename(plain) });
  });

  it("a repository without a commit still has its branch", async () => {
    const root = tmp("ov-new-");
    sh(root, ["init", "-q", "-b", "trunk"]);
    expect(await environmentOf(root)).toEqual({ folder: root, name: path.basename(root), branch: "trunk" });
  });
});

describe("outputsOf", { timeout: 60_000 }, () => {
  it("what is to be looked at first, newest first, only what is still there, once; every new file is told, `view` marks what is to be looked at", async () => {
    const root = repo();
    for (const f of ["docs/plan.md", "src/a.ts", "chart.png", "gone.md", "twice.csv", "LICENSE"]) put(root, f);
    rmSync(path.join(root, "gone.md"));
    mkdirSync(path.join(root, "folder.md"));
    const files = await outputsOf(root, [
      rec({ type: "turn_files", turn: 1, root, files: [added("docs/plan.md"), added("twice.csv"), added("gone.md"), added("folder.md")] }),
      rec({ type: "turn_files", turn: 2, root, files: [added("src/a.ts"), added("LICENSE"), { path: "old.txt", change: "modified", by: "tool" }] }),
      rec({ type: "new_file", turn: 3, path: path.join(root, "twice.csv") }),
      rec({ type: "turn_files", turn: 3, root, files: [added("chart.png"), { ...added("old.txt"), by: "other", pulled: true }] }),
    ]);
    expect(files).toEqual({
      files: [{ path: "chart.png", view: true }, { path: "twice.csv", view: true }, { path: "docs/plan.md", view: true }, { path: "LICENSE" }, { path: "src/a.ts" }],
    });
  });

  it("a chat in a folder of the repo, and one that moved to its worktree: old records without `root` count from where the turn ran", async () => {
    const root = repo();
    put(root, "web/new.md");
    expect((await outputsOf(path.join(root, "web"), [rec({ type: "turn_files", turn: 1, files: [added("web/new.md")] })])).files).toEqual([{ path: "new.md", view: true }]);

    const wt = path.join(tmp("ov-wt-"), "w");
    sh(root, ["worktree", "add", "-q", "-b", "x", wt]);
    put(root, "first.md");
    put(wt, "second.md");
    const turns = [rec({ type: "turn_files", turn: 1, files: [added("first.md")] }), rec({ type: "turn_files", turn: 2, files: [added("second.md")] })];
    expect((await outputsOf(wt, turns, { turn: 2, from: root })).files).toEqual([{ path: "second.md", view: true }, { path: path.join(root, "first.md") }]);
  });

  it("outside the folder: a document stays on top, a draft in the temp folder does not; a network path is not asked for", async () => {
    const root = repo();
    const elsewhere = path.join(tmp("ov-out-"), "report.md");
    writeFileSync(elsewhere, "x");
    const paths = [elsewhere, "\\\\no-such-host\\share\\x.md"].map((p) => rec({ type: "new_file", turn: 1, path: p }));
    expect((await outputsOf(root, paths)).files).toEqual([{ path: elsewhere }]);
    // The same file, with the temp folder somewhere else.
    const [T, U] = [process.env.TEMP, process.env.TMPDIR];
    process.env.TEMP = process.env.TMPDIR = tmp("ov-tmp-");
    try {
      expect((await outputsOf(root, paths)).files).toEqual([{ path: elsewhere, view: true }]);
    } finally {
      for (const [k, v] of [["TEMP", T], ["TMPDIR", U]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });

  it("says when there are more than it tells; hundreds of files of a package never push out a report", async () => {
    const root = tmp("ov-many-");
    const names = Array.from({ length: MAX_OUTPUTS + 1 }, (_, i) => [`lib/f${i}.js`, `lib/p${i}.md`]).flat();
    for (const n of [...names, "report.html"]) put(root, n);
    const by = (p: string) => ({ ...added(p), by: "other" as const });
    const got = await outputsOf(root, [rec({ type: "turn_files", turn: 1, root, files: [...names, "report.html"].map(by) })]);
    expect(got.cut).toBe(true);
    expect(got.files[0]).toEqual({ path: "report.html", view: true });
    expect(got.files.filter((f) => f.view)).toHaveLength(MAX_OUTPUTS);
    expect(got.files).toHaveLength(2 * MAX_OUTPUTS);
  });
});

describe("turnFiles: what came with an older commit is marked `pulled`", { timeout: 120_000 }, () => {
  it("a merge of old work is; a file made and committed in the turn, also after a rebase, is not", async () => {
    const root = repo();
    sh(root, ["switch", "-q", "-c", "theirs"]);
    commit(root, "docs/thé irs.md");
    sh(root, ["switch", "-q", "main"]);
    await takeSnapshot(root, "c1", 1);
    put(root, "chart.png"); // by a script, committed below with an old author date, as a rebase keeps it
    sh(root, ["add", "--", "chart.png"]);
    sh(root, ["commit", "-q", "-m", "chart"], { GIT_AUTHOR_DATE: "2020-01-01T00:00:00Z", GIT_COMMITTER_DATE: new Date(Date.now() + 2000).toISOString() });
    sh(root, ["merge", "-q", "--no-edit", "theirs"]);
    put(root, "loose.csv");
    const got = await turnFiles(root, "c1", 1, []);
    expect(got!.root.toLowerCase()).toBe(root.split(path.sep).join("/").toLowerCase());
    expect(Object.fromEntries(got!.files.map((f) => [f.path, f.pulled]))).toEqual({ "docs/thé irs.md": true, "chart.png": undefined, "loose.csv": undefined });
  });

  it("an old file that comes back, with another branch or put back, is not new", async () => {
    const root = repo();
    commit(root, "old-plan.md");
    sh(root, ["branch", "feature"]);
    sh(root, ["rm", "-q", "--", "old-plan.md", "old.txt"]);
    sh(root, ["commit", "-q", "-m", "gone"], { GIT_COMMITTER_DATE: new Date(Date.now() - 1_800_000).toISOString() });
    await takeSnapshot(root, "c1", 1);
    sh(root, ["checkout", "-q", "feature"]);
    expect((await turnFiles(root, "c1", 1, []))!.files.map((f) => [f.path, f.pulled])).toEqual([["old-plan.md", true], ["old.txt", true]]);

    rmSync(path.join(root, "old.txt"));
    await takeSnapshot(root, "c1", 2);
    sh(root, ["checkout", "--", "old.txt"]);
    put(root, "new.md");
    expect((await turnFiles(root, "c1", 2, []))!.files.map((f) => [f.path, f.pulled])).toEqual([["new.md", undefined], ["old.txt", true]]);
  });

  it("the first commit of a new repository is made in the turn", async () => {
    const root = tmp("ov-first-");
    sh(root, ["init", "-q", "-b", "main"]);
    await takeSnapshot(root, "c1", 1);
    put(root, "a.md");
    sh(root, ["add", "--", "a.md"]);
    sh(root, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "a"]);
    expect((await turnFiles(root, "c1", 1, []))!.files).toMatchObject([{ path: "a.md", change: "added" }]);
    expect((await turnFiles(root, "c1", 1, []))!.files[0]!.pulled).toBeUndefined();
  });
});

type Overview = { environment: ChatEnvironment | null; outputs: { files: ChatOutput[] }; connectors: Connector[] };

describe("session.overview", { timeout: 120_000 }, () => {
  function run(o: { connectors?: () => Promise<Connector[]>; stopBackground?: (id: string) => Promise<void>; interrupt?: () => Promise<void>; slowEnd?: number; git?: boolean } = {}) {
    let hooks!: BackendHooks;
    let closed = 0;
    const backend: Backend = {
      info: fakeInfo("claude", { decide: "callback" }),
      start: async (_o, h) => {
        hooks = h;
        return { send: async () => {}, interrupt: o.interrupt ?? (async () => {}), close: async () => void closed++, ...(o.connectors ? { connectors: o.connectors } : {}), ...(o.stopBackground ? { stopBackground: o.stopBackground } : {}) };
      },
    };
    const dataDir = tmp("ov-data-");
    const core = createCoreWithSessions({
      host: "test",
      dataDir,
      home: tmp("ov-home-"),
      sessions: {
        backends: { claude: backend },
        listExternal: async () => [],
        snapshot: async (root, id, name) => {
          if (String(name).endsWith("-end") && o.slowEnd) await new Promise((r) => setTimeout(r, o.slowEnd));
          return takeSnapshot(root, id, name);
        },
        worktreeBase: tmp("ov-wtb-"),
      },
    });
    const connect = (origin?: "remote") => {
      const [a, b] = memoryPair();
      core.server.attach(a, origin ? { origin } : undefined);
      return new RpcClient(b);
    };
    const client = connect();
    const call = (args: Partial<ToolCall> & { args: ToolCall["args"] }) => hooks.decide({ callId: "c", kind: "write", name: "write", raw: { tool: "Write", input: {} }, cwd: "", ...args } as ToolCall);
    const end = () => {
      const done = new Promise<void>((resolve) => client.onNotification((_m, p) => (p as { event?: { type?: string } }).event?.type === "done" && resolve()));
      hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
      return done;
    };
    const overview = (session_id: string) => client.call<Overview>("session.overview", { session_id });
    const create = async (workspace: string, more: object = {}) => (await client.call<{ session_id: string }>("session.create", { workspace, permission: "auto", worktree: "off", ...more })).session_id;
    return { client, emit: (e: BackendEvent) => hooks.emit(e), connect, call, end, overview, create, dataDir, core, closed: () => closed };
  }

  it("git: what a command made is there right after `done`, though it is written down later", async () => {
    const t = run({ slowEnd: 1500 });
    const root = repo();
    const id = await t.create(root);
    expect(await t.overview(id)).toEqual({ environment: { folder: root, name: "shop", branch: "main" }, outputs: { files: [] }, connectors: [] });
    await t.client.call("session.prompt", { session_id: id, text: "go" });
    await t.core.sessions.settle();
    put(root, "chart.png");
    await t.end();
    expect((await t.overview(id)).outputs.files).toEqual([{ path: "chart.png", view: true }]);
    // Main asks for the file on disk by the path it was told, and gets nothing else.
    expect(await t.client.call("session.output_path", { session_id: id, path: "chart.png" })).toEqual({ path: path.join(root, "chart.png") });
    expect(await t.client.call("session.output_path", { session_id: id, path: "old.txt" })).toEqual({ path: null });
  });

  it("no git: what the AI was let to write is there, during the turn too; a refused or an existing file is not", async () => {
    const t = run();
    const root = tmp("ov-nogit-");
    put(root, "was.md");
    const id = await t.create(root);
    await t.client.call("session.prompt", { session_id: id, text: "go" });
    for (const f of ["made.md", "was.md", ".claude/settings.local.json", "never.md"]) {
      const d = await t.call({ args: { path: f, content: "x" }, cwd: root });
      if (d.action === "allow" && f !== "never.md") put(root, f);
    }
    // A Codex patch names all its files with every one of them, and where a file is moved to.
    for (const p of ["b.ts", "was.md"]) await t.call({ kind: "edit", name: "edit", args: { path: path.join(root, p), diff: "", ...(p === "was.md" ? { moveTo: path.join(root, "now.md") } : {}) }, alsoWrites: ["b.ts", "was.md", "now.md"].map((x) => path.join(root, x)), cwd: root });
    put(root, "b.ts");
    put(root, "now.md");
    expect(existsSync(path.join(root, ".claude"))).toBe(false);
    await t.core.sessions.settle();
    expect((await t.overview(id)).outputs.files.map((f) => f.path).sort()).toEqual(["b.ts", "made.md", "now.md"]);
    const told = (await new ChatLog(t.dataDir).read(id)).filter((r) => r.type === "new_file").map((r) => (r as { path: string }).path);
    expect(new Set(told).size).toBe(told.length);

    await t.end();
    const fork = await t.client.call<{ session_id: string }>("session.fork", { session_id: id });
    expect((await t.overview(fork.session_id)).outputs.files).toHaveLength(3);
    // The same after a restart, when no CLI runs for the chat.
    await t.client.call("session.close", { session_id: id });
    expect((await t.overview(id)).outputs.files).toHaveLength(3);
  });

  it("connectors as the CLI tells them; one that never answers, or fails, holds nothing else back", async () => {
    const list: Connector[] = [{ name: "docs", status: "connected" }, { name: "mail", status: "needs_auth" }];
    const root = tmp("ov-nogit-");
    for (const [connectors, expected] of [
      [async () => list, list],
      [() => new Promise<Connector[]>(() => {}), []],
      [async () => Promise.reject(new Error("closed")), []],
    ] as Array<[() => Promise<Connector[]>, Connector[]]>) {
      const t = run({ connectors });
      const id = await t.create(root);
      expect(await t.overview(id)).toEqual({ environment: { folder: root, name: path.basename(root) }, outputs: { files: [] }, connectors: expected });
    }
  });

  it("background tasks (T-351.3): what runs, what became of the others, and Stop; none after the chat was closed", async () => {
    const stopped: string[] = [];
    let fail = false;
    const t = run({
      stopBackground: async (id) => {
        if (fail) throw new Error("no");
        stopped.push(id);
      },
    });
    const seen: unknown[] = [];
    t.client.onNotification((_m, p) => {
      const e = (p as { event?: { type?: string; background?: unknown } }).event;
      if (e?.type === "background") seen.push(e.background);
    });
    const id = await t.create(tmp("ov-nogit-"));
    const background = async () => ((await t.overview(id)) as { background?: unknown }).background;
    expect(await background()).toBeUndefined();
    const task = (x: string) => ({ id: x, kind: "command" as const, title: x, since: 1 });
    const none = { running: [], finished: 0, failed: 0, stopped: 0 };
    t.emit({ type: "background", running: [task("a"), task("b")] });
    t.emit({ type: "background", running: [task("a")], ended: "failed" });
    expect(await background()).toEqual({ ...none, running: [task("a")], failed: 1 });
    expect(seen).toEqual([{ ...none, running: [task("a"), task("b")] }, { ...none, running: [task("a")], failed: 1 }]);

    const stop = (task_id: string, session_id = id) => t.client.call("session.stop_background", { session_id, id: task_id });
    expect(await stop("b")).toEqual({ ok: false });
    expect(await stop("a", "nope")).toEqual({ ok: false });
    expect(await stop("a")).toEqual({ ok: true });
    expect(stopped).toEqual(["a"]);
    fail = true;
    await expect(stop("a")).rejects.toThrow(/did not stop/);
    await expect(t.connect("remote").call("session.stop_background", { session_id: id, id: "a" })).rejects.toThrow();
    // Studio does not archive it by itself meanwhile (T-351.4).
    const tidy = () => t.client.call("session.archive", { session_id: id, if_idle: true });
    expect(await tidy()).toMatchObject({ busy: true });
    t.emit({ type: "background", running: [], ended: "stopped" });
    expect(await background()).toEqual({ ...none, failed: 1, stopped: 1 });
    expect(await tidy()).not.toHaveProperty("busy");

    await t.client.call("session.close", { session_id: id });
    expect(await background()).toBeUndefined();
  });

  it("session.halt (T-351.5): the turn ends, then what it left in the background; answers only when nothing runs", async () => {
    const seen: string[] = [];
    const task = (x: string) => ({ id: x, kind: "command" as const, title: x, since: 1 });
    const t = run({
      interrupt: async () => {
        seen.push("interrupt");
        setTimeout(() => (seen.push("over"), t.emit({ type: "turn.end", stop: "interrupted", durationMs: 1 })), 150);
      },
      stopBackground: async (id) => {
        seen.push(`stop ${id}`);
        t.emit({ type: "background", running: [], ended: "stopped" });
      },
    });
    const id = await t.create(tmp("ov-halt-"));
    const halt = (session_id = id) => t.client.call("session.halt", { session_id });
    expect(await halt("nope")).toEqual({ ok: true });
    await t.client.call("session.prompt", { session_id: id, text: "go" });
    t.emit({ type: "background", running: [task("server")] });
    // A page that reloaded is told of it.
    expect(await t.client.call("session.pending")).toMatchObject({ background: [{ session_id: id, background: { running: [{ id: "server" }] } }] });
    expect(await halt()).toEqual({ ok: true });
    expect(seen).toEqual(["interrupt", "over", "stop server"]);
    expect(t.core.sessions.states().chats[0]).toMatchObject({ state: "idle", ended: { outcome: "stopped" } });
    expect(t.closed()).toBe(0);
    await expect(t.connect("remote").call("session.halt", { session_id: id })).rejects.toThrow();
  });

  it("session.halt: a CLI that does not end its turn is closed; a command that goes on is told", async () => {
    const t = run({ interrupt: () => new Promise(() => {}), stopBackground: async () => Promise.reject(new Error("no")) });
    (t.core.sessions as unknown as { o: { haltMs: number } }).o.haltMs = 200;
    const id = await t.create(tmp("ov-halt2-"));
    await t.client.call("session.prompt", { session_id: id, text: "go" });
    t.emit({ type: "background", running: [{ id: "a", kind: "command", title: "a", since: 1 }] });
    expect(await t.client.call("session.halt", { session_id: id })).toEqual({ ok: false, closed: true });
    expect(t.closed()).toBe(1);
    expect(t.core.sessions.states().chats).toEqual([]);
  });

  it("session.halt ends the checks after a turn, with what they started, and starts no more", async () => {
    const t = run({ git: true });
    const root = repo();
    writeFileSync(path.join(root, "slow.js"), 'const fs = require("fs"); fs.writeFileSync("started.log", ""); setTimeout(() => fs.writeFileSync("late.log", ""), 3000);');
    commit(root, "kept.txt");
    const home = (t.core.sessions as unknown as { o: { home: string } }).o.home;
    const project = path.join(home, "projects", path.basename(root));
    mkdirSync(project, { recursive: true });
    writeFileSync(path.join(project, "verify.yaml"), "rules:\n  - when: ['*.ts']\n    run: node slow.js\n  - when: ['*.ts']\n    run: node -e \"require('fs').writeFileSync('second.log','')\"\n");
    const id = await t.create(root);
    await t.client.call("session.prompt", { session_id: id, text: "go" });
    await t.call({ args: { path: path.join(root, "a.ts"), content: "x" } }); // waits for the start snapshot
    put(root, "a.ts");
    const done = t.end();
    await expect.poll(() => existsSync(path.join(root, "started.log")), { timeout: 20_000 }).toBe(true);
    expect(await t.client.call("session.halt", { session_id: id })).toEqual({ ok: true });
    await done;
    await new Promise((r) => setTimeout(r, 3200));
    expect(existsSync(path.join(root, "late.log"))).toBe(false);
    expect(existsSync(path.join(root, "second.log"))).toBe(false);
  }, 40_000);

  it("session.halt before the checks of a turn have started: they do not start", async () => {
    const t = run({ git: true, slowEnd: 1 });
    const root = repo();
    const home = (t.core.sessions as unknown as { o: { home: string } }).o.home;
    const project = path.join(home, "projects", path.basename(root));
    mkdirSync(project, { recursive: true });
    writeFileSync(path.join(project, "verify.yaml"), "rules:\n  - when: ['*.ts']\n    run: node -e \"require('fs').writeFileSync('ran.log','')\"\n");
    const id = await t.create(root);
    await t.client.call("session.prompt", { session_id: id, text: "go" });
    await t.call({ args: { path: path.join(root, "a.ts"), content: "x" } });
    put(root, "a.ts");
    // The changed files are being read when the stop comes.
    const inner = t.core.sessions as unknown as { changedFiles: (s: unknown) => Promise<string[]> };
    const changed = inner.changedFiles.bind(inner);
    let reached = () => {};
    const reading = new Promise<void>((r) => (reached = r));
    inner.changedFiles = async (s) => {
      reached();
      await new Promise((r) => setTimeout(r, 500));
      return changed(s);
    };
    const done = t.end();
    await reading;
    expect(await t.client.call("session.halt", { session_id: id })).toEqual({ ok: true });
    await done;
    expect(existsSync(path.join(root, "ran.log"))).toBe(false);
  }, 30_000);

  it("session.halt leaves a turn alone that was started while it waited, and says that something runs", async () => {
    let free = () => {};
    const t = run({ stopBackground: () => new Promise((r) => (free = r)) });
    const id = await t.create(tmp("ov-halt3-"));
    t.emit({ type: "background", running: [{ id: "a", kind: "command", title: "a", since: 1 }] });
    const halted = t.client.call("session.halt", { session_id: id });
    await new Promise((r) => setTimeout(r, 100));
    await t.client.call("session.prompt", { session_id: id, text: "one more thing" });
    t.emit({ type: "background", running: [], ended: "stopped" });
    free();
    expect(await halted).toEqual({ ok: false });
    expect(t.closed()).toBe(0);
    const archive = () => t.client.call("session.archive", { session_id: id, archived: true, if_stopped: true });
    expect(await archive()).toMatchObject({ busy: true });
    await t.end();
    // A plan or a cut off turn would not matter here; nothing runs.
    await expect.poll(archive).not.toHaveProperty("busy");
  });

  it("an unknown chat has nothing, and a remote client is refused", async () => {
    const t = run();
    expect(await t.overview("nope")).toEqual({ environment: null, outputs: { files: [] }, connectors: [] });
    await expect(t.connect("remote").call("session.overview", { session_id: "nope" })).rejects.toThrow();
    await expect(t.connect("remote").call("session.output_path", { session_id: "nope", path: "x" })).rejects.toThrow();
  });
});
