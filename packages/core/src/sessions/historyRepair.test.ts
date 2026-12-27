// A Claude chat whose history the API rejects (T-172): the next turn resumes the same session, which
// repairs the history first, and the chat is told what was fixed.
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { ClientEvent } from "./manager.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

/** First session: its first turn fails with a history error. A resumed session reports a repair. */
function fakeClaude() {
  const started: Array<{ opts: StartOptions; sent: string[]; closed: boolean }> = [];
  const backend: Backend = {
    info: fakeInfo("claude"),
    start: async (opts, hooks) => {
      const st = { opts, sent: [] as string[], closed: false };
      started.push(st);
      if (opts.resume) hooks.emit({ type: "history.repaired", emptyText: 2, images: 1 });
      return {
        send: async (m) => {
          st.sent.push(m.text);
          setTimeout(() => {
            hooks.emit({ type: "ready", backendSessionId: "b-1", model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
            if (!opts.resume && st.sent.length === 1) {
              hooks.emit({ type: "history.broken", message: "API Error: 400 image exceeds 5 MB maximum" });
              hooks.emit({ type: "turn.end", stop: "error", durationMs: 1 });
            } else {
              hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text: "ok" }], messageId: `m${st.sent.length}` });
              hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
            }
          }, 1);
        },
        interrupt: async () => {},
        close: async () => void (st.closed = true),
      };
    },
  };
  return { backend, started };
}

describe("broken Claude history (T-172)", () => {
  it("the turn after a history error resumes the same session first; the chat hears about the repair", async () => {
    const claude = fakeClaude();
    const core = createCoreWithSessions({ host: "test", dataDir: tmp("hr-data-"), home: tmp("hr-home-"), sessions: { backends: { claude: claude.backend }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("hr-claude-") } });
    const [a, b] = memoryPair();
    core.server.attach(a);
    const client = new RpcClient(b);
    const events: ClientEvent[] = [];
    let waiter: (() => void) | null = null;
    client.onNotification((method, params) => {
      if (method !== "session.event") return;
      const ev = (params as { event: ClientEvent }).event;
      events.push(ev);
      if (ev.type === "done") waiter?.();
    });
    const turn = async (sid: string, text: string) => {
      const done = new Promise<void>((r) => (waiter = r));
      await client.call("session.prompt", { session_id: sid, text });
      await done;
      await core.sessions.settle();
    };
    const { session_id: sid } = await client.call<{ session_id: string }>("session.create", { workspace: tmp("hr-ws-") });

    await turn(sid, "one");
    expect(claude.started).toHaveLength(1);
    expect(events.some((e) => e.type === "trace" && e.event === "history_repaired")).toBe(false);

    await turn(sid, "two");
    expect(claude.started).toHaveLength(2);
    expect(claude.started[1]!.opts.resume).toEqual({ backendSessionId: "b-1", fork: false });
    expect(claude.started[0]!.closed).toBe(true);
    expect(claude.started[1]!.sent).toEqual(["two"]);
    expect(events).toContainEqual({ type: "trace", event: "history_repaired", detail: { empty_text: 2, images: 1 } });

    // Repaired once: the next turn stays on the same session.
    await turn(sid, "three");
    expect(claude.started).toHaveLength(2);
    expect(claude.started[1]!.sent).toEqual(["two", "three"]);
  });
});
