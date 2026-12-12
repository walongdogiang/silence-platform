// T-101 end to end in the core: a chat's `gh pr create` links the PR it prints, `pr.list` subscribes the
// caller to `pr.changed`, a turn's end re-reads the chat's open PRs, deleting the chat unlinks it.
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { ClientEvent } from "../sessions/manager.js";
import type { PrInfo } from "./prs.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const URL = "https://github.com/acme/app/pull/7";

function setup() {
  let hooks: BackendHooks | null = null;
  let sent: () => void = () => {};
  const backend: Backend = {
    info: { id: "claude", version: "0", capabilities: {} as never },
    start: async (_o, h) => {
      hooks = h;
      return {
        send: async () => {
          h.emit({ type: "ready", backendSessionId: "b-1", model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
          sent();
        },
        interrupt: async () => {},
        close: async () => {},
      };
    },
  };
  const ghCalls: string[][] = [];
  let state = "OPEN";
  const core = createCoreWithSessions({
    host: "test",
    dataDir: tmp("prl-data-"),
    home: tmp("prl-home-"),
    gh: async (args) => {
      ghCalls.push(args);
      return JSON.stringify({ number: 7, title: "feat: badge", state, isDraft: false, mergeable: "MERGEABLE", statusCheckRollup: [], additions: 3, deletions: 1 });
    },
    sessions: { backends: { claude: backend }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("prl-claude-"), deleteBackend: async () => {} },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const changes: PrInfo[][] = [];
  const events: ClientEvent[] = [];
  client.onNotification((method, params) => {
    if (method === "pr.changed") changes.push((params as { prs: PrInfo[] }).prs);
    if (method === "session.event") events.push((params as { event: ClientEvent }).event);
  });
  const prompt = async (sid: string, text: string) => {
    const sending = new Promise<void>((r) => (sent = r));
    await client.call("session.prompt", { session_id: sid, text });
    await sending;
    return hooks!;
  };
  const until = async (pred: () => boolean) => {
    for (let i = 0; i < 200 && !pred(); i++) await new Promise((r) => setTimeout(r, 5));
    expect(pred()).toBe(true);
  };
  return { core, client, changes, events, ghCalls, prompt, until, setState: (s: string) => (state = s) };
}

describe("PRs linked to chats (T-101)", () => {
  it("links the URL gh pr create prints, re-reads at turn end, unlinks on delete", async () => {
    const t = setup();
    const ws = tmp("prl-ws-");
    const { session_id: sid } = await t.client.call<{ session_id: string }>("session.create", { workspace: ws });
    await expect(t.client.call("pr.list")).resolves.toEqual({ prs: [] });

    const h = await t.prompt(sid, "open the PR");
    h.emit({ type: "tool.start", callId: "v", name: "shell", args: { command: "gh pr view 3" } });
    h.emit({ type: "tool.end", callId: "v", ok: true, output: "https://github.com/acme/app/pull/3", untrusted: false });
    h.emit({ type: "tool.start", callId: "c", name: "shell", args: { command: "gh pr create --base main --body-file b.md" } });
    h.emit({ type: "tool.end", callId: "c", ok: true, output: `${URL}\n`, untrusted: false });
    await t.until(() => t.changes.some((l) => l[0]?.title === "feat: badge"));
    const listed = (await t.client.call<{ prs: PrInfo[] }>("pr.list")).prs;
    expect(listed).toEqual([expect.objectContaining({ url: URL, number: 7, repo: "acme/app", state: "open", sessions: [sid], additions: 3 })]);

    // The agent merges inside the turn; the turn's end reads it again.
    t.setState("MERGED");
    const before = t.ghCalls.length;
    h.emit({ type: "turn.end", stop: "interrupted", durationMs: 1 });
    await t.until(() => t.changes.at(-1)?.[0]?.state === "merged");
    expect(t.ghCalls.length).toBeGreaterThan(before);

    await t.client.call("session.delete", { session_ids: [sid] });
    await t.until(() => t.changes.at(-1)?.length === 0);
    expect((await t.client.call<{ prs: PrInfo[] }>("pr.list")).prs).toEqual([]);
    t.core.prs.stop();
  });
});
