// session.context on a core chat (T-032.4): empty-but-valid before the first turn, Claude's numbers after.
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const SNAP = { used: 20500, window: 200000, model: "m", parts: { system: 3200, rules: 800, tools: 12000, mcp_tools: 500, summarized: 0, conversation: 4000 } };

function run(contextUsage?: () => Promise<typeof SNAP>) {
  const hooks: BackendHooks[] = [];
  const fake: Backend = {
    info: { id: "fake", version: "0", capabilities: {} as never },
    start: async (_o, h) => {
      hooks.push(h);
      return { send: async () => {}, interrupt: async () => {}, close: async () => {}, ...(contextUsage ? { contextUsage } : {}) };
    },
  };
  const core = createCoreWithSessions({
    host: "test",
    dataDir: tmp("ctx-data-"),
    home: tmp("ctx-home-"),
    sessions: { backends: { claude: fake }, listExternal: async () => [], externalMessages: async () => [], snapshot: async () => null, worktreeBase: tmp("ctx-wt-"), newId: () => "c-1" },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  return { client: new RpcClient(b), hooks };
}

const EMPTY = { used: 0, window: 0, model: "", measured: false, parts: { system: 0, rules: 0, tools: 0, mcp_tools: 0, summarized: 0, conversation: 0 } };

describe("session.context", () => {
  it("is empty but valid before the first turn", async () => {
    const t = run(async () => {
      throw new Error("must not be asked before a turn");
    });
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("ctx-ws-") });
    expect(await t.client.call("session.context", { session_id })).toEqual(EMPTY);
  });

  it("returns Claude's numbers, measured, once the chat has a turn", async () => {
    const t = run(async () => SNAP);
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("ctx-ws-") });
    await t.client.call("session.prompt", { session_id, text: "hi" });
    expect(await t.client.call("session.context", { session_id })).toEqual({ ...SNAP, measured: true });
  });

  it("falls back to empty when Claude cannot answer, and rejects unknown sessions", async () => {
    const t = run(async () => {
      throw new Error("boom");
    });
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: tmp("ctx-ws-") });
    await t.client.call("session.prompt", { session_id, text: "hi" });
    expect(await t.client.call("session.context", { session_id })).toEqual(EMPTY);
    await expect(t.client.call("session.context", { session_id: "nope" })).rejects.toThrow(/unknown session/);
  });
});
