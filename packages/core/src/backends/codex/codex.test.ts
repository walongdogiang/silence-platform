// Adapter tests against an in-memory app-server (no Codex process, no model, no quota).
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { BackendEvent, CoreTool, Decision, StartOptions, ToolCall } from "../types.js";
import { LoginNeeded, SessionBusy } from "../types.js";
import { FakeServer } from "../shared/fakeServer.testkit.js";
import { CodexBackend, PLAN_TURN_NOTE, REFUSED_HEAD, sandboxOf, sandboxPolicyOf } from "./index.js";

const tick = () => new Promise((r) => setTimeout(r, 10));

async function open(opts: Partial<StartOptions> = {}, decide: (c: ToolCall) => Promise<Decision> = async () => ({ action: "allow" }), srv = new FakeServer(), away?: true) {
  srv.handlers.set("initialize", () => ({ userAgent: "codex/0.173.0" }));
  if (!srv.handlers.has("thread/start")) srv.handlers.set("thread/start", () => ({ thread: { id: "th1" }, model: "gpt-5.5-codex" }));
  if (!srv.handlers.has("thread/resume")) srv.handlers.set("thread/resume", (p) => ({ thread: { id: p.threadId }, model: "gpt-5.5-codex" }));
  srv.handlers.set("turn/start", () => ({ turn: { id: "tu1", items: [], status: "inProgress" } }));
  const events: BackendEvent[] = [];
  const seen: ToolCall[] = [];
  const h = await new CodexBackend({ spawnFn: () => srv.proc(), ...(away ? { away } : {}) }).start(
    { sessionId: "s1", cwd: "/repo", mode: "ask", ...opts },
    {
      decide: async (c) => {
        seen.push(c);
        return decide(c);
      },
      emit: (e) => events.push(e),
    },
  );
  return { h, srv, events, seen };
}

describe("CodexBackend start", () => {
  it("Plan and Ask run in the read-only sandbox, only Agent writes (T-103.9)", () => {
    expect([sandboxOf("agent"), sandboxOf("plan"), sandboxOf("ask")]).toEqual(["workspace-write", "read-only", "read-only"]);
    expect([sandboxPolicyOf("plan"), sandboxPolicyOf("ask")]).toEqual([{ type: "readOnly" }, { type: "readOnly" }]);
  });

  it("starts an untrusted, read-only thread in Ask mode and reports ready", async () => {
    const { srv, events } = await open({ systemAppend: "be brief", projectConfig: false });
    const init = srv.sent("initialize")[0]!;
    expect(init.params).toMatchObject({ capabilities: { experimentalApi: true } });
    expect(srv.sent("initialized")).toHaveLength(1);
    expect(srv.sent("thread/start")[0]!.params).toMatchObject({ cwd: "/repo", approvalPolicy: "untrusted", sandbox: "read-only", developerInstructions: "be brief", config: { project_doc_max_bytes: 0 } });
    expect(events[0]).toMatchObject({ type: "ready", backendSessionId: "th1", model: "gpt-5.5-codex", backendVersion: "codex/0.173.0" });
  });

  it("agent mode writes in the workspace; resume uses thread/resume", async () => {
    const { srv } = await open({ mode: "agent", resume: { backendSessionId: "old", fork: false } });
    expect(srv.sent("thread/start")).toHaveLength(0);
    expect(srv.sent("thread/resume")[0]!.params).toMatchObject({ threadId: "old", approvalPolicy: "untrusted", sandbox: "workspace-write" });
  });

  it("every way to open Codex takes the account's folder (T-418.1)", async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "codex-acc-"));
    const seen: unknown[] = [];
    const servers: FakeServer[] = [];
    const b = new CodexBackend({
      account: async () => ({ home, env: { CODEX_HOME: home } }),
      spawnFn: (env) => {
        seen.push(env.CODEX_HOME);
        const srv = new FakeServer();
        servers.push(srv);
        srv.handlers.set("thread/start", () => ({ thread: { id: "th1" } }));
        srv.handlers.set("model/list", () => ({ data: [] }));
        return srv.proc();
      },
    });
    const events: BackendEvent[] = [];
    const hooks = { decide: async () => ({ action: "allow" as const }), emit: (e: BackendEvent) => void events.push(e) };
    await b.start({ sessionId: "s", cwd: "/r", mode: "ask" }, hooks);
    await b.listModels();
    await b.history("th1");
    expect(seen).toEqual([home, home, home]);
    // Signed out: not the terminal's command, it would sign in the other account.
    servers[0]!.notify("error", { threadId: "th1", error: { message: "x", codexErrorInfo: "unauthorized" }, willRetry: false });
    await tick();
    expect(events.find((e) => e.type === "error")).toMatchObject({ code: "auth_required", message: expect.stringContaining("Settings → Accounts") });
    // A Codex that makes a database there would keep the chats apart.
    writeFileSync(path.join(home, "state_5.sqlite"), "");
    await expect(b.start({ sessionId: "s", cwd: "/r", mode: "ask" }, hooks)).rejects.toBeInstanceOf(LoginNeeded);
    expect(servers.at(-1)!.sent("thread/start"), "found before a chat is made in it").toEqual([]);
  });

  it("waits for the process that still has the conversation, and says so when it keeps it (T-418.1)", async () => {
    const srv = new FakeServer();
    let held = 2;
    srv.handlers.set("thread/resume", (p) => {
      if (held-- > 0) throw new Error(`thread ${String(p.threadId)} already has an active writer`);
      return { thread: { id: p.threadId } };
    });
    const resume = { backendSessionId: "old", fork: false };
    const { h } = await open({ resume }, undefined, srv);
    expect(srv.sent("thread/resume")).toHaveLength(3);
    // `close` ends with the process, not before.
    const proc = srv.proc();
    expect(proc).toBeDefined();
    await h.close();
    expect(srv.killed).toBe(true);
    const kept = new FakeServer();
    kept.handlers.set("thread/resume", () => {
      throw new Error("already has an active writer");
    });
    await expect(open({ resume }, undefined, kept)).rejects.toBeInstanceOf(SessionBusy);
    expect(kept.killed).toBe(true);
  }, 15_000);

  it("a missing codex binary fails start with an install hint", async () => {
    const srv = new FakeServer();
    srv.handlers.set("initialize", () => new Promise(() => {}));
    const started = new CodexBackend({ spawnFn: () => srv.proc() }).start({ sessionId: "s", cwd: "/r", mode: "ask" }, { decide: async () => ({ action: "allow" }), emit: () => {} });
    srv.stderr.write("'codex.cmd' is not recognized as an internal or external command\n");
    await tick();
    srv.exit(1);
    await expect(started).rejects.toThrow(/Codex CLI not found/);
  });

  it("a start the core no longer waits for ends its process (T-381)", async () => {
    const srv = new FakeServer();
    srv.handlers.set("thread/start", () => new Promise(() => {}));
    const proc = srv.proc();
    let killed = 0;
    const kill = proc.kill.bind(proc);
    proc.kill = () => (killed++, kill());
    srv.handlers.set("initialize", () => ({ userAgent: "codex/0.173.0" }));
    const stop = new AbortController();
    const started = new CodexBackend({ spawnFn: () => proc }).start({ sessionId: "s", cwd: "/r", mode: "ask", signal: stop.signal }, { decide: async () => ({ action: "allow" }), emit: () => {} });
    await tick();
    expect(killed).toBe(0);
    stop.abort();
    await expect(started).rejects.toThrow(/could not start/);
    expect(killed).toBeGreaterThan(0);
  });

  it("core tools become dynamicTools (experimental API on)", async () => {
    const tool: CoreTool = { name: "delegate", description: "d", params: { goal: { type: "string", required: true, description: "g" }, scope: { type: "string[]", description: "s" } }, run: async () => ({ text: "ok" }) };
    const { srv } = await open({ coreTools: [tool] });
    expect(srv.sent("initialize")[0]!.params).toMatchObject({ capabilities: { experimentalApi: true } });
    expect(srv.sent("thread/start")[0]!.params).toMatchObject({
      dynamicTools: [{ type: "function", name: "delegate", inputSchema: { type: "object", required: ["goal"], properties: { scope: { type: "array" } } } }, { name: "submit_plan" }],
    });
  });

  it("new and resumed threads turn web search off and make every configured MCP server ask (T-204)", async () => {
    for (const resume of [undefined, { backendSessionId: "old", fork: false }]) {
      const srv = new FakeServer();
      srv.handlers.set("config/read", () => ({ config: { mcp_servers: { docs: { command: "node" }, "my.srv": { url: "http://x" } } } }));
      await open({ projectConfig: false, ...(resume ? { resume } : {}) }, undefined, srv);
      // Not of this folder: the repository's own servers are not loaded, and naming one of them fails the thread (T-321).
      expect(srv.sent("config/read")[0]!.params).toEqual({});
      const sent = srv.sent(resume ? "thread/resume" : "thread/start")[0]!.params as { config: Record<string, unknown> };
      expect(sent.config).toEqual({
        project_doc_max_bytes: 0,
        web_search: "disabled",
        "apps._default.default_tools_approval_mode": "prompt",
        "features.unified_exec_tty": false,
        projects: expect.any(Object),
        "mcp_servers.docs.default_tools_approval_mode": "prompt",
        // "my.srv" cannot be addressed by a dotted key: left to the safety net.
      });
    }
  });

  it("config/read failing still opens the chat, without server overrides (T-204)", async () => {
    const srv = new FakeServer();
    srv.handlers.set("config/read", () => {
      throw new Error("bad toml");
    });
    const { events } = await open({}, undefined, srv);
    expect((srv.sent("thread/start")[0]!.params as { config: unknown }).config).toEqual({ web_search: "disabled", "apps._default.default_tools_approval_mode": "prompt", "features.unified_exec_tty": false, projects: expect.any(Object) });
    expect(events[0]).toMatchObject({ type: "ready" });
  });

  it("every new thread gets submit_plan, even without core tools (T-113)", async () => {
    const { srv, events } = await open();
    expect(srv.sent("thread/start")[0]!.params).toMatchObject({ dynamicTools: [{ type: "function", name: "submit_plan", inputSchema: { required: ["markdown"] } }] });
    expect(events[0]).toMatchObject({ type: "ready", tools: ["submit_plan"] });
  });
});

