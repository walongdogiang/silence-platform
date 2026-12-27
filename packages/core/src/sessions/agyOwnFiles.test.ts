// agy's own plan and the descriptions of the chat's core tools, through the whole core (T-255, T-262): no card in any
// permission mode or unattended; Ask, Plan and the user's rules still count; everything else in agy's folder, another
// chat and another CLI get nothing.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { AgyBackend, coreServerName, STRICT_CHECK_FILE } from "../backends/agy/index.js";
import type { AcpToolCall } from "../backends/shared/acp/protocol.js";
import { MCP_CALL, OPTIONS } from "../backends/agy/fixtures.testkit.js";
import { FakeServer } from "../backends/shared/fakeServer.testkit.js";
import { toToolCall } from "../backends/claude/toolMap.js";
import { fileChangeCalls } from "../backends/codex/toolMap.js";
import type { Backend, BackendHooks, Decision, ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { AuditLog } from "../store/audit.js";
import type { ClientEvent } from "./manager.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
type Ask = (t: AcpToolCall) => Promise<string>;

/** agy's file calls as 1.6.0 sends them. */
const file = (kind: string, name: string, p: string, extra: Record<string, unknown> = {}): AcpToolCall => ({
  toolCallId: `c-${Math.random()}`, kind, name, status: "pending", locations: [{ path: p }], rawInput: { Path: p, ...extra },
  ...(kind === "edit" ? { content: [{ type: "diff", path: p, newText: "x" }] } : {}),
});
const write = (p: string) => file("edit", "write_file", p, { Content: "# Plan\n", ArtifactMetadata: { UserFacing: true } });
const edit = (p: string) => file("edit", "edit_file", p, { Target: "a", Replacement: "b" });
const read = (p: string) => file("read", "read_file", p);

/** A chat with a fake agy: `turn` runs one prompt in which agy asks for `calls`; returns agy's answers and the cards shown (each refused). */
async function chat(create: Record<string, unknown> = {}, rules?: string, dataDir = tmp("own-data-")) {
  const home = tmp("own-home-");
  if (rules) writeFileSync(path.join(home, "permissions.yaml"), rules);
  const agyDir = path.join(dataDir, "agy");
  mkdirSync(agyDir, { recursive: true });
  writeFileSync(path.join(agyDir, STRICT_CHECK_FILE), JSON.stringify({ version: "1.6.0", ok: true }));
  let script: (ask: Ask) => Promise<void> = async () => {};
  let srv!: FakeServer;
  const loaded: string[] = [];
  const spawnFn = () => {
    srv = new FakeServer();
    srv.handlers.set("initialize", () => ({ protocolVersion: 1, agentInfo: { name: "agy", version: "1.6.0" }, agentCapabilities: { loadSession: true } }));
    srv.handlers.set("session/new", () => ({ sessionId: "conv-1" }));
    srv.handlers.set("session/prompt", async () => {
      await script(async (toolCall) => {
        const r = (await srv.request("session/request_permission", { sessionId: "conv-1", toolCall, options: OPTIONS })).result as { outcome: { optionId?: string; outcome: string } };
        return r.outcome.optionId ?? r.outcome.outcome;
      });
      return { stopReason: "cancelled" }; // no "5ilence refused these calls" prompt after it
    });
    srv.handlers.set("session/load", (p) => (loaded.push(String(p.sessionId)), {}));
    return srv.proc();
  };
  const core = createCoreWithSessions({
    host: "test", dataDir, home,
    sessions: { backends: { agy: new AgyBackend({ spawnFn, dataDir: agyDir }) }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("own-claude-") },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const events: ClientEvent[] = [];
  let done = () => {};
  let sid = "";
  client.onNotification((method, params) => {
    if (method !== "session.event") return;
    const ev = (params as { event: ClientEvent }).event;
    events.push(ev);
    if (ev.type === "permission") void client.call("session.permission", { session_id: sid, request_id: ev.request_id, decision: "deny" });
    if (ev.type === "done") done();
  });
  ({ session_id: sid } = await client.call<{ session_id: string }>("session.create", { workspace: tmp("own-ws-"), backend: "agy", ...create }));
  const turn = async (...calls: AcpToolCall[]) => {
    const from = events.length;
    const answers: string[] = [];
    script = async (ask) => {
      for (const c of calls) answers.push(await ask(c));
    };
    const ended = new Promise<void>((r) => (done = r));
    await client.call("session.prompt", { session_id: sid, text: "go", cli: "agy" });
    await ended;
    await core.sessions.settle();
    const mine = events.slice(from);
    return { answers, cards: mine.filter((e) => e.type === "permission").length, diffs: mine.filter((e) => e.type === "diff").length };
  };
  const cli = path.join(agyDir, "antigravity-cli");
  return { turn, sid, dataDir, cli, plan: path.join(cli, "brain", "conv-1", "implementation_plan.md"), tool: path.join(cli, "mcp", coreServerName(sid), "delegate.json"), audit: () => new AuditLog(dataDir).query(sid), kill: () => srv.exit(1), loaded: () => loaded };
}

const QUIET = { cards: 0, diffs: 0 };

describe("agy's own files through the core (T-255, T-262)", () => {
  for (const [name, create] of Object.entries({
    "Auto": {}, "Manual": { permission: "manual" }, "Accept edits": { permission: "accept_edits" }, "Auto, unattended": { unattended: true }, "Manual, unattended": { permission: "manual", unattended: true },
  })) {
    it(`${name}: the plan is saved and the tool description read without a card`, async () => {
      const t = await chat(create);
      expect(await t.turn(write(t.plan), edit(t.plan), read(t.tool))).toEqual({ answers: ["allow", "allow", "allow"], cards: 0, diffs: 1 });
      const decisions = (await t.audit()).filter((e) => e.kind === "decision");
      expect(decisions.map((d) => [d.tool, d.detail])).toMatchObject([["write", { codes: ["INTERNAL"], own_file: true, by: "policy" }], ["edit", { own_file: true }], ["read", { own_file: true }]]);
    });
  }

  it("the rest of agy's folder and of the core data is as before: writes are refused without a card, reads ask", async () => {
    const t = await chat();
    const closed = ["settings.json", "mcp/x/a.json", "skills/x/SKILL.md", "brain/conv-2/implementation_plan.md", "brain/conv-1/.system_generated/logs/transcript.jsonl"].map((p) => path.join(t.cli, p));
    closed.push(t.tool, path.join(t.dataDir, "audit.jsonl"), path.join(t.dataDir, "chats", t.sid, "chat.jsonl"), `${path.dirname(t.plan)}${path.sep}..${path.sep}..${path.sep}settings.json`);
    expect(await t.turn(...closed.map(write), ...closed.map(edit))).toEqual({ answers: Array(closed.length * 2).fill("deny"), ...QUIET });
    expect((await t.audit()).filter((e) => e.kind === "decision").every((d) => JSON.stringify(d.detail).includes("POLICY_TAMPER"))).toBe(true);
    const asks = [path.join(t.cli, "settings.json"), path.join(t.cli, "mcp", "silence_00000000", "delegate.json"), path.join(t.cli, "mcp", path.basename(path.dirname(t.tool)), "nope.json"), t.plan];
    expect(await t.turn(...asks.map(read))).toEqual({ answers: asks.map(() => "deny"), cards: asks.length, diffs: 0 });
  });

  it("a shell command, a delete and a move on the plan's folder are not covered", async () => {
    const t = await chat();
    const shell = { toolCallId: "s1", kind: "execute", name: "run_command", status: "pending", rawInput: { CommandLine: `Set-Content "${t.plan}" hi` } };
    const r = await t.turn(shell, file("delete", "delete_file", t.plan), file("move", "move_file", t.plan, { Destination: `${t.plan}.bak` }), MCP_CALL("other", "write_file", { Path: t.plan }));
    expect(r.answers).toEqual(["deny", "deny", "deny", "deny"]);
    expect(r.cards).toBe(1); // the foreign MCP call asks; the others are refused outright
  });

  for (const mode of ["ask", "plan"]) {
    it(`${mode}: reading the description is reading; writing the plan file is refused, as every write`, async () => {
      const t = await chat({ mode });
      expect(await t.turn(write(t.plan), read(t.tool))).toEqual({ answers: ["deny", "allow"], ...QUIET });
    });
  }

  it("the user's rules come first: deny refuses, ask asks", async () => {
    const t = await chat({}, "deny: [write_file]\nask: [read_file]\n");
    expect(await t.turn(write(t.plan), edit(t.plan), read(t.tool))).toEqual({ answers: ["deny", "allow", "deny"], cards: 1, diffs: 0 });
  });

  it("a chat reopened after a restart keeps both: the conversation and the server keep their names", async () => {
    const t = await chat();
    await t.turn(write(t.plan));
    t.kill();
    expect(await t.turn(write(t.plan), read(t.tool))).toEqual({ answers: ["allow", "allow"], cards: 0, diffs: 1 });
    expect(t.loaded()).toEqual(["conv-1"]);
  });

  it("core data inside the repo: saving the plan does not move the chat to a worktree", async () => {
    const repo = tmp("own-repo-");
    writeFileSync(path.join(repo, "a.txt"), "a\n");
    for (const a of [["init", "-q"], ["add", "a.txt"], ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"]]) execFileSync("git", a, { cwd: repo });
    const t = await chat({ workspace: repo }, undefined, path.join(repo, ".data"));
    expect(await t.turn(write(t.plan))).toEqual({ answers: ["allow"], cards: 0, diffs: 1 });
    expect(JSON.stringify(await t.audit())).not.toContain('"split":true');
  });

  for (const [cli, calls] of Object.entries({
    claude: (plan: string, tool: string) => [
      toToolCall({ toolName: "Write", input: { file_path: plan, content: "x", ownFile: true }, toolUseId: "w", cwd: "" }),
      toToolCall({ toolName: "Edit", input: { file_path: plan, old_string: "a", new_string: "b" }, toolUseId: "e", cwd: "" }),
      toToolCall({ toolName: "Read", input: { file_path: tool }, toolUseId: "r", cwd: "" }),
    ],
    codex: (plan: string, tool: string) => [...fileChangeCalls("f", [{ path: plan, diff: "x", kind: { type: "add" } }, { path: plan, diff: "x", kind: { type: "update" } }], ""), toToolCall({ toolName: "Read", input: { file_path: tool }, toolUseId: "r", cwd: "" })],
  })) {
    it(`${cli} gets nothing: writing agy's plan is refused, reading its files asks`, async () => {
      const dataDir = tmp("own-data-");
      const decisions: Decision[] = [];
      const cliDir = path.join(dataDir, "agy", "antigravity-cli");
      const backend: Backend = {
        info: fakeInfo(cli),
        start: async (_o, hooks: BackendHooks) => ({
          send: async () => {
            hooks.emit({ type: "ready", backendSessionId: "conv-1", model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
            void (async () => {
              for (const c of calls(path.join(cliDir, "brain", "conv-1", "implementation_plan.md"), path.join(cliDir, "mcp", "silence_00000000", "delegate.json")) as ToolCall[]) decisions.push(await hooks.decide(c));
              hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
            })();
          },
          interrupt: async () => {},
          close: async () => {},
        }),
      };
      const core = createCoreWithSessions({ host: "test", dataDir, home: tmp("own-home-"), sessions: { backends: { [cli]: backend }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("own-claude-") } });
      const [a, b] = memoryPair();
      core.server.attach(a);
      const client = new RpcClient(b);
      let done = () => {};
      let cards = 0;
      const ended = new Promise<void>((r) => (done = r));
      const { session_id: sid } = await client.call<{ session_id: string }>("session.create", { workspace: tmp("own-ws-"), backend: cli });
      client.onNotification((method, params) => {
        const ev = (params as { event: ClientEvent }).event;
        if (method !== "session.event") return;
        if (ev.type === "permission") void (cards++, client.call("session.permission", { session_id: sid, request_id: ev.request_id, decision: "deny" }));
        if (ev.type === "done") done();
      });
      await client.call("session.prompt", { session_id: sid, text: "go", cli });
      await ended;
      expect(decisions.map((d) => (d.action === "deny" ? /POLICY_TAMPER|declined/.exec(d.reason)?.[0] : d.action))).toEqual(["POLICY_TAMPER", "POLICY_TAMPER", "declined"]);
      expect(cards).toBe(1);
    });
  }
});
