// Studio quits with chats running (T-279): every CLI is closed, and what a CLI still reports while it is
// closed does not end up in the chat's log (reopening fills the cut-off turn in from the CLI's own history).
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { CLAUDE_CAPABILITIES } from "../backends/claude/index.js";
import type { Backend, BackendHooks, SessionHandle, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { ChatLog } from "../store/chatLog.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

/** A CLI whose turn runs until it is closed; closing it reports a crash and an ended turn, as agy's does. */
class StuckBackend implements Backend {
  readonly info = { id: "claude", version: "0", capabilities: CLAUDE_CAPABILITIES };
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

function setup() {
  const backend = new StuckBackend();
  const dataDir = tmp("quit-data-");
  const core = createCoreWithSessions({ host: "test", dataDir, home: tmp("quit-home-"), sessions: { backends: { claude: backend }, listExternal: async () => [], snapshot: async () => null } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const ws = tmp("quit-ws-");
  const create = () => client.call<{ session_id: string }>("session.create", { workspace: ws, worktree: "off" }).then((r) => r.session_id);
  return { backend, core, client, create, chats: new ChatLog(dataDir) };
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
    await expect.poll(() => open.size).toBe(2);
    await expect(t.core.sessions.shutdown()).resolves.toBeUndefined();
    expect(t.backend.chats[0]!.closed).toBe(true);
    go();
    await second;
  });
});