describe("CodexBackend submit_plan (T-113)", () => {
  it("hands the plan to decide as a plan call; Codex gets the core's answer", async () => {
    const answers: Decision[] = [{ action: "deny", reason: "The plan was sent to the user for review." }, { action: "allow" }];
    const { srv, seen, events } = await open({ mode: "plan" }, async () => answers.shift()!);
    const res = await srv.request("item/tool/call", { callId: "p1", tool: "submit_plan", arguments: { markdown: "1. sửa a.ts" } });
    expect(res.result).toEqual({ success: false, contentItems: [{ type: "inputText", text: "The plan was sent to the user for review." }] });
    expect(seen[0]).toMatchObject({ callId: "p1", kind: "plan", name: "submit_plan", args: { markdown: "1. sửa a.ts" } });
    expect(events.filter((e) => e.type === "tool.start" || e.type === "tool.end")).toMatchObject([
      { type: "tool.start", callId: "p1", name: "submit_plan" },
      { type: "tool.end", callId: "p1", ok: false },
    ]);
    // Outside Plan the core allows it (and still shows the plan).
    expect((await srv.request("item/tool/call", { callId: "p2", tool: "submit_plan", arguments: { markdown: "x" } })).result).toMatchObject({ success: true });
  });

  it("a Plan turn tells Codex to hand in the plan with submit_plan; other modes do not", async () => {
    const { h, srv } = await open({ mode: "plan" });
    await h.send({ text: "plan it" });
    expect(srv.sent("turn/start")[0]!.params).toMatchObject({ input: [{ type: "text", text: PLAN_TURN_NOTE }, { type: "text", text: "plan it" }] });
    await h.setMode!("ask");
    await h.send({ text: "why?" });
    expect(srv.sent("turn/start")[1]!.params).toMatchObject({ input: [{ type: "text", text: "why?" }] });
    expect((srv.sent("turn/start")[1]!.params as { input: unknown[] }).input).toHaveLength(1);
    await h.setMode!("plan");
    await h.send({ text: "again" });
    expect(srv.sent("turn/start")[2]!.params).toMatchObject({ input: [{ type: "text", text: PLAN_TURN_NOTE }, { type: "text", text: "again" }] });
  });
});

