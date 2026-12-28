// Studio quits with chats running (T-279): every CLI is closed, and what a CLI still reports while it is
// closed does not end up in the chat's log (reopening fills the cut-off turn in from the CLI's own history).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { CLAUDE_CAPABILITIES } from "../backends/claude/index.js";
import type { Backend, BackendHooks, SessionHandle, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { takeSnapshot } from "../git/snapshot.js";
import { StopTimes } from "../host/stopTimes.js";
import { ChatLog } from "../store/chatLog.js";
import { QUIT_MS } from "./manager.js";
import type { SnapshotFn } from "./turnFiles.js";
import { SETTINGS_FILES } from "../repoConfig/review.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

/** A CLI whose turn runs until it is closed; closing it reports a crash and an ended turn, as agy's does. */
class StuckBackend implements Backend {
  readonly info = { id: "claude", name: "Claude", version: "0", capabilities: CLAUDE_CAPABILITIES, repoConfig: SETTINGS_FILES };
  readonly chats: Array<{ start: StartOptions; hooks: BackendHooks; sent: boolean; closed: boolean; quit?: boolean | undefined }> = [];
  /** The next `start` waits for this (a chat still being created). */
  hold: Promise<void> | undefined;

  async start(start: StartOptions, hooks: BackendHooks): Promise<SessionHandle> {
    await this.hold;
    const c: StuckBackend["chats"][number] = { start, hooks, sent: false, closed: false };
    this.chats.push(c);
    hooks.emit({ type: "ready", backendSessionId: `b-${this.chats.length}`, model: "m", tools: [], backendVersion: "0", auth: { source: "test" } });
    return {
      send: async () => {
        c.sent = true;
        hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text: "Working on it." }], messageId: "m1" });
      },
      interrupt: async () => {},
      close: async (opts) => {
        c.closed = true;
        c.quit = opts?.quit;
        if (!c.sent) return;
        hooks.emit({ type: "error", code: "backend_crashed", message: "closed", retryable: true });
        hooks.emit({ type: "turn.end", stop: "error", durationMs: 1 });
      },
    };
  }
}

