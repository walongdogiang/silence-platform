// The real CLIs say how full their session is (T-343): one short turn each, skipped unless SILENCE_LIVE_CONTEXT names them.
//   SILENCE_LIVE_CONTEXT=claude,codex,agy pnpm exec vitest run context.live       (packages/core; uses a little of each plan)
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { createCoreWithSessions } from "../core.js";

// vitest.config.ts points it at an empty folder for unit tests; a live run needs the real sign-in.
if (process.env.SILENCE_LIVE_CONTEXT) delete process.env.CLAUDE_CONFIG_DIR;
const live = (process.env.SILENCE_LIVE_CONTEXT ?? "").split(",").filter(Boolean);
const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

describe.skipIf(!live.length)("session.context (live)", () => {
  it.each(live)("%s", async (cli) => {
    const core = createCoreWithSessions({ host: "test", dataDir: tmp("ctx-live-data-"), home: tmp("ctx-live-home-"), sessions: { worktreeBase: tmp("ctx-live-wt-") } });
    const [a, b] = memoryPair();
    core.server.attach(a);
    const client = new RpcClient(b);
    const done: Array<() => void> = [];
    client.onNotification((method, p: any) => {
      if (method === "session.event" && p.event.type === "done") done.shift()?.();
    });
    const { session_id } = await client.call<{ session_id: string }>("session.create", { workspace: tmp("ctx-live-ws-"), mode: "ask" });
    const context = async () => (await client.call<{ ais: any[] }>("session.context", { session_id })).ais[0];
    const turn = async (text: string) => {
      const ended = new Promise<void>((r) => done.push(r));
      await client.call("session.prompt", { session_id, text, cli });
      await ended;
    };
    try {
      await turn("Reply with just: ok");
      const one = await context();
      console.log(cli, JSON.stringify(one));
      expect(one).toMatchObject({ cli, current: true, turn: 1, measured: true });
      expect(one.used).toBeGreaterThan(5000);
      expect(one.window).toBeGreaterThan(100_000);
      const filled = one.rows.filter((r: any) => r.kind === "used").reduce((n: number, r: any) => n + r.tokens, 0);
      expect(filled).toBe(one.used);
    } finally {
      await client.call("session.close", { session_id }).catch(() => {});
    }
  }, 120_000);
});