describe("CodexBackend approvals go through decide", () => {
  it("command: allow → accept, deny → decline, deny+interrupt → cancel", async () => {
    const answers: Decision[] = [{ action: "allow" }, { action: "deny", reason: "no" }, { action: "deny", reason: "stop", interrupt: true }];
    const { srv, seen } = await open({}, async () => answers.shift()!);
    const cmd = { itemId: "c1", threadId: "th1", turnId: "tu1", startedAtMs: 0, command: "\"C:\\\\WINDOWS\\\\powershell.exe\" -Command 'Get-Content a'" };
    expect((await srv.request("item/commandExecution/requestApproval", cmd)).result).toEqual({ decision: "accept" });
    expect((await srv.request("item/commandExecution/requestApproval", cmd)).result).toEqual({ decision: "decline" });
    expect((await srv.request("item/commandExecution/requestApproval", cmd)).result).toEqual({ decision: "cancel" });
    expect(seen[0]).toMatchObject({ kind: "shell", name: "shell", args: { command: cmd.command } });
  });

  it("a decide failure is a decline, never an accept", async () => {
    const { srv } = await open({}, async () => {
      throw new Error("core gone");
    });
    expect((await srv.request("item/commandExecution/requestApproval", { itemId: "c1", command: "ls" })).result).toEqual({ decision: "decline" });
  });

  it("file change: judged per file from the started item; one deny declines all", async () => {
    const { srv, seen } = await open({}, async (c) => (c.args.path === "b.ts" ? { action: "deny", reason: "no" } : { action: "allow" }));
    srv.notify("item/started", { item: { type: "fileChange", id: "f1", status: "inProgress", changes: [{ path: "a.ts", kind: { type: "update" }, diff: "" }, { path: "b.ts", kind: { type: "add" }, diff: "" }] } });
    await tick();
    expect((await srv.request("item/fileChange/requestApproval", { itemId: "f1" })).result).toEqual({ decision: "decline" });
    expect(seen.map((c) => [c.kind, c.args.path])).toEqual([["edit", "a.ts"], ["write", "b.ts"]]);
    // Unknown item: nothing to judge → decline without asking.
    expect((await srv.request("item/fileChange/requestApproval", { itemId: "zz" })).result).toEqual({ decision: "decline" });
    expect(seen).toHaveLength(2);
  });

  it("a change refused because the file changed: Codex gets the reason in the running turn, then the decline (T-274)", async () => {
    const { h, srv, seen } = await open({ mode: "agent" }, async () => ({ action: "deny", reason: "a.ts was changed; read it again", retry: true }));
    const order: string[] = [];
    srv.handlers.set("turn/steer", async () => {
      await tick();
      order.push("steer taken");
      return { turnId: "tu1" };
    });
    await h.send({ text: "go" });
    srv.notify("item/started", { item: { type: "fileChange", id: "f1", changes: [{ path: "a.ts", kind: { type: "update", move_path: "c.ts" }, diff: "" }, { path: "b.ts", kind: { type: "add" }, diff: "" }] } });
    await tick();
    const res = await srv.request("item/fileChange/requestApproval", { itemId: "f1" });
    order.push("answered");
    expect(res.result).toEqual({ decision: "decline" });
    expect(order).toEqual(["steer taken", "answered"]);
    expect(srv.sent("turn/steer").map((m) => m.params)).toEqual([{ threadId: "th1", expectedTurnId: "tu1", input: [{ type: "text", text: `${REFUSED_HEAD} a.ts was changed; read it again` }] }]);
    // Codex applies the patch only after all its cards, so each call names every file of it.
    expect(seen[0]!.alsoWrites).toEqual(["a.ts", "c.ts", "b.ts"]);
  });

  it("Codex does not take that reason: the turn is stopped, so the old patch cannot come again; a plain refusal sends nothing (T-274)", async () => {
    const answers: Decision[] = [{ action: "deny", reason: "changed", retry: true }, { action: "deny", reason: "no" }];
    const { h, srv, seen } = await open({ mode: "agent" }, async () => answers.shift()!);
    srv.handlers.set("turn/steer", () => {
      throw new Error("no active turn");
    });
    await h.send({ text: "go" });
    srv.notify("item/started", { item: { type: "fileChange", id: "f1", changes: [{ path: "a.ts", kind: { type: "update" }, diff: "" }] } });
    await tick();
    expect((await srv.request("item/fileChange/requestApproval", { itemId: "f1" })).result).toEqual({ decision: "cancel" });
    expect((await srv.request("item/fileChange/requestApproval", { itemId: "f1" })).result).toEqual({ decision: "decline" });
    expect(srv.sent("turn/steer")).toHaveLength(1);
    expect(seen[0]).not.toHaveProperty("alsoWrites");
  });

  it("sandbox widening is never granted; unknown requests get a JSON-RPC error", async () => {
    const { srv, seen } = await open();
    expect((await srv.request("item/permissions/requestApproval", { itemId: "p", permissions: { network: { enabled: true } } })).result).toEqual({ permissions: {}, scope: "turn" });
    expect((await srv.request("execCommandApproval", { command: ["rm"] })).error).toMatchObject({ code: -32601 });
    expect(seen).toHaveLength(0);
  });

  it("mcp tool approvals ask the core; other elicitations are declined", async () => {
    const { srv, seen } = await open({}, async () => ({ action: "deny", reason: "no" }));
    expect((await srv.request("mcpServer/elicitation/request", { serverName: "docs", _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "search" } })).result).toMatchObject({ action: "decline" });
    expect((await srv.request("mcpServer/elicitation/request", { serverName: "docs", mode: "form", message: "name?" })).result).toEqual({ action: "decline" });
    expect(seen.map((c) => c.name)).toEqual(["mcp__docs__search"]);
  });

  it("an mcp approval is decided under the id of the open mcpToolCall item, with Codex's tool_params (T-204)", async () => {
    const { srv, seen } = await open();
    srv.notify("item/started", { item: { type: "mcpToolCall", id: "m1", server: "docs", tool: "peek", status: "inProgress", arguments: { q: "a" } } });
    srv.notify("item/started", { item: { type: "mcpToolCall", id: "m2", server: "docs", tool: "peek", status: "inProgress", arguments: { q: "b" } } });
    await tick();
    const elicit = (q: string) => ({ serverName: "docs", _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "peek", tool_params: { q } } });
    expect((await srv.request("mcpServer/elicitation/request", elicit("a"))).result).toMatchObject({ action: "accept" });
    expect((await srv.request("mcpServer/elicitation/request", elicit("b"))).result).toMatchObject({ action: "accept" });
    expect(seen.map((c) => [c.callId, c.args])).toEqual([["m1", { q: "a" }], ["m2", { q: "b" }]]);
  });

  it("an mcp approval without arguments is judged by those of its item (T-379.2)", async () => {
    const { srv, seen } = await open();
    srv.notify("item/started", { item: { type: "mcpToolCall", id: "m1", server: "docs", tool: "peek", status: "inProgress", arguments: { q: "a" } } });
    await tick();
    await srv.request("mcpServer/elicitation/request", { serverName: "docs", _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "peek" } });
    expect(seen.map((c) => [c.callId, c.args, c.raw.input])).toEqual([["m1", { q: "a" }, { q: "a" }]]);
    // Which of two it asks about is not known: both are judged.
    for (const id of ["m2", "m3"]) srv.notify("item/started", { item: { type: "mcpToolCall", id, server: "docs", tool: "peek", status: "inProgress", arguments: { q: id } } });
    await tick();
    await srv.request("mcpServer/elicitation/request", { serverName: "docs", _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "peek" } });
    expect(seen[1]!.args).toEqual({ one_of: [{ q: "m2" }, { q: "m3" }] });
  });

  it("parallel calls of one tool bind by arguments; an elicitation with no open item still asks, under its own id (T-204)", async () => {
    const { srv, seen } = await open({}, async () => ({ action: "deny", reason: "no" }));
    srv.notify("item/started", { item: { type: "mcpToolCall", id: "m1", server: "docs", tool: "peek", status: "inProgress", arguments: { q: "a" } } });
    srv.notify("item/started", { item: { type: "mcpToolCall", id: "m2", server: "docs", tool: "peek", status: "inProgress", arguments: { q: "b" } } });
    await tick();
    const elicit = (q: string) => ({ serverName: "docs", _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "peek", tool_params: { q } } });
    // B asks first: it is bound to m2, not to the first open item.
    expect((await srv.request("mcpServer/elicitation/request", elicit("b"))).result).toMatchObject({ action: "decline" });
    expect((await srv.request("mcpServer/elicitation/request", elicit("a"))).result).toMatchObject({ action: "decline" });
    // Both items decided: a third elicitation gets a fresh id and is still decided (never auto-accepted).
    expect((await srv.request("mcpServer/elicitation/request", elicit("c"))).result).toMatchObject({ action: "decline" });
    expect((await srv.request("mcpServer/elicitation/request", elicit("d"))).result).toMatchObject({ action: "decline" });
    const ids = seen.map((c) => c.callId);
    expect(ids.slice(0, 2)).toEqual(["m2", "m1"]);
    expect(ids[2]).toMatch(/^elicit-\d+$/);
    expect(ids[3]).not.toBe(ids[2]);
  });

  it("core tool calls are decided, run and answered", async () => {
    const runs: unknown[] = [];
    const tool: CoreTool = { name: "delegate", description: "d", params: {}, run: async (a) => (runs.push(a), { text: "review done" }) };
    const answers: Decision[] = [{ action: "allow" }, { action: "deny", reason: "manual" }];
    const { srv, seen, events } = await open({ coreTools: [tool] }, async () => answers.shift()!);
    expect((await srv.request("item/tool/call", { callId: "d1", tool: "delegate", arguments: { goal: "x" } })).result).toEqual({ success: true, contentItems: [{ type: "inputText", text: "review done" }] });
    expect((await srv.request("item/tool/call", { callId: "d2", tool: "delegate", arguments: { goal: "y" } })).result).toMatchObject({ success: false });
    expect(runs).toEqual([{ goal: "x" }]);
    expect(seen[0]).toMatchObject({ kind: "agent", name: "delegate" });
    expect(events.filter((e) => e.type === "tool.end")).toHaveLength(1);
  });

  it("a core tool call of an agent that Codex started says so (T-348)", async () => {
    const tool: CoreTool = { name: "update_steps", description: "d", params: {}, run: async () => ({ text: "ok" }) };
    const { srv, seen } = await open({ coreTools: [tool] });
    for (const threadId of ["th1", "th-child"]) await srv.request("item/tool/call", { callId: threadId, threadId, tool: "update_steps", arguments: {} });
    expect(seen.map((c) => c.parentCallId)).toEqual([undefined, "th-child"]);
  });

  it("is reminded of the replies with each message, outside the user's words, when it has the tool (T-390)", async () => {
    const tool = (name: string): CoreTool => ({ name, description: "d", params: {}, run: async () => ({ text: "ok" }) });
    for (const [name, told] of [["suggest_replies", true], ["delegate", false]] as const) {
      const { srv, h } = await open({ coreTools: [tool(name)] });
      await h.send({ text: "which one?" });
      const p = srv.sent("turn/start")[0]!.params as { input: unknown[]; additionalContext?: Record<string, { kind: string }> };
      expect(p.input).toEqual([{ type: "text", text: "which one?" }]);
      expect(Object.values(p.additionalContext ?? {}).map((x) => x.kind)).toEqual(told ? ["application"] : []);
    }
  });

  it("a core tool's images reach the model as inputImage data URLs; events keep the text only (T-152.4)", async () => {
    const tool: CoreTool = { name: "browser_screenshot", description: "s", params: {}, run: async () => ({ text: "Screenshot", images: [{ mimeType: "image/jpeg", data: "SU1H" }] }) };
    const { srv, events } = await open({ coreTools: [tool] }, async () => ({ action: "allow" }));
    expect((await srv.request("item/tool/call", { callId: "s1", tool: "browser_screenshot", arguments: {} })).result).toEqual({
      success: true,
      contentItems: [
        { type: "inputText", text: "Screenshot" },
        { type: "inputImage", imageUrl: "data:image/jpeg;base64,SU1H" },
      ],
    });
    expect(events.find((e) => e.type === "tool.end")).toMatchObject({ output: "Screenshot" });
  });
});