function setup(snapshot: SnapshotFn = async () => null, ws = tmp("quit-ws-")) {
  const backend = new StuckBackend();
  const dataDir = tmp("quit-data-");
  const core = createCoreWithSessions({ host: "test", dataDir, home: tmp("quit-home-"), sessions: { backends: { claude: backend }, listExternal: async () => [], snapshot } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const create = () => client.call<{ session_id: string }>("session.create", { workspace: ws, worktree: "off" }).then((r) => r.session_id);
  return { backend, core, client, create, chats: new ChatLog(dataDir), dataDir };
}

describe("SessionManager.shutdown (T-279)", () => {
  it("closes the CLI of a running turn, keeps what was said and leaves the turn open in the log", async () => {
    const t = setup();
    const id = await t.create();
    await t.client.call("session.prompt", { session_id: id, text: "go" });
    await expect.poll(() => t.backend.chats[0]!.sent).toBe(true);

    await t.core.sessions.shutdown();
    expect(t.backend.chats[0]).toMatchObject({ closed: true, quit: true });
    const types = (await t.chats.read(id)).map((r) => r.type);
    expect(types).toContain("user");
    expect(types).toContain("assistant");
    expect(types).not.toContain("turn_end");
  });

  it("a turn the user stopped is not taken for one that was cut off, though its CLI had not ended it yet (T-359)", async () => {
    const t = setup();
    const id = await t.create();
    await t.client.call("session.prompt", { session_id: id, text: "go" });
    await expect.poll(() => t.backend.chats[0]!.sent).toBe(true);
    await t.client.call("session.abort", { session_id: id });
    await t.core.sessions.shutdown();
    expect((await t.chats.read(id)).filter((r) => r.type === "turn_end" || r.type === "turn_stop")).toHaveLength(1);
    expect((await t.chats.state(id)).ended).toEqual({ at: expect.any(String) as string, outcome: "stopped" });
  });

  it("runs no tool any more", async () => {
    const t = setup();
    await t.create();
    await t.core.sessions.shutdown();
    const d = await t.backend.chats[0]!.hooks.decide({ callId: "c", name: "read", args: { path: "a.txt" }, raw: { tool: "Read", input: {} } } as never);
    expect(d).toMatchObject({ action: "deny", interrupt: true });
  });

  it("a chat still being created does not keep the others from being closed", async () => {
    const t = setup();
    await t.create();
    let go!: () => void;
    t.backend.hold = new Promise<void>((r) => (go = r));
    const second = t.create().catch(() => "failed");
    const open = (t.core.sessions as unknown as { sessions: Map<string, unknown> }).sessions;
    await expect.poll(() => open.size, { timeout: 10_000 }).toBe(2);
    await expect(t.core.sessions.shutdown()).resolves.toBeUndefined();
    expect(t.backend.chats[0]!.closed).toBe(true);
    go();
    await second;
  });
});

/** A snapshot whose git calls never end by themselves; `stopped` = asked to stop, by name. */
function slowGit() {
  const stopped: string[] = [];
  const names: string[] = [];
  const snapshot = (only: (name: string) => boolean): SnapshotFn => (root, session, name, signal) => {
    names.push(String(name));
    if (!only(String(name))) return takeSnapshot(root, session, name, signal);
    return new Promise((resolve) => signal!.addEventListener("abort", () => (stopped.push(String(name)), resolve(null))));
  };
  return { stopped, names, snapshot };
}

function repo(): string {
  const ws = tmp("quit-repo-");
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...a], { cwd: ws, stdio: "ignore" });
  git("init", "-q");
  writeFileSync(path.join(ws, "a.txt"), "one\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  return ws;
}

describe("quitting while git is slow (T-335)", () => {
  it("the undo point of a turn that starts is given up at once, and the turn kept as one that changed nothing", async () => {
    const g = slowGit();
    const t = setup(g.snapshot(() => true), repo());
    const id = await t.create();
    void t.client.call("session.prompt", { session_id: id, text: "go" }).catch(() => {});
    await expect.poll(() => g.names, { timeout: 10_000 }).toEqual(["1"]);
    // The first tool call waits for the undo point: without one it must not run.
    const call = t.backend.chats[0]!.hooks.decide({ callId: "c", kind: "read", name: "read", args: { path: "a.txt" }, raw: { tool: "Read", input: {} } } as never);
    const times = new StopTimes();
    await t.core.sessions.shutdown(times);
    expect(g.stopped).toEqual(["1"]);
    expect(times.ms()).toBeLessThan(1_000);
    expect(times.text()).toMatch(/claude chat \d+ ms/);
    expect(await call).toMatchObject({ action: "deny", interrupt: true });
    const recs = await t.chats.read(id);
    expect(recs.map((r) => r.type)).toContain("user");
    expect(recs).toContainEqual(expect.objectContaining({ type: "turn_files", turn: 1, files: [] }));
  });

  it("the end of the last turn gets a moment, then stays open: reopening the chat closes it with its files", async () => {
    const g = slowGit();
    const ws = repo();
    const t = setup(g.snapshot((n) => n.endsWith("-end")), ws);
    const id = await t.create();
    await t.client.call("session.prompt", { session_id: id, text: "go" });
    await expect.poll(() => t.backend.chats[0]!.sent).toBe(true);
    const c = t.backend.chats[0]!;
    await c.hooks.decide({ callId: "c", kind: "read", name: "read", args: { path: "a.txt" }, raw: { tool: "Read", input: {} } } as never); // waits for the undo point
    writeFileSync(path.join(ws, "a.txt"), "two\n");
    c.hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await expect.poll(() => g.names, { timeout: 10_000 }).toEqual(["1", "1-end"]);

    const times = new StopTimes();
    await t.core.sessions.shutdown(times);
    expect(g.stopped).toEqual(["1-end"]);
    expect(times.ms()).toBeLessThan(QUIT_MS);
    expect((await t.chats.read(id)).map((r) => r.type)).not.toContain("turn_end");
    // How it ended is kept: it was not cut off (T-359).
    expect((await t.chats.state(id)).ended).toEqual({ at: expect.any(String) as string, outcome: "done" });

    const again = createCoreWithSessions({ host: "test", dataDir: t.dataDir, home: tmp("quit-home-"), sessions: { backends: { claude: new StuckBackend() }, listExternal: async () => [] } });
    const [a, b] = memoryPair();
    again.server.attach(a);
    await new RpcClient(b).call("session.create", { workspace: ws, worktree: "off", reopen_session_id: id });
    const recs = await t.chats.read(id);
    expect(recs).toContainEqual(expect.objectContaining({ type: "turn_files", turn: 1, files: [expect.objectContaining({ path: "a.txt", change: "modified" })] }));
    expect(recs.at(-1)).toMatchObject({ type: "turn_end", turn: 1, stop: "completed" });
    await again.sessions.shutdown();
  }, 30_000);

  it("a CLI that never closes does not hold it up", async () => {
    const t = setup();
    await t.create();
    const s = [...(t.core.sessions as unknown as { sessions: Map<string, { handle: SessionHandle }> }).sessions.values()][0]!;
    s.handle.close = () => new Promise(() => {});
    const times = new StopTimes();
    await t.core.sessions.shutdown(times);
    expect(times.ms()).toBeLessThan(QUIT_MS + 500);
    expect(times.text()).toContain("claude chat (not done)");
  });

  it("a snapshot stopped between two git calls leaves no ref and no temporary index", async () => {
    const ws = repo();
    const stop = new AbortController();
    const left = () => readdirSync(path.join(ws, ".git")).filter((f) => f.startsWith("silence-"));
    const done = takeSnapshot(ws, "c1", 1, stop.signal);
    await expect.poll(left, { interval: 1, timeout: 10_000 }).not.toEqual([]); // the temporary index is there
    stop.abort();
    expect(await done).toBeNull();
    expect(execFileSync("git", ["for-each-ref", "refs/silence"], { cwd: ws, encoding: "utf8" })).toBe("");
    expect(left()).toEqual([]);
  });
});