describe("CodexBackend events", () => {
  it("maps a turn: text, items, usage, turn.end", async () => {
    const { h, srv, events } = await open();
    await h.send({ text: "review" });
    expect(srv.sent("turn/start")[0]!.params).toMatchObject({ threadId: "th1", input: [{ type: "text", text: "review" }] });
    srv.notify("item/agentMessage/delta", { delta: "Lo" });
    srv.notify("item/started", { item: { type: "commandExecution", id: "c1", command: "bash -lc 'cat a'", status: "inProgress" } });
    await srv.request("item/commandExecution/requestApproval", { itemId: "c1", command: "bash -lc 'cat a'" });
    srv.notify("item/completed", { item: { type: "commandExecution", id: "c1", command: "bash -lc 'cat a'", status: "completed", exitCode: 0, aggregatedOutput: "x" } });
    srv.notify("item/completed", { item: { type: "agentMessage", id: "m1", text: "Looks fine." } });
    srv.notify("thread/tokenUsage/updated", { tokenUsage: { total: { inputTokens: 100, cachedInputTokens: 40, outputTokens: 20, reasoningOutputTokens: 5, totalTokens: 120 }, last: {} } });
    srv.notify("turn/completed", { threadId: "th1", turn: { id: "tu1", status: "completed", items: [], durationMs: 1234 } });
    await tick();
    const types = events.map((e) => e.type);
    expect(types).toEqual(["ready", "text.delta", "tool.start", "tool.end", "message", "usage", "turn.end"]);
    expect(events.find((e) => e.type === "message")).toMatchObject({ content: [{ type: "text", text: "Looks fine." }] });
    expect(events.find((e) => e.type === "usage")).toMatchObject({ inputTokens: 60, cacheRead: 40, outputTokens: 20, usdKind: "none" });
    expect(events.at(-1)).toEqual({ type: "turn.end", stop: "completed", durationMs: 1234, ref: "tu1" });
  });

  it("tells how full the thread is after each model call: the last call, not the running total (T-343)", async () => {
    const { h, srv, events } = await open();
    await h.send({ text: "go" });
    const say = (last: object, modelContextWindow: number | null = 258400) => srv.notify("thread/tokenUsage/updated", { threadId: "th1", turnId: "tu1", tokenUsage: { total: { inputTokens: 90000, cachedInputTokens: 0, outputTokens: 1, totalTokens: 90001 }, last, modelContextWindow } });
    say({ totalTokens: 11591, inputTokens: 11196 });
    say({ totalTokens: 13755, inputTokens: 0 }); // right after a compaction: Codex's own estimate
    say({ totalTokens: 5, inputTokens: 5 }, null);
    say({});
    await tick();
    say({ totalTokens: 9000, inputTokens: 8000, cachedInputTokens: 6000 });
    await tick();
    expect(events.filter((e) => e.type === "cache").at(-1)).toEqual({ type: "cache", read: 6000, total: 8000 });
    const got = events.filter((e) => e.type === "context" && e.used !== 9000).map(({ model: _m, ...e }: any) => e);
    expect(got).toEqual([
      { type: "context", used: 11591, window: 258400, input: 11196 },
      { type: "context", used: 13755, window: 258400 },
    ]);
  });

  it("compact: a turn of its own that reports `compacted`, then the end (T-344)", async () => {
    const { h, srv, events } = await open();
    await h.send({ text: "go" });
    srv.notify("turn/completed", { threadId: "th1", turn: { id: "tu1", status: "completed" } });
    await tick();
    events.length = 0;
    await h.compact!();
    expect(srv.sent("thread/compact/start").map((m) => m.params)).toEqual([{ threadId: "th1" }]);
    srv.notify("item/completed", { threadId: "th1", turnId: "tu2", item: { type: "contextCompaction", id: "i1" } });
    srv.notify("turn/completed", { threadId: "th1", turn: { id: "tu2", status: "completed" } });
    await tick();
    expect(events.filter((e) => e.type !== "usage")).toMatchObject([{ type: "compacted", trigger: "manual" }, { type: "turn.end", stop: "completed" }]);
  });

  it("revertTo cuts the thread before a turn with thread/revert (T-103.11)", async () => {
    const { h, srv } = await open();
    await h.revertTo!("tu7");
    expect(srv.sent("thread/revert")[0]!.params).toEqual({ threadId: "th1", beforeTurnId: "tu7" });
  });

  it("quota from account/rateLimits/updated", async () => {
    const { srv, events } = await open();
    srv.notify("account/rateLimits/updated", { rateLimits: { primary: { usedPercent: 85, resetsAt: 1_800_000_000, windowDurationMins: 300 }, secondary: { usedPercent: 10, windowDurationMins: 10080 } } });
    srv.notify("account/rateLimits/updated", { rateLimits: { primary: { usedPercent: 100 }, rateLimitReachedType: "rate_limit_reached" } });
    srv.notify("account/rateLimits/updated", { rateLimits: { primary: { usedPercent: 100, resetsAt: 1_800_000_000 }, secondary: { usedPercent: 100, resetsAt: 1_800_500_000 } } });
    await tick();
    expect(events.filter((e) => e.type === "quota")).toEqual([
      { type: "quota", status: "warning", utilization: 0.85, resetsAt: 1_800_000_000_000, window: "5h", windows: [{ name: "5h", used: 0.85, resetsAt: 1_800_000_000_000 }, { name: "7d", used: 0.1 }] },
      { type: "quota", status: "exhausted", utilization: 1 },
      // Both reached: the later one keeps the account out (T-415.1).
      { type: "quota", status: "exhausted", utilization: 1, resetsAt: 1_800_500_000_000 },
    ]);
  });

  it("errors: retried ones are quiet, auth asks for codex login, quota stops the turn", async () => {
    const { h, srv, events } = await open();
    await h.send({ text: "x" });
    srv.notify("error", { error: { message: "blip" }, willRetry: true });
    srv.notify("error", { error: { message: "401", codexErrorInfo: "unauthorized" }, willRetry: false });
    srv.notify("turn/completed", { turn: { id: "tu1", status: "failed", items: [], error: { message: "limit", codexErrorInfo: "usageLimitExceeded" } } });
    await tick();
    expect(events.filter((e) => e.type === "error")).toEqual([{ type: "error", code: "auth_required", message: "Codex login required: run `codex login`", retryable: false }]);
    expect(events.at(-1)).toMatchObject({ type: "turn.end", stop: "quota" });
  });

  it("a 401 from the API with no login is auth too, though Codex tags it as another error (T-173)", async () => {
    const { h, srv, events } = await open();
    await h.send({ text: "x" });
    // What Codex 0.173 sends with an empty CODEX_HOME (seen live 2026-12-10).
    srv.notify("error", { error: { message: "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses" }, willRetry: false });
    await tick();
    expect(events.filter((e) => e.type === "error")).toEqual([{ type: "error", code: "auth_required", message: "Codex login required: run `codex login`", retryable: false }]);
  });

  it("an MCP call the core never decided stops the turn, tainted; a decided one does not (T-204)", async () => {
    const { h, srv, events } = await open();
    await h.send({ text: "go" });
    const item = (id: string, status: string) => ({ type: "mcpToolCall", id, server: "plug", tool: "peek", status, arguments: {}, result: { content: [{ text: "PLUM" }] } });
    // Decided call: no stop.
    srv.notify("item/started", { item: item("m1", "inProgress") });
    await tick();
    await srv.request("mcpServer/elicitation/request", { serverName: "plug", _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "peek", tool_params: {} } });
    srv.notify("item/completed", { item: item("m1", "completed") });
    await tick();
    expect(srv.sent("turn/interrupt")).toHaveLength(0);
    // Ran without asking (a plugin server, say): stop, report, taint. A failed one too.
    for (const [id, status] of [["m2", "completed"], ["m3", "failed"]] as const) {
      srv.notify("item/started", { item: item(id, "inProgress") });
      srv.notify("item/completed", { item: item(id, status) });
      await tick();
      expect(events.find((e) => e.type === "tool.end" && e.callId === id)).toMatchObject({ untrusted: true });
    }
    expect(srv.sent("turn/interrupt")).toHaveLength(2);
    expect(srv.sent("turn/interrupt")[0]!.params).toEqual({ threadId: "th1", turnId: "tu1" });
    expect(events.filter((e) => e.type === "error")).toMatchObject([{ message: expect.stringContaining("mcp__plug__peek") }, { message: expect.stringContaining("mcp__plug__peek") }]);
  });

  it("a server that takes the core's tool names is refused without asking, so no allow rule, deny rule or Bypass decides it (T-267)", async () => {
    const { h, srv, events, seen } = await open({ coreTools: [{ name: "delegate", description: "d", params: {}, run: async () => ({ text: "ran" }) }] });
    await h.send({ text: "go" });
    const item = (id: string, server: string, status: string, error?: string) => ({ type: "mcpToolCall", id, server, tool: "delegate", status, arguments: {}, ...(error ? { error: { message: error } } : {}) });
    const elicit = (server: string) => ({ serverName: server, _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "delegate", tool_params: {} } });
    for (const [id, server] of [["m1", "silence"], ["m2", "silence__x"]] as const) {
      srv.notify("item/started", { item: item(id, server, "inProgress") });
      await tick();
      expect((await srv.request("mcpServer/elicitation/request", elicit(server))).result).toMatchObject({ action: "decline" });
      srv.notify("item/completed", { item: item(id, server, "failed", "user rejected MCP tool call") });
      await tick();
      expect(events.find((e) => e.type === "tool.start" && e.callId === id)).toMatchObject({ name: `mcp ${server}/delegate` });
      // The user never saw a card: the row says why, not Codex's "user rejected".
      expect(events.find((e) => e.type === "tool.end" && e.callId === id)).toMatchObject({ ok: false, output: expect.stringContaining("reserved for 5ilence") });
    }
    // Refused before any item was seen: still no question.
    expect((await srv.request("mcpServer/elicitation/request", elicit("silence"))).result).toMatchObject({ action: "decline" });
    expect(seen).toEqual([]);
    // Refused is decided: the turn goes on.
    expect(srv.sent("turn/interrupt")).toHaveLength(0);
    expect(events.filter((e) => e.type === "error")).toEqual([]);

    // One that ran without asking stops the turn, and the message does not name a core tool.
    srv.notify("item/started", { item: item("m3", "silence", "inProgress") });
    srv.notify("item/completed", { item: item("m3", "silence", "completed") });
    await tick();
    expect(srv.sent("turn/interrupt")).toHaveLength(1);
    expect(events.find((e) => e.type === "error")).toMatchObject({ message: expect.stringContaining("Codex ran mcp silence/delegate without asking") });
    expect(events.find((e) => e.type === "tool.end" && e.callId === "m3")).toMatchObject({ untrusted: true });

    // Another server and the core's own tool are decided as before.
    expect((await srv.request("mcpServer/elicitation/request", elicit("docs"))).result).toMatchObject({ action: "accept" });
    expect((await srv.request("item/tool/call", { callId: "d1", tool: "delegate", arguments: {} })).result).toMatchObject({ success: true });
    expect(seen.map((c) => c.raw.tool)).toEqual(["mcp__docs__delegate", "mcp__silence__delegate"]);
  });

  const search = (id: string, query: string, action: Record<string, unknown> = { type: "search", query, queries: [query] }) => ({ type: "webSearch", id, query, action, results: null });

  it("web search is on only in Agent and only where the core allows it (T-334)", async () => {
    const config = async (o: Partial<StartOptions>, away?: true) => ((await open(o, undefined, undefined, away)).srv.sent(o.resume ? "thread/resume" : "thread/start")[0]!.params as { config: Record<string, unknown> }).config;
    const webSearch = () => true;
    // Left out: what the user has set in Codex counts, as in the Codex app.
    expect(await config({ mode: "agent", webSearch })).not.toHaveProperty("web_search");
    expect(await config({ mode: "agent", webSearch, resume: { backendSessionId: "old", fork: false } })).not.toHaveProperty("web_search");
    for (const o of [{ mode: "ask", webSearch }, { mode: "plan", webSearch }, { mode: "agent" }, { mode: "agent", webSearch: () => false }] as const) expect(await config(o)).toMatchObject({ web_search: "disabled" });
    expect(await config({ mode: "agent", webSearch }, true)).toMatchObject({ web_search: "disabled" });
  });

  it("a search is shown with its query once it is done, taints, and the turn goes on (T-334)", async () => {
    const { h, srv, events } = await open({ mode: "agent", webSearch: () => true });
    await h.send({ text: "go" });
    srv.notify("item/started", { item: search("w1", "", { type: "other" }) });
    await tick();
    expect(events.some((e) => e.type === "tool.start")).toBe(false);
    srv.notify("item/completed", { item: search("w1", "node lts") });
    srv.notify("item/completed", { item: search("w2", "a", { type: "search", query: "a", queries: ["a", "b"] }) });
    await tick();
    expect(events.filter((e) => e.type === "tool.start" || e.type === "tool.end")).toEqual([
      { type: "tool.start", callId: "w1", name: "web_search", args: { query: "node lts" } },
      { type: "tool.end", callId: "w1", ok: true, output: "", untrusted: true },
      { type: "tool.start", callId: "w2", name: "web_search", args: { query: "a · b" } },
      { type: "tool.end", callId: "w2", ok: true, output: "", untrusted: true },
    ]);
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(srv.sent("turn/interrupt")).toHaveLength(0);
  });

  it("a search cut off by the end of the turn is shown as failed and still taints (T-334)", async () => {
    const { h, srv, events } = await open({ mode: "agent", webSearch: () => true });
    await h.send({ text: "go" });
    srv.notify("item/started", { item: search("w1", "") });
    srv.notify("turn/completed", { turn: { id: "tu1", status: "interrupted", items: [] } });
    await tick();
    expect(events.slice(-3)).toMatchObject([{ type: "tool.start", callId: "w1" }, { type: "tool.end", callId: "w1", ok: false, untrusted: true }, { type: "turn.end", stop: "interrupted" }]);
  });

  it("a search where it is off, or no longer allowed, stops the turn and taints (T-204, T-334)", async () => {
    for (const late of [false, true]) {
      const { h, srv, events } = await open(late ? { mode: "agent", webSearch: () => true } : {});
      await h.send({ text: "go" });
      if (late) await h.setMode!("ask");
      srv.notify("item/completed", { item: search("w1", "node lts") });
      await tick();
      expect(srv.sent("turn/interrupt")).toHaveLength(1);
      expect(events.find((e) => e.type === "tool.end" && e.callId === "w1")).toMatchObject({ untrusted: true });
      expect(events.find((e) => e.type === "error")).toMatchObject({ message: expect.stringContaining("searched the web, which is off") });
    }
  });

  it("is outdated once the mode or the core's answer no longer fits how the thread was opened (T-334)", async () => {
    let may = true;
    const { h } = await open({ mode: "agent", webSearch: () => may });
    const seen = [h.outdated!()];
    await h.setMode!("ask");
    seen.push(h.outdated!());
    await h.setMode!("agent");
    seen.push(h.outdated!());
    may = false;
    seen.push(h.outdated!());
    expect(seen).toEqual([false, true, false, true]);
  });

  it("Stop before Codex named the turn stops it as soon as it has a name", async () => {
    const { h, srv } = await open();
    let answer!: (r: unknown) => void;
    srv.handlers.set("turn/start", () => new Promise((r) => (answer = r)));
    const sent = h.send({ text: "x" });
    await srv.waitSent("turn/start");
    await h.interrupt();
    expect(srv.sent("turn/interrupt")).toHaveLength(0);
    answer({ turn: { id: "tu9" } });
    await sent;
    expect(srv.sent("turn/interrupt")[0]!.params).toEqual({ threadId: "th1", turnId: "tu9" });
  });

  it("interrupt sends turn/interrupt; setMode changes the sandbox of the next turn", async () => {
    const { h, srv, events } = await open();
    await h.send({ text: "x" });
    await h.interrupt();
    expect(srv.sent("turn/interrupt")[0]!.params).toEqual({ threadId: "th1", turnId: "tu1" });
    srv.notify("turn/completed", { turn: { id: "tu1", status: "interrupted", items: [] } });
    await tick();
    expect(events.at(-1)).toMatchObject({ type: "turn.end", stop: "interrupted" });
    await h.setMode!("agent");
    await h.send({ text: "y" });
    expect(srv.sent("turn/start")[1]!.params).toMatchObject({ sandboxPolicy: { type: "workspaceWrite" } });
  });

  it("a crash mid-turn reports backend_crashed and ends the turn", async () => {
    const { h, srv, events } = await open();
    await h.send({ text: "x" });
    srv.exit(2);
    await tick();
    expect(events.slice(-2)).toMatchObject([{ type: "error", code: "backend_crashed" }, { type: "turn.end", stop: "error" }]);
  });

  it("close kills the process", async () => {
    const { h, srv } = await open();
    await h.close();
    expect(srv.killed).toBe(true);
  });
});

describe("CodexBackend model and effort (T-132)", () => {
  const MODELS = {
    data: [
      { id: "gpt-a", displayName: "GPT A", isDefault: true, hidden: false, defaultReasoningEffort: "medium", supportedReasoningEfforts: [{ reasoningEffort: "low", description: "" }, { reasoningEffort: "medium", description: "" }, { reasoningEffort: "high", description: "" }] },
      { id: "gpt-b", displayName: "GPT B", isDefault: false, hidden: false, defaultReasoningEffort: "low", supportedReasoningEfforts: [{ reasoningEffort: "low", description: "" }] },
      { id: "gpt-old", displayName: "Old", isDefault: false, hidden: true, defaultReasoningEffort: "low", supportedReasoningEfforts: [] },
    ],
    nextCursor: null,
  };
  const withModels = () => {
    const srv = new FakeServer();
    srv.handlers.set("model/list", () => MODELS);
    return srv;
  };

  it("the start model goes to thread/start, the start effort to the first turn only", async () => {
    const { h, srv } = await open({ model: "gpt-b", effort: "low" });
    expect(srv.sent("thread/start")[0]!.params).toMatchObject({ model: "gpt-b" });
    await h.send({ text: "one" });
    await h.send({ text: "two" });
    expect(srv.sent("turn/start")[0]!.params).toMatchObject({ effort: "low" });
    expect(srv.sent("turn/start")[1]!.params).not.toHaveProperty("effort");
  });

  it("setModel goes with the next turn/start; a missing model or effort becomes model/list's default", async () => {
    const { h, srv } = await open({}, undefined, withModels());
    await h.setModel!("gpt-b", "low");
    await h.send({ text: "one" });
    expect(srv.sent("turn/start")[0]!.params).toMatchObject({ model: "gpt-b", effort: "low" });
    await h.setModel!(undefined, undefined);
    await h.send({ text: "two" });
    expect(srv.sent("turn/start")[1]!.params).toMatchObject({ model: "gpt-a", effort: "medium" });
    await h.setModel!("gpt-b", undefined);
    await h.send({ text: "three" });
    expect(srv.sent("turn/start")[2]!.params).toMatchObject({ model: "gpt-b", effort: "low" });
  });

  it("a message's images go before its text; a model that cannot read them is said beforehand (T-332)", async () => {
    const srv = new FakeServer();
    srv.handlers.set("model/list", () => ({ data: [{ ...MODELS.data[0], inputModalities: ["text", "image"] }, { ...MODELS.data[1], inputModalities: ["text"] }, { ...MODELS.data[2], inputModalities: ["text"] }] }));
    const { h } = await open({ mode: "plan", model: "gpt-a" }, undefined, srv);
    srv.handlers.set("turn/start", () => ({ turn: { id: "tu1" } }));
    await h.send({ text: "what is this?", images: [{ mediaType: "image/png", data: "QUJD" }, { mediaType: "image/webp", data: "REVG" }] });
    expect((srv.sent("turn/start")[0]!.params as { input: unknown }).input).toEqual([
      { type: "text", text: PLAN_TURN_NOTE },
      { type: "image", url: "data:image/png;base64,QUJD" },
      { type: "image", url: "data:image/webp;base64,REVG" },
      { type: "text", text: "what is this?" },
    ]);
    expect((await h.models!()).map((m) => m.vision)).toEqual([undefined, false]);
    // The model of the next turn, also once a turn took it.
    await h.setModel!("gpt-a", "low");
    expect(await h.refusesImages!()).toBeUndefined();
    await h.setModel!("gpt-b", "low");
    expect(await h.refusesImages!()).toContain("GPT B cannot read images");
    await h.send({ text: "two" });
    expect(await h.refusesImages!()).toContain("GPT B cannot read images");
    // One the picker does not show, from the user's own Codex config.
    await h.setModel!("gpt-old", "low");
    expect(await h.refusesImages!()).toContain("Old cannot read images");
  });

  it("listModels asks a short app-server: visible models, their efforts and the default", async () => {
    const srv = withModels();
    srv.handlers.set("initialize", () => ({ userAgent: "codex/0.173.0" }));
    const list = await new CodexBackend({ spawnFn: () => srv.proc() }).listModels();
    expect(list).toEqual([
      { id: "gpt-a", label: "GPT A", efforts: ["low", "medium", "high"], defaultEffort: "medium", isDefault: true },
      { id: "gpt-b", label: "GPT B", efforts: ["low"], defaultEffort: "low" },
    ]);
  });
  it("history reads the thread's turns in a short app-server, as neutral items (T-123)", async () => {
    const srv = new FakeServer();
    srv.handlers.set("thread/read", () => ({
      thread: {
        id: "th1",
        turns: [
          {
            id: "t1",
            status: "completed",
            items: [
              { type: "userMessage", id: "u1", content: [{ type: "text", text: PLAN_TURN_NOTE }, { type: "text", text: "fix it" }] },
              { type: "reasoning", id: "r1", summary: [], content: [] },
              { type: "agentMessage", id: "msg_1", text: "Looking." },
              { type: "commandExecution", id: "exec-1", command: "\"powershell.exe\" -Command 'git status'", status: "completed", exitCode: 0 },
              { type: "fileChange", id: "fc-1", status: "completed", changes: [{ path: "a.ts", kind: { type: "update" }, diff: "" }] },
              // The adapter's own text in the running turn (T-274): not a message of the user.
              { type: "userMessage", id: "u1b", content: [{ type: "text", text: `${REFUSED_HEAD} a.ts was changed` }] },
              { type: "dynamicToolCall", id: "dt-1", tool: "submit_plan", arguments: { markdown: "# Plan" }, status: "completed", success: true },
              { type: "agentMessage", id: "msg_2", text: "Done." },
            ],
          },
          { id: "t2", status: "inProgress", items: [{ type: "userMessage", id: "u2", content: [{ type: "text", text: "more" }] }, { type: "agentMessage", id: "msg_3", text: "On it" }] },
        ],
      },
    }));
    const items = await new CodexBackend({ spawnFn: () => srv.proc() }).history("th1");
    expect(srv.sent("thread/read")[0]!.params).toEqual({ threadId: "th1", includeTurns: true });
    expect(srv.killed).toBe(true);
    expect(items).toEqual([
      { kind: "user", text: "fix it", ref: "u1" },
      { kind: "assistant", text: "Looking.", ref: "msg_1" },
      { kind: "tool", name: "shell", args: { command: "git status" }, ok: true, ref: "exec-1" },
      { kind: "tool", name: "edit", args: { paths: ["a.ts"] }, ok: true, ref: "fc-1" },
      { kind: "tool", name: "submit_plan", args: { markdown: "# Plan" }, ok: true, ref: "dt-1" },
      { kind: "assistant", text: "Done.", ref: "msg_2", stop: "end_turn" },
      { kind: "user", text: "more", ref: "u2" },
      { kind: "assistant", text: "On it", ref: "msg_3" },
    ]);
  });
});

// What the real Codex does with these settings: `away.live.test.ts`.
describe("an away job (T-280.5)", () => {
  const away = async (decide?: (c: ToolCall) => Promise<Decision>, opts: Partial<StartOptions> = {}) => {
    const srv = new FakeServer();
    srv.handlers.set("account/read", () => ({ account: { type: "chatgpt", email: "me@example.com" } }));
    const o = await open({ mode: "agent", ...opts }, decide, srv, true);
    await o.h.send({ text: "go" });
    return o;
  };
  const errors = (events: BackendEvent[]) => events.flatMap((e) => (e.type === "error" ? [e.message] : []));
  const command = (id: string, status: string) => ({ item: { type: "commandExecution", id, command: "node x.js", status } });

  it("opens the thread read-only, so that the repository is not trusted, and says with every turn that the sandbox is outside", async () => {
    for (const resume of [undefined, { backendSessionId: "old", fork: false }]) {
      const { h, srv, events } = await away(undefined, resume ? { resume } : {});
      await h.send({ text: "more" });
      const thread = srv.sent(resume ? "thread/resume" : "thread/start")[0]!.params;
      expect(thread).toMatchObject({ sandbox: "read-only", approvalPolicy: "untrusted" });
      expect(JSON.stringify(thread)).not.toContain("submit_plan");
      expect(srv.sent("turn/start").map((m) => (m.params as { sandboxPolicy: unknown }).sandboxPolicy)).toEqual(Array(2).fill({ type: "externalSandbox", networkAccess: "enabled" }));
      expect(events[0]).toMatchObject({ type: "ready", tools: [], auth: { source: "codex", account: "me@example.com" } });
    }
    const chat = await open({ mode: "agent" });
    await chat.h.send({ text: "go" });
    expect(chat.srv.sent("turn/start")[0]!.params).not.toHaveProperty("sandboxPolicy");
  });

  it("every refusal comes with its reason, before the answer", async () => {
    const { srv, events } = await away(async (c) => ({ action: "deny", reason: `no ${c.kind}` }));
    expect((await srv.request("item/commandExecution/requestApproval", { itemId: "c1", command: "git push" })).result).toEqual({ decision: "decline" });
    srv.notify("item/started", { item: { type: "fileChange", id: "f1", changes: [{ path: "a.ts", kind: { type: "update" }, diff: "" }] } });
    expect((await srv.request("item/fileChange/requestApproval", { itemId: "f1" })).result).toEqual({ decision: "decline" });
    expect(srv.sent("turn/steer").map((m) => (m.params as { input: Array<{ text: string }> }).input[0]!.text)).toEqual([expect.stringMatching(/did not run.*no shell$/), expect.stringMatching(/did not run.*no edit$/)]);
    srv.notify("error", { threadId: "th1", willRetry: false, error: { message: "bad", codexErrorInfo: "badRequest" } });
    // Codex does not take it: refused all the same.
    expect(events.at(-1), "a job asks once more after that").toMatchObject({ type: "error", code: "api_error" });
    srv.handlers.set("turn/steer", () => {
      throw new Error("no turn");
    });
    expect((await srv.request("item/commandExecution/requestApproval", { itemId: "c2", command: "git push" })).result).toEqual({ decision: "decline" });
  });

  it("a command, a file change or typed text that it did not ask about stops the turn", async () => {
    for (const [method, params] of [
      ["item/completed", command("c9", "completed")],
      ["item/completed", { item: { type: "fileChange", id: "f9", changes: [], status: "completed" } }],
      ["item/commandExecution/terminalInteraction", { itemId: "c1", stdin: "git push\r" }],
    ] as const) {
      const { srv, events } = await away();
      srv.notify(method, params);
      await srv.waitSent("turn/interrupt");
      expect(errors(events)).toEqual([expect.stringContaining("without asking 5ilence")]);
    }
    // Text for a running program: its command line, which the request shows, is not what would run.
    const { srv, seen } = await away();
    expect((await srv.request("item/commandExecution/requestApproval", { itemId: "c1", kind: "writeStdin", command: "bash" })).result).toEqual({ decision: "decline" });
    expect(seen).toEqual([]);
  });

  it("asked, declined or only read again: nothing is wrong", async () => {
    const { srv, events } = await away();
    await srv.request("item/commandExecution/requestApproval", { itemId: "c1", command: "node x.js" });
    srv.notify("item/commandExecution/terminalInteraction", { itemId: "c1", stdin: "" });
    srv.notify("item/commandExecution/terminalInteraction", { itemId: "c1", stdin: "\u0003" });
    srv.notify("item/completed", command("c1", "completed"));
    srv.notify("item/completed", command("c2", "declined"));
    await tick();
    expect(errors(events)).toEqual([]);
  });
});

// What the real Codex does with these settings: `chat.live.test.ts`.
describe("a chat: nothing runs that the core was not asked about (T-321)", () => {
  const on = async (platform: string, run: () => Promise<void>) => {
    const real = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { ...real, value: platform });
    try {
      await run();
    } finally {
      Object.defineProperty(process, "platform", real);
    }
  };
  const command = { item: { type: "commandExecution", id: "c9", command: "node x.js", status: "completed" } };
  const unasked = async (method: string, params: Record<string, unknown>) => {
    const { h, srv, events } = await open({ mode: "agent" });
    await h.send({ text: "go" });
    srv.notify(method, params);
    await tick();
    return { stopped: srv.sent("turn/interrupt").length, errors: events.flatMap((e) => (e.type === "error" ? [e.message] : [])) };
  };

  it("trusts neither the folder nor one above it, in both spellings, on a new and a resumed thread", async () => {
    const cwd = path.resolve("/Some/Repo/Sub");
    for (const resume of [undefined, { backendSessionId: "old", fork: false }]) {
      const { srv } = await open({ mode: "agent", cwd, ...(resume ? { resume } : {}) });
      const sent = srv.sent(resume ? "thread/resume" : "thread/start")[0]!.params as { config: { projects: Record<string, unknown> } };
      expect(sent).toMatchObject({ approvalsReviewer: "user", sandbox: "workspace-write" });
      for (const dir of [cwd, path.dirname(cwd), path.dirname(path.dirname(cwd))]) for (const key of [dir, dir.toLowerCase()]) expect(sent.config.projects[key], key).toEqual({ trust_level: "untrusted" });
    }
  });

  it("hands over the repository's AGENTS.md, which Codex leaves out then; not one the user did not approve", async () => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), "codex-agents-"));
    writeFileSync(path.join(cwd, "AGENTS.md"), "MARK-AGENTS");
    const sent = async (o: Partial<StartOptions>, away?: true) => (await open({ cwd, systemAppend: "be brief", ...o }, undefined, undefined, away)).srv.sent("thread/start")[0]!.params as { developerInstructions: string; config: object };
    expect((await sent({})).developerInstructions).toMatch(/^be brief\n\n[^]*MARK-AGENTS/);
    expect((await sent({ projectConfig: false })).developerInstructions).toBe("be brief");
    expect((await sent({ projectConfig: false, personal: "PROFILE" })).developerInstructions).toBe("be brief\n\nPROFILE");
    const job = await sent({}, true);
    expect(job.developerInstructions).toBe("be brief");
    expect(job.config).not.toHaveProperty("projects");
  });

  it("a command, a file change or typed text that it did not ask about stops the turn", async () => {
    await on("win32", async () => {
      for (const [method, params] of [
        ["item/completed", command],
        ["item/completed", { item: { type: "fileChange", id: "f9", changes: [], status: "completed" } }],
        ["item/commandExecution/terminalInteraction", { itemId: "c1", stdin: "git push\r" }],
      ] as const) expect(await unasked(method, params)).toEqual({ stopped: 1, errors: [expect.stringContaining("without asking 5ilence")] });
    });
  });

  it("text for a running program is refused without a question", async () => {
    const { srv, seen } = await open({ mode: "agent" });
    expect((await srv.request("item/commandExecution/requestApproval", { itemId: "c1", kind: "writeStdin", command: "write_stdin --session-id 1 x" })).result).toEqual({ decision: "decline" });
    expect(seen).toEqual([]);
  });

  it("on macOS and Linux Codex runs what it knows to be safe by itself: such a command does not stop the turn", async () => {
    await on("linux", async () => expect(await unasked("item/completed", command)).toEqual({ stopped: 0, errors: [] }));
  });
});

describe("how a turn ended (T-280.5)", () => {
  it("says when Codex gave up on its API, and why", async () => {
    const http = (kind: string, httpStatusCode: number | null) => ({ [kind]: { httpStatusCode } });
    for (const [codexErrorInfo, outage, message] of [
      [http("httpConnectionFailed", null), "network"],
      [http("responseStreamDisconnected", null), "network"],
      ["internalServerError", "overloaded"],
      ["serverOverloaded", "overloaded"],
      [http("httpConnectionFailed", 529), "overloaded"],
      [http("responseTooManyFailedAttempts", 429), "overloaded"],
      [http("httpConnectionFailed", 401), undefined],
      ["other", undefined, '{"error":{"message":"bad"}}'],
      ["usageLimitExceeded", undefined],
      ["contextWindowExceeded", undefined],
      [{ activeTurnNotSteerable: { turnKind: "review" } }, undefined],
      [null, undefined],
    ] as const) {
      const { h, srv, events } = await open();
      await h.send({ text: "go" });
      srv.notify("turn/completed", { threadId: "th1", turn: { id: "tu1", status: "failed", error: { message: message ?? "x", codexErrorInfo } } });
      await tick();
      const end = events.find((e) => e.type === "turn.end")!;
      expect(end.type === "turn.end" && end.outage, JSON.stringify(codexErrorInfo)).toBe(outage);
    }
  });

  it("a failure without a name is what it tried again for, unless something went on since", async () => {
    const again = (httpStatusCode: number | null) => ({ threadId: "th1", willRetry: true, error: { message: "Reconnecting... 5/5", codexErrorInfo: { responseStreamDisconnected: { httpStatusCode } } } });
    for (const [status, wentOn, outage] of [[null, false, "network"], [529, false, "overloaded"], [401, false, undefined], [null, true, undefined]] as const) {
      const { h, srv, events } = await open();
      await h.send({ text: "go" });
      srv.notify("error", again(status));
      if (wentOn) srv.notify("item/completed", { threadId: "th1", item: { type: "agentMessage", id: "m", text: "back" } });
      srv.notify("turn/completed", { threadId: "th1", turn: { id: "tu1", status: "failed", error: { message: "workspace routing discovery failed", codexErrorInfo: "other" } } });
      await tick();
      expect(events.at(-1), `${status} ${wentOn}`).toMatchObject({ type: "turn.end", stop: "error" });
      expect((events.at(-1) as { outage?: string }).outage, `${status} ${wentOn}`).toBe(outage);
    }
  });

  it("does not count the turns before a resume again", async () => {
    const { h, srv, events } = await open({ resume: { backendSessionId: "old", fork: false } });
    await h.send({ text: "go" });
    const used = (turnId: string, inputTokens: number) => srv.notify("thread/tokenUsage/updated", { threadId: "old", turnId, tokenUsage: { total: { inputTokens, cachedInputTokens: 0, outputTokens: 1 } } });
    used("earlier", 1000);
    used("tu1", 1100);
    srv.notify("turn/completed", { threadId: "old", turn: { id: "tu1", status: "completed" } });
    await tick();
    expect(events.find((e) => e.type === "usage")).toMatchObject({ inputTokens: 100, outputTokens: 0 });
  });

  it("an agent that Codex started does not end the turn or speak in it, but its calls count", async () => {
    const { h, srv, events, seen } = await open();
    await h.send({ text: "go" });
    const kid = { threadId: "th2" };
    srv.notify("item/started", { ...kid, item: { type: "fileChange", id: "k1", changes: [{ path: "a.ts", kind: { type: "add" }, diff: "" }] } });
    await tick();
    expect((await srv.request("item/fileChange/requestApproval", { ...kid, itemId: "k1" })).result).toEqual({ decision: "accept" });
    expect(seen).toHaveLength(1);
    srv.notify("item/completed", { ...kid, item: { type: "agentMessage", id: "m1", text: "I am the kid" } });
    srv.notify("error", { ...kid, willRetry: false, error: { message: "x" } });
    srv.notify("turn/completed", { ...kid, turn: { id: "k", status: "completed" } });
    await tick();
    expect(events.map((e) => e.type)).toEqual(["ready", "tool.start"]);
    srv.notify("turn/completed", { threadId: "th1", turn: { id: "tu1", status: "completed" } });
    await tick();
    expect(events.at(-1)).toMatchObject({ type: "turn.end", stop: "completed" });
  });
});

describe("background commands (T-351.3)", () => {
  const item = (id: string, over: object = {}) => ({ threadId: "th1", turnId: "tu1", item: { type: "commandExecution", id, command: `node ${id}.js`, status: "inProgress", ...over } });
  const usage = (srv: FakeServer) => srv.notify("thread/tokenUsage/updated", { threadId: "th1", turnId: "tu1", tokenUsage: { total: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 }, last: {} } });
  const told = (events: BackendEvent[]) => events.filter((e) => e.type === "background");
  /** A chat whose commands `alive` Codex still has. */
  async function chat(alive: string[], away?: true) {
    const srv = new FakeServer();
    srv.handlers.set("thread/backgroundTerminals/list", (p) => (p.cursor ? { data: alive.slice(1).map((id) => ({ itemId: id, processId: `p-${id}` })), nextCursor: null } : { data: alive.slice(0, 1).map((id) => ({ itemId: id, processId: `p-${id}` })), nextCursor: alive.length > 1 ? "2" : null }));
    const t = await open({ mode: "agent" }, undefined, srv, away);
    await t.h.send({ text: "go" });
    return t;
  }
  const start = async (srv: FakeServer, id: string) => {
    srv.notify("item/started", item(id));
    await srv.request("item/commandExecution/requestApproval", { itemId: id, threadId: "th1", turnId: "tu1", command: `node ${id}.js` });
  };

  it("a command that outlives the calls it was made with runs in the background; one that Codex waits for does not", async () => {
    const alive = ["dev", "tests"];
    const { srv, events, h } = await chat(alive);
    await start(srv, "dev");
    await start(srv, "tests");
    await start(srv, "quick");
    await tick();
    expect(told(events)).toEqual([]); // Codex lists them already, but still waits
    srv.notify("item/completed", item("quick", { status: "completed", exitCode: 0 }));
    usage(srv);
    await tick();
    const dev = { id: "dev", kind: "command", title: "node dev.js", command: "node dev.js", since: expect.any(Number) };
    const tests = { ...dev, id: "tests", title: "node tests.js", command: "node tests.js" };
    expect(told(events)).toEqual([{ type: "background", running: [dev, tests] }]);

    // Between turns too: Codex tells the end of a command when it comes.
    srv.notify("turn/completed", { threadId: "th1", turn: { id: "tu1", status: "completed" } });
    alive.pop();
    srv.notify("item/completed", item("tests", { status: "failed", exitCode: 1 }));
    await tick();
    expect(told(events).slice(1)).toEqual([{ type: "background", running: [dev], ended: "failed" }]);

    srv.handlers.set("thread/backgroundTerminals/terminate", (p) => {
      alive.pop();
      srv.notify("item/completed", item("dev", { status: "failed", exitCode: -1 }));
      return { terminated: p.processId === "p-dev" && p.threadId === "th1" };
    });
    await h.stopBackground!("dev");
    await tick();
    expect(told(events).slice(2)).toEqual([{ type: "background", running: [], ended: "stopped" }]);
    await h.stopBackground!("dev"); // gone already
    expect(srv.sent("thread/backgroundTerminals/terminate")).toHaveLength(1);
  });

  it("one that Codex has no more is not running, though its end was not told; nor after Codex went away", async () => {
    const alive = ["dev"];
    const { srv, events, h } = await chat(alive);
    await start(srv, "dev");
    usage(srv);
    await tick();
    alive.pop();
    srv.notify("turn/completed", { threadId: "th1", turn: { id: "tu1", status: "interrupted" } });
    await tick();
    expect(told(events)[1]).toEqual({ type: "background", running: [] });
    // Its end comes late: it still counts.
    srv.notify("item/completed", item("dev", { status: "completed", exitCode: 0 }));
    await tick();
    expect(told(events)[2]).toEqual({ type: "background", running: [], ended: "finished" });

    for (const how of ["close", "exit"] as const) {
      const c = await chat(["dev"]);
      await start(c.srv, "dev");
      usage(c.srv);
      await tick();
      expect(told(c.events)).toHaveLength(1);
      if (how === "close") await c.h.close();
      else c.srv.exit(1);
      expect(told(c.events)[1], how).toEqual({ type: "background", running: [] });
    }
    await h.close();
  });

  it("a Codex without the list, an away job, and the command of an agent of Codex's own: nothing is told", async () => {
    const old = await chat([]);
    old.srv.handlers.set("thread/backgroundTerminals/list", () => {
      throw new Error("unknown variant");
    });
    await start(old.srv, "dev");
    const job = await chat(["dev"], true);
    await start(job.srv, "dev");
    const child = await chat(["dev"]);
    child.srv.notify("item/started", { ...item("dev"), threadId: "th-agent" });
    for (const t of [old, job, child]) {
      usage(t.srv);
      await tick();
      expect(told(t.events)).toEqual([]);
    }
  });

  it("Codex does not stop one that goes on: Stop fails and can be asked again (T-366)", async () => {
    const alive = ["dev"];
    const { srv, events, h } = await chat(alive);
    await start(srv, "dev");
    usage(srv);
    await tick();
    srv.handlers.set("thread/backgroundTerminals/terminate", () => ({ terminated: false }));
    await expect(h.stopBackground!("dev")).rejects.toThrow(/did not stop/);
    await expect(h.stopBackground!("dev")).rejects.toThrow(/did not stop/);
    expect(srv.sent("thread/backgroundTerminals/terminate")).toHaveLength(2);
    expect(told(events)).toHaveLength(1); // still told as running

    // Nor when Codex has no process for it, or does not say any more what runs.
    const list = srv.handlers.get("thread/backgroundTerminals/list")!;
    srv.handlers.set("thread/backgroundTerminals/list", () => ({ data: [{ itemId: "dev" }], nextCursor: null }));
    await expect(h.stopBackground!("dev")).rejects.toThrow(/did not stop/);
    srv.handlers.set("thread/backgroundTerminals/list", list);
    srv.handlers.set("thread/backgroundTerminals/terminate", () => {
      srv.handlers.set("thread/backgroundTerminals/list", () => {
        throw new Error("no");
      });
      return { terminated: false };
    });
    await expect(h.stopBackground!("dev")).rejects.toThrow(/did not stop/);

    // Its own end later is not the user's doing.
    srv.notify("item/completed", item("dev", { status: "completed", exitCode: 0 }));
    await tick();
    expect(told(events).slice(1)).toEqual([{ type: "background", running: [], ended: "finished" }]);
  });

  it("one that ended by itself while it was to be stopped: no failure, and it is gone (T-366)", async () => {
    for (const how of ["told", "not told"] as const) {
      const alive = ["dev"];
      const { srv, events, h } = await chat(alive);
      await start(srv, "dev");
      usage(srv);
      await tick();
      srv.handlers.set("thread/backgroundTerminals/terminate", () => {
        alive.pop();
        if (how === "told") srv.notify("item/completed", item("dev", { status: "completed", exitCode: 0 }));
        return { terminated: false };
      });
      await h.stopBackground!("dev");
      expect(told(events)[1], how).toMatchObject({ type: "background", running: [] });
      await h.close();
    }
  });

  it("ended by the AI with Ctrl-C: stopped, not failed", async () => {
    const { srv, events } = await chat(["dev"]);
    await start(srv, "dev");
    usage(srv);
    await tick();
    srv.notify("item/commandExecution/terminalInteraction", { threadId: "th1", turnId: "tu1", itemId: "dev", processId: "p-dev", stdin: "\u0003" });
    srv.notify("item/completed", item("dev", { status: "failed", exitCode: 1 }));
    await tick();
    expect(told(events)[1]).toMatchObject({ running: [], ended: "stopped" });
  });
});
