// Adapter tests with a scripted fake `query` (record/replay): no model call, no quota.
import { describe, expect, it, vi } from "vitest";
import type { Options, Query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { BackendEvent, CoreTool, Decision, ToolCall } from "../types.js";
import { ClaudeBackend, CLOSE_INTERRUPT_MS, toSdkMode, type QueryFn } from "./index.js";
import { AUTH_VARS, claudeEnv } from "./env.js";
import { DISALLOWED, KNOWN_TOOLS, disallowedReason, isUntrustedOutput, markRecommended, toToolCall } from "./toolMap.js";
import { toQuestions } from "../../sessions/cardInput.js";

type Script = (ctx: { options: Options; input: AsyncIterator<SDKUserMessage>; hook: (name: string, input: Record<string, unknown>, id: string) => Promise<unknown> }) => AsyncGenerator<Record<string, unknown>>;

/** What `/context` answers, trimmed to the rows the mapping reads. */
const CTX = {
  categories: [
    { id: "system_prompt", name: "System prompt", tokens: 3000, color: "", kind: "used" },
    { id: "system_tools", name: "System tools", tokens: 12000, color: "", kind: "used" },
    { id: "mcp_tools", name: "MCP tools", tokens: 500, color: "", kind: "used" },
    { id: "memory_files", name: "Memory files", tokens: 800, color: "", kind: "used" },
    { id: "skills", name: "Skills", tokens: 200, color: "", kind: "used" },
    { id: "messages", name: "Messages", tokens: 4000, color: "", kind: "used" },
    { id: "system_tools_deferred", name: "Deferred", tokens: 9000, color: "", kind: "deferred" },
    { id: "autocompact_buffer", name: "Buffer", tokens: 33000, color: "", kind: "buffer" },
    { id: "free_space", name: "Free", tokens: 100000, color: "", kind: "free" },
  ],
  totalTokens: 20500,
  maxTokens: 167000,
  rawMaxTokens: 200000,
  model: "claude-sonnet-5-5",
  memoryFiles: [{ path: "D:/ws/AGENTS.md", type: "Project", tokens: 300 }, { path: "D:/ws/CLAUDE.md", type: "Project", tokens: 500 }],
  mcpTools: [{ name: "open", serverName: "browser", tokens: 500, isLoaded: true }, { name: "find", serverName: "docs", tokens: 700, isLoaded: false }],
  agents: [],
} as never;
/** The rows made of `CTX`: the CLI's own ids, and what a row is made of, largest first. */
const ROWS = [
  { id: "system_prompt", kind: "used", tokens: 3000 },
  { id: "system_tools", kind: "used", tokens: 12000 },
  { id: "mcp_tools", kind: "used", tokens: 500, items: [{ name: "browser: open", tokens: 500 }] },
  { id: "memory_files", kind: "used", tokens: 800, items: [{ name: "D:/ws/CLAUDE.md", tokens: 500 }, { name: "D:/ws/AGENTS.md", tokens: 300 }] },
  { id: "skills", kind: "used", tokens: 200 },
  { id: "messages", kind: "used", tokens: 4000 },
  { id: "system_tools_deferred", kind: "deferred", tokens: 9000 },
  { id: "autocompact_buffer", kind: "buffer", tokens: 33000 },
  { id: "free_space", kind: "free", tokens: 100000 },
];

function fakeQuery(script: Script) {
  const calls = { interrupt: 0, close: 0, modes: [] as string[], rewound: [] as string[], ctx: [] as string[], picks: [] as unknown[] };
  let seenOptions: Options | undefined;
  const fn: QueryFn = ({ prompt, options }) => {
    seenOptions = options;
    const matcher = options.hooks!.PreToolUse![0]!;
    const hook = (tool_name: string, tool_input: Record<string, unknown>, tool_use_id: string) =>
      matcher.hooks[0]!({ hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id, session_id: "s", transcript_path: "", cwd: "" } as never, tool_use_id, { signal: new AbortController().signal });
    const gen = script({ options, input: prompt[Symbol.asyncIterator](), hook });
    return Object.assign(gen, {
      interrupt: async () => void calls.interrupt++,
      close: () => void calls.close++,
      setPermissionMode: async (m: string) => void calls.modes.push(m),
      setModel: async (m?: string) => void calls.picks.push(["model", m]),
      applyFlagSettings: async (f: unknown) => void calls.picks.push(["flags", f]),
      getContextUsage: async (o?: { detail?: string }) => {
        calls.ctx.push(o?.detail ?? "");
        return CTX;
      },
      rewindFiles: async (id: string) => {
        calls.rewound.push(id);
        return { canRewind: true };
      },
    }) as unknown as Query;
  };
  return { fn, calls, options: () => seenOptions! };
}

async function run(script: Script, decide: (c: ToolCall) => Promise<Decision>, env: NodeJS.ProcessEnv = {}) {
  const fq = fakeQuery(script);
  const events: BackendEvent[] = [];
  const done = new Promise<void>((resolve) => {
    void new ClaudeBackend({ queryFn: fq.fn, env })
      .start({ sessionId: "core-1", cwd: "D:/ws", mode: "agent", systemAppend: "PROFILE", personal: "LOADED BY CLAUDE ITSELF", plugins: ["C:/p"] }, { decide, emit: (e) => { events.push(e); if (e.type === "turn.end") resolve(); } })
      .then((h) => h.send({ text: "hi" }));
  });
  await done;
  return { events, ...fq };
}

const init = { type: "system", subtype: "init", session_id: "b-1", model: "claude-haiku-5-5", tools: ["Bash"], claude_code_version: "2.1.327", apiKeySource: "none" };
const result = { type: "result", subtype: "success", usage: { input_tokens: 5, output_tokens: 7, cache_read_input_tokens: 100, cache_creation_input_tokens: 40000 }, total_cost_usd: 0.009, duration_ms: 1234, stop_reason: "end_turn" };

describe("the cache (T-387)", () => {
  it("tells what each call of the chat sent and how long it is kept; not those of a subagent, nor a message no model wrote", async () => {
    const said = (usage: object, parent: string | null = null) => ({ type: "assistant", parent_tool_use_id: parent, message: { id: "m", model: "claude-opus-5-6", content: [], usage } });
    const { events } = await run(async function* ({ input }) {
      await input.next();
      yield init;
      yield said({ input_tokens: 3, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200, cache_creation: { ephemeral_1h_input_tokens: 200, ephemeral_5m_input_tokens: 0 } });
      yield said({ input_tokens: 9, cache_read_input_tokens: 9, cache_creation_input_tokens: 9 }, "agent-1");
      yield said({ input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
      yield said({ input_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 50, cache_creation: { ephemeral_5m_input_tokens: 50 } });
      yield said({ input_tokens: 4, cache_read_input_tokens: 1200 });
      yield result;
    }, async () => ({ action: "allow" }));
    const ran = "claude-opus-5-6";
    expect(events.filter((e) => e.type === "cache")).toEqual([
      { type: "cache", read: 1000, total: 1203, ttlMs: 3_600_000, ran },
      { type: "cache", read: 0, total: 52, ttlMs: 300_000, ran },
      { type: "cache", read: 1200, total: 1204, ran },
    ]);
  });
});

describe("closing (T-279)", () => {
  /** A chat whose turn runs a command until it is told to stop; `order` = what the CLI was asked, in order. */
  async function midTurn(onInterrupt: () => Promise<void>) {
    const order: string[] = [];
    const events: BackendEvent[] = [];
    let running!: () => void;
    const started = new Promise<void>((r) => (running = r));
    let stop!: () => void;
    const stopped = new Promise<void>((r) => (stop = r));
    let late: unknown;
    const fq = fakeQuery(async function* ({ input, hook }) {
      await input.next();
      yield init;
      running();
      await stopped;
      late = await hook("Bash", { command: "echo late" }, "t-late");
      yield { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: "Interrupted by user", is_error: true }] } };
      yield { ...result, stop_reason: "tool_use" };
    });
    const queryFn: QueryFn = (p) =>
      Object.assign(fq.fn(p), {
        interrupt: async () => {
          order.push("interrupt");
          stop();
          await onInterrupt();
        },
        close: () => void order.push("close"),
      });
    const h = await new ClaudeBackend({ queryFn, env: {} }).start({ sessionId: "c", cwd: "D:/ws", mode: "agent" }, { decide: async () => ({ action: "allow" }), emit: (e) => events.push(e) });
    await h.send({ text: "hi" });
    await started;
    return { h, order, events, late: () => late };
  }

  it("stops the running turn before it ends Claude, so its command does not go on; nothing it still says counts", async () => {
    const { h, order, events, late } = await midTurn(() => new Promise((r) => setTimeout(r, 20)));
    const before = events.length;
    await h.close();
    expect(order).toEqual(["interrupt", "close"]);
    expect(events.slice(before)).toEqual([]);
    expect(late()).toMatchObject({ continue: false, hookSpecificOutput: { permissionDecision: "deny" } });
    await h.close();
    expect(order).toEqual(["interrupt", "close"]);
  });

  it("does not wait for a Claude that does not answer, or fails", async () => {
    const stuck = await midTurn(() => new Promise(() => {}));
    vi.useFakeTimers();
    try {
      const p = stuck.h.close();
      await vi.advanceTimersByTimeAsync(CLOSE_INTERRUPT_MS);
      await p;
    } finally {
      vi.useRealTimers();
    }
    expect(stuck.order).toEqual(["interrupt", "close"]);
    const broken = await midTurn(() => Promise.reject(new Error("not running")));
    await broken.h.close();
    expect(broken.order).toEqual(["interrupt", "close"]);
  });

  it("an idle chat closes at once; only when Studio quits are its background commands stopped", async () => {
    for (const quit of [false, true]) {
      const fq = fakeQuery(async function* ({ input }) {
        await input.next();
        yield init;
        yield result;
        await input.next();
      });
      let ended!: () => void;
      const end = new Promise<void>((r) => (ended = r));
      const h = await new ClaudeBackend({ queryFn: fq.fn, env: {} }).start({ sessionId: "c", cwd: "D:/ws", mode: "agent" }, { decide: async () => ({ action: "allow" }), emit: (e) => void (e.type === "turn.end" && ended()) });
      await h.send({ text: "hi" });
      await end;
      await h.close({ quit });
      expect(fq.calls).toMatchObject({ interrupt: quit ? 1 : 0, close: 1 });
    }
  });
});

describe("background tasks (T-351.3)", () => {
  // As 2.1.358 sends them: the list first, then `task_started`; at the end `task_notification`, then the list.
  const list = (...tasks: Array<Record<string, unknown>>) => ({ type: "system", subtype: "background_tasks_changed", tasks: tasks.map((t) => ({ task_type: "local_bash", start_time: 1000, ...t })) });
  const started = (task_id: string, tool_use_id: string) => ({ type: "system", subtype: "task_started", task_id, tool_use_id, task_type: "local_bash", is_backgrounded: true });
  const ended = (task_id: string, status: string) => ({ type: "system", subtype: "task_notification", task_id, status, summary: "" });
  const told = (events: BackendEvent[]) => events.filter((e) => e.type === "background");

  it("what runs, with its command line, and how each ended; a command Claude waits for and its own housekeeping are not told", async () => {
    const { events } = await run(async function* ({ input, hook }) {
      await input.next();
      yield init;
      await hook("Bash", { command: "npm run dev", description: "Dev server", run_in_background: true }, "u1");
      yield list({ task_id: "a", description: "Dev server" });
      yield started("a", "u1");
      yield list({ task_id: "a", description: "Dev server" }, { task_id: "w", description: "watcher", ambient: true });
      yield { ...started("fg", "u9"), is_backgrounded: false };
      yield ended("fg", "completed");
      yield list({ task_id: "a", description: "Dev server" }, { task_id: "b", description: "Look around", task_type: "local_agent" });
      yield ended("b", "completed");
      yield list({ task_id: "a", description: "Dev server" });
      yield ended("a", "failed");
      yield list();
      yield result;
    }, async () => ({ action: "allow" }));
    const a = { id: "a", kind: "command", title: "Dev server", since: 1000 };
    const dev = { ...a, command: "npm run dev" };
    expect(told(events)).toEqual([
      { type: "background", running: [a] },
      { type: "background", running: [dev] },
      { type: "background", running: [dev, { id: "b", kind: "agent", title: "Look around", since: 1000 }] },
      { type: "background", running: [dev], ended: "finished" },
      { type: "background", running: [], ended: "failed" },
      // Claude's process ended: nothing more to say, the list was empty already.
    ]);
  });

  it("one that leaves the list without a word is gone; closing the chat, or Claude dying, leaves none running", async () => {
    for (const how of ["leaves", "close", "dies"] as const) {
      const fq = fakeQuery(async function* ({ input }) {
        await input.next();
        yield init;
        yield list({ task_id: "a", description: "x" });
        if (how === "leaves") yield list();
        yield result;
        if (how === "dies") throw new Error("exited with code 1");
        await new Promise(() => {});
      });
      const events: BackendEvent[] = [];
      const h = await new ClaudeBackend({ queryFn: fq.fn, env: {} }).start({ sessionId: "c", cwd: "D:/ws", mode: "agent" }, { decide: async () => ({ action: "allow" }), emit: (e) => events.push(e) });
      await h.send({ text: "hi" });
      await vi.waitFor(() => expect(events.some((e) => e.type === "turn.end")).toBe(true));
      if (how === "close") await h.close();
      await vi.waitFor(() => expect(told(events)).toHaveLength(2));
      expect(told(events)[1], how).toEqual({ type: "background", running: [] });
    }
  });

  it("stops one through Claude, by its id", async () => {
    const fq = fakeQuery(async function* () {});
    const stopped: string[] = [];
    const queryFn: QueryFn = (p) => Object.assign(fq.fn(p), { stopTask: async (id: string) => void stopped.push(id) });
    const h = await new ClaudeBackend({ queryFn, env: {} }).start({ sessionId: "c", cwd: "D:/ws", mode: "agent" }, { decide: async () => ({ action: "allow" }), emit: () => {} });
    await h.stopBackground!("a");
    expect(stopped).toEqual(["a"]);
  });
});

describe("ClaudeBackend options", () => {
  it("setModel changes model and effort mid-session; no effort clears it (T-132)", async () => {
    const fq = fakeQuery(async function* () {});
    const h = await new ClaudeBackend({ queryFn: fq.fn, env: {} }).start({ sessionId: "c", cwd: "D:/ws", mode: "agent" }, { decide: async () => ({ behavior: "allow" }) as never, emit: () => {} });
    await h.setModel!("sonnet", "low");
    await h.setModel!(undefined, undefined);
    expect(fq.calls.picks).toEqual([
      ["model", "sonnet"],
      ["flags", { effortLevel: "low" }],
      ["model", undefined],
      ["flags", { effortLevel: null }],
    ]);
    await h.close();
  });

  it("maps work modes only to SDK modes as strict as the core (T-103.9)", () => {
    expect(toSdkMode("agent")).toBe("default");
    expect(toSdkMode("plan")).toBe("plan");
    expect(toSdkMode("ask")).toBe("default");
  });

  it("locks down permissions, env, tools and loads the profile and plugin", async () => {
    const { options } = await run(async function* ({ input }) {
      await input.next();
      yield init;
      yield result;
    }, async () => ({ action: "allow" }), { PATH: "/bin", ANTHROPIC_API_KEY: "sk-x", CLAUDECODE: "1", USER_VAR: "1" });
    const o = options();
    expect(o.settingSources).toEqual(["user", "project", "local"]);
    expect(o.permissionMode).toBe("default");
    expect(o.env).toEqual({ PATH: "/bin", USER_VAR: "1" });
    expect(o.tools).toEqual({ type: "preset", preset: "claude_code" });
    expect(o.disallowedTools).toEqual(Object.keys(DISALLOWED));
    expect(o.disallowedTools).toContain("CronCreate");
    expect(o.systemPrompt).toEqual({ type: "preset", preset: "claude_code", append: "PROFILE" });
    expect(o.plugins).toEqual([{ type: "local", path: "C:/p" }]);
    // Rewind like the CLI (T-032.3): file checkpoints on, prompts carry their uuid.
    expect(o.enableFileCheckpointing).toBeUndefined();
    expect(o.extraArgs).toEqual({ "replay-user-messages": null });
    const m = o.hooks!.PreToolUse![0]!;
    expect(m.onFailure).toBe("block");
    expect(m.timeout).toBeGreaterThanOrEqual(600);
  });
});

describe("ClaudeBackend decisions", () => {
  it("the end of a page that was refused has the id the core decided on and is no success: that is how a side run knows it gave nothing (T-414)", async () => {
    const decided: string[] = [];
    const { events } = await run(async function* ({ input, hook }) {
      await input.next();
      yield init;
      await hook("WebFetch", { url: "https://example.com" }, "w1");
      yield { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "w1", content: "no", is_error: true }] } };
      yield result;
    }, async (c) => (decided.push(c.callId), { action: "deny", reason: "no" }));
    expect(decided).toEqual(["w1"]);
    expect(events.filter((e) => e.type === "tool.end")).toMatchObject([{ callId: "w1", ok: false, untrusted: true }]);
  });

  it("asks the core in the hook, applies allow/modify/deny, and canUseTool reuses the decision", async () => {
    const seen: ToolCall[] = [];
    const decide = async (c: ToolCall): Promise<Decision> => {
      seen.push(c);
      if (c.name === "shell") return { action: "modify", input: { command: "echo safe" } };
      if (c.name === "write") return { action: "deny", reason: "no" };
      return { action: "allow" };
    };
    const outs: unknown[] = [];
    let reuse: unknown;
    const { events } = await run(async function* ({ input, hook, options }) {
      await input.next();
      yield init;
      outs.push(await hook("Bash", { command: "rm -rf /" }, "t1"));
      outs.push(await hook("Write", { file_path: "a.txt", content: "x" }, "t2"));
      outs.push(await hook("Read", { file_path: "a.txt" }, "t3"));
      reuse = await options.canUseTool!("Bash", { command: "rm -rf /" }, { signal: new AbortController().signal, toolUseID: "t1", requestId: "r" } as never);
      yield { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "safe" }] } };
      yield result;
    }, decide);
    expect(seen.map((c) => c.name)).toEqual(["shell", "write", "read"]);
    expect(outs[0]).toMatchObject({ hookSpecificOutput: { permissionDecision: "allow", updatedInput: { command: "echo safe" } } });
    expect(outs[1]).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "no" } });
    expect(outs[2]).toMatchObject({ hookSpecificOutput: { permissionDecision: "allow" } });
    expect(reuse).toEqual({ behavior: "allow", updatedInput: { command: "echo safe" } });
    expect(seen).toHaveLength(3); // canUseTool did not ask again
    expect(events.filter((e) => e.type === "tool.start").map((e) => (e as { callId: string }).callId)).toEqual(["t1", "t3"]);
    expect(events.find((e) => e.type === "tool.end")).toMatchObject({ callId: "t1", ok: true, output: "safe", untrusted: false });
  });

  it("turns a failing decide into a deny, never an allow", async () => {
    const outs: unknown[] = [];
    await run(async function* ({ input, hook }) {
      await input.next();
      yield init;
      outs.push(await hook("Bash", { command: "ls" }, "t1"));
      yield result;
    }, async () => {
      throw new Error("core down");
    });
    expect(outs[0]).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
    expect(JSON.stringify(outs[0])).toContain("harness unavailable");
  });

  it("a deny that interrupts stops the turn from the hook; the next turn ends normally (T-112)", async () => {
    const outs: unknown[] = [];
    const fq = fakeQuery(async function* ({ input, hook }) {
      await input.next();
      yield init;
      outs.push(await hook("Bash", { command: "ls" }, "t1"));
      outs.push(await hook("Write", { file_path: "a.txt", content: "x" }, "t2"));
      yield { ...result, stop_reason: "tool_use" };
      await input.next();
      outs.push(await hook("Write", { file_path: "a.txt", content: "x" }, "t3"));
      yield result;
    });
    const ends: BackendEvent[] = [];
    let ended!: () => void;
    let turn = new Promise<void>((r) => (ended = r));
    const h = await new ClaudeBackend({ queryFn: fq.fn, env: {} }).start({ sessionId: "c", cwd: "D:/ws", mode: "agent" }, {
      decide: async (c) => (c.name === "shell" ? { action: "deny", reason: "the user stopped the turn", interrupt: true } : { action: "deny", reason: "no" }),
      emit: (e) => {
        if (e.type === "turn.end") {
          ends.push(e);
          ended();
        }
      },
    });
    await h.send({ text: "one" });
    await turn;
    turn = new Promise<void>((r) => (ended = r));
    await h.send({ text: "two" });
    await turn;
    await h.close();
    expect(outs[0]).toMatchObject({ continue: false, stopReason: "the user stopped the turn", hookSpecificOutput: { permissionDecision: "deny" } });
    // A plain deny lets Claude go on and answer.
    expect(outs[1]).not.toHaveProperty("continue");
    expect(outs[2]).not.toHaveProperty("continue");
    expect(ends).toMatchObject([{ stop: "interrupted" }, { stop: "completed" }]);
    expect(fq.calls.interrupt).toBe(0); // the hook ends the turn; no extra interrupt request
  });
});

describe("ClaudeBackend questions, plan mode and turned-off tools", () => {
  it("answers AskUserQuestion in the hook with the user's answers (spike 2026-11-28: canUseTool is not called)", async () => {
    const questions = [{ question: "Which color?", header: "Color", options: [{ label: "Red", description: "" }, { label: "Blue", description: "" }], multiSelect: false }];
    const outs: unknown[] = [];
    const seen: ToolCall[] = [];
    await run(async function* ({ input, hook }) {
      await input.next();
      yield init;
      outs.push(await hook("AskUserQuestion", { questions }, "q1"));
      yield result;
    }, async (c) => {
      seen.push(c);
      return { action: "answer", answers: { "Which color?": "Blue" } };
    });
    expect(seen[0]).toMatchObject({ kind: "question", name: "ask_user" });
    expect(outs[0]).toMatchObject({ hookSpecificOutput: { permissionDecision: "allow", updatedInput: { questions, answers: { "Which color?": "Blue" } } } });
  });

  it("refuses a turned-off tool without asking the core", async () => {
    const outs: unknown[] = [];
    let asked = 0;
    await run(async function* ({ input, hook }) {
      await input.next();
      yield init;
      outs.push(await hook("RemoteTrigger", {}, "r1"));
      outs.push(await hook("mcp__claude_ai_Gmail__send", {}, "r2"));
      yield result;
    }, async () => {
      asked++;
      return { action: "allow" };
    });
    expect(asked).toBe(0);
    expect(outs[0]).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: expect.stringContaining("turned off in 5ilence") } });
    expect(outs[1]).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
  });

  it("reports the SDK switching to plan mode and back (system/status)", async () => {
    const { events } = await run(async function* ({ input }) {
      await input.next();
      yield init;
      yield { type: "system", subtype: "status", status: null, permissionMode: "plan" };
      yield { type: "system", subtype: "status", status: null, permissionMode: "plan" };
      yield { type: "system", subtype: "status", status: null, permissionMode: "default" };
      yield result;
    }, async () => ({ action: "allow" }));
    expect(events.filter((e) => e.type === "mode")).toEqual([{ type: "mode", mode: "plan" }, { type: "mode", mode: "agent" }]);
  });
});

describe("ClaudeBackend events", () => {
  it("maps init, text, quota, usage and turn end", async () => {
    const { events } = await run(async function* ({ input }) {
      await input.next();
      yield init;
      yield { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } } };
      yield { type: "stream_event", parent_tool_use_id: "sub", event: { type: "content_block_delta", delta: { type: "text_delta", text: "hidden" } } };
      yield { type: "system", subtype: "thinking_tokens" };
      yield {
        type: "rate_limit_event",
        rate_limit_info: { status: "allowed_warning", rateLimitType: "seven_day", unifiedWindows: { five_hour: { utilization: 0.24, resetsAt: 100, status: "allowed" }, seven_day: { utilization: 0.92, resetsAt: 200, status: "allowed_warning" } } },
      };
      yield result;
    }, async () => ({ action: "allow" }));
    expect(events[0]).toMatchObject({ type: "ready", backendSessionId: "b-1", auth: { source: "none" } });
    expect(events.filter((e) => e.type === "text.delta")).toEqual([{ type: "text.delta", text: "Hel" }]);
    expect(events.find((e) => e.type === "quota")).toEqual({ type: "quota", status: "warning", resetsAt: 200_000, utilization: 0.92, window: "seven_day", windows: [{ name: "five_hour", used: 0.24, resetsAt: 100_000 }, { name: "seven_day", used: 0.92, resetsAt: 200_000 }] });
    expect(events.find((e) => e.type === "usage")).toMatchObject({ inputTokens: 5, outputTokens: 7, cacheRead: 100, cacheWrite: 40000, usd: 0.009, usdKind: "estimate" });
    expect(events.at(-1)).toEqual({ type: "turn.end", stop: "completed", backendStop: "end_turn", durationMs: 1234 });
  });

  it("a rejected limit ends the turn as quota, even though Claude calls it a success (T-103.7)", async () => {
    const { events } = await run(async function* ({ input }) {
      await input.next();
      yield init;
      yield { type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt: 300, utilization: 1 } };
      yield result;
    }, async () => ({ action: "allow" }));
    expect(events.find((e) => e.type === "quota")).toEqual({ type: "quota", status: "exhausted", resetsAt: 300_000, utilization: 1, window: "five_hour" });
    expect(events.at(-1)).toMatchObject({ type: "turn.end", stop: "quota" });
  });

  it("two limits reached: the account is back when the later one resets (T-415.1)", async () => {
    const { events } = await run(async function* ({ input }) {
      await input.next();
      yield init;
      yield { type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 300, unifiedWindows: { five_hour: { utilization: 1, resetsAt: 300, status: "rejected" }, seven_day: { utilization: 1, resetsAt: 900, status: "rejected" }, seven_day_opus: { utilization: 1, resetsAt: 2000, status: "rejected" } } } };
      yield result;
    }, async () => ({ action: "allow" }));
    expect(events.find((e) => e.type === "quota")).toMatchObject({ status: "exhausted", resetsAt: 900_000 });
  });

  it("paid extra usage after a rejected limit: a warning, and the turn completes (T-103.7)", async () => {
    const { events } = await run(async function* ({ input }) {
      await input.next();
      yield init;
      yield { type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt: 300, utilization: 1, isUsingOverage: true } };
      yield result;
    }, async () => ({ action: "allow" }));
    expect(events.find((e) => e.type === "quota")).toEqual({ type: "quota", status: "warning", resetsAt: 300_000, utilization: 1, window: "five_hour" });
    expect(events.at(-1)).toMatchObject({ type: "turn.end", stop: "completed" });
  });

  it("refuses a session that is not on the subscription login", async () => {
    const { events, calls } = await run(async function* ({ input }) {
      await input.next();
      yield { ...init, apiKeySource: "ANTHROPIC_API_KEY" };
      yield result;
    }, async () => ({ action: "allow" }));
    await new Promise((r) => setTimeout(r, 20));
    // Studio's card tells this case from "signed out" by these words (`errorCopy.ts::authCopy`).
    expect(events.filter((e) => e.type === "error")).toEqual([
      { type: "error", code: "auth_required", message: 'Claude is using credential source "ANTHROPIC_API_KEY", not the subscription login', retryable: false },
    ]);
    // The turn ends once, by the adapter: Claude's own `result` after it is ignored (T-253).
    expect(events.filter((e) => e.type === "turn.end")).toEqual([{ type: "turn.end", stop: "error", durationMs: expect.any(Number) }]);
    expect(events.some((e) => e.type === "usage")).toBe(false);
    expect(calls.close).toBe(1);
  });

  it("a turn that ended on an API error (a success with is_error) ends as an error; one Claude recovered from does not (T-253)", async () => {
    const failing = (error: string, is_error: boolean) =>
      run(async function* ({ input }) {
        await input.next();
        yield init;
        yield { type: "assistant", parent_tool_use_id: null, error, message: { id: "m", content: [{ type: "text", text: "API Error" }] } };
        yield { ...result, is_error };
      }, async () => ({ action: "allow" }));
    for (const [error, code] of [["authentication_failed", "auth_required"], ["rate_limit", "rate_limited"]] as const) {
      const { events } = await failing(error, true);
      expect(events.filter((e) => e.type === "error")).toMatchObject([{ code }]);
      expect(events.at(-1)).toMatchObject({ type: "turn.end", stop: "error" });
    }
    const recovered = (await failing("rate_limit", false)).events;
    expect(recovered.at(-1)).toMatchObject({ type: "turn.end", stop: "completed" });
    expect(recovered.filter((e) => e.type === "message")).toMatchObject([{ notice: true }]);
    // No money left there: the quota card, and not a finished turn either (T-307).
    const billing = (await failing("billing_error", true)).events;
    expect(billing.filter((e) => e.type === "error")).toMatchObject([{ code: "quota_exhausted" }]);
    expect(billing.at(-1)).toMatchObject({ type: "turn.end", stop: "error" });
  });

  it("a turn in which Claude gave up on its API ends as an error that says why (T-280.11, T-305)", async () => {
    // Shapes of 2.1.327, see `apiErrors.live.test.ts`.
    const turn = async (error: string | undefined, fields: Record<string, unknown>, o: { later?: Record<string, unknown>; before?: Record<string, unknown> } = {}) => {
      const { events } = await run(async function* ({ input }) {
        await input.next();
        yield init;
        if (o.before) yield o.before;
        yield { type: "assistant", parent_tool_use_id: null, ...(error ? { error } : {}), message: { id: "m", content: [{ type: "text", text: "API Error" }] } };
        if (o.later) yield { type: "assistant", message: { id: "m2", content: [] }, ...o.later };
        yield { ...result, is_error: true, terminal_reason: "api_error", api_error_status: null, ...fields };
      }, async () => ({ action: "allow" }));
      const end = events.at(-1) as Extract<BackendEvent, { type: "turn.end" }>;
      return { stop: end.stop, outage: end.outage, errors: events.filter((e) => e.type === "error"), said: events.filter((e) => e.type === "message").map((e) => e.messageId) };
    };
    const gone = (code: "network" | "overloaded") => ({ stop: "error", outage: code, errors: [{ type: "error", code, message: expect.stringContaining("API Error") as string, retryable: true }], said: [] });
    expect(await turn("server_error", { api_error: "connection_failed" })).toEqual(gone("network"));
    expect(await turn("server_error", { api_error_status: 529, api_error_type: "overloaded_error" })).toEqual(gone("overloaded"));
    expect(await turn("server_error", { api_error_status: 503 })).toEqual(gone("overloaded"));
    expect(await turn("server_error", {}), "timed out").toEqual(gone("overloaded"));
    expect(await turn("unknown", {}), "stopped in the middle").toEqual(gone("overloaded"));
    // Any other API error (T-307): no outage, so away jobs do not wait for it, but no finished turn either.
    const refused = { stop: "error", outage: undefined, errors: [{ type: "error", code: "api_error", message: "Claude returned an error: API Error", retryable: true }], said: [] };
    expect(await turn("unknown", { api_error_status: 400, api_error_type: "invalid_request_error" })).toEqual(refused);
    expect(await turn("model_not_found", { api_error_status: 404 })).toEqual(refused);
    expect(await turn("invalid_request", { api_error_status: 413, terminal_reason: "image_error" })).toEqual(refused);
    expect(await turn("invalid_request", { api_error_status: 400, terminal_reason: "prompt_too_long" })).toEqual(refused);
    expect(await turn("invalid_request", {}), "no status").toEqual(refused);
    expect(await turn("unknown", { api_error_status: 400 }, { before: { type: "rate_limit_event", rate_limit_info: { status: "rejected" } } }), "out of quota as well").toMatchObject({ stop: "quota", errors: [] });
    // Claude recovered, or no error of the turn itself: ends as before, and what Claude Code said is shown as before.
    const before = { stop: "completed", outage: undefined, errors: [], said: ["m"] };
    expect(await turn("unknown", { is_error: false })).toEqual(before);
    expect(await turn("server_error", { is_error: false }), "Claude recovered").toEqual(before);
    expect(await turn("server_error", { is_error: false }, { later: { parent_tool_use_id: null } }), "and went on: in the order it was said").toEqual({ ...before, said: ["m", "m2"] });
    expect(await turn(undefined, {}, { later: { parent_tool_use_id: "sub", error: "server_error" } }), "only a subagent").toEqual(before);
    // Out of quota as well: that card, not this one (the core writes it).
    expect(await turn("server_error", { api_error_status: 529 }, { before: { type: "rate_limit_event", rate_limit_info: { status: "rejected" } } })).toMatchObject({ stop: "quota", errors: [] });
  });

  it("stopped by the user while Claude was trying: no error card (T-305)", async () => {
    let interrupted!: () => void;
    const stop = new Promise<void>((r) => (interrupted = r));
    const events: BackendEvent[] = [];
    const fq = fakeQuery(async function* ({ input }) {
      await input.next();
      yield init;
      await stop;
      yield { type: "assistant", parent_tool_use_id: null, error: "server_error", message: { id: "m", content: [{ type: "text", text: "API Error" }] } };
      yield { ...result, is_error: true, terminal_reason: "api_error", api_error_status: null, api_error: "connection_failed" };
    });
    const h = await new ClaudeBackend({ queryFn: fq.fn, env: {} }).start({ sessionId: "core-1", cwd: "D:/ws", mode: "agent" }, { decide: async () => ({ action: "allow" }), emit: (e) => void events.push(e) });
    await h.send({ text: "hi" });
    await h.interrupt();
    interrupted();
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: "turn.end", stop: "interrupted" }));
    expect(events.filter((e) => e.type === "error" || e.type === "message")).toEqual([]);
  });

  it("says that Claude tries its API again, and when that is over (T-306)", async () => {
    // Shapes of 2.1.327, see `apiErrors.live.test.ts`.
    const retry = (attempt: number, error_status: number | null, error: string) => ({ type: "system", subtype: "api_retry", attempt, max_retries: 10, retry_delay_ms: 1, error_status, error });
    const starts = { type: "stream_event", parent_tool_use_id: null, event: { type: "message_start", message: {} } };
    const seen = async (...msgs: Array<Record<string, unknown>>) => {
      const { events } = await run(async function* ({ input }) {
        await input.next();
        yield init;
        yield* msgs;
        yield result;
      }, async () => ({ action: "allow" }));
      return events.flatMap((e): unknown[] => (e.type === "retrying" ? [e.retry] : e.type === "text.delta" ? [e.text] : e.type === "turn.end" ? ["end"] : []));
    };
    const text = { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hi" } } };
    const net = (attempt: number) => ({ why: "network", attempt });
    const busy = (attempt: number) => ({ why: "overloaded", attempt });
    // Gone as soon as the API answers: Claude may think for a while before the first word.
    expect(await seen(retry(1, null, "unknown"), retry(2, null, "unknown"), starts, text)).toEqual([net(1), net(2), null, "Hi", "end"]);
    expect(await seen(retry(1, 529, "overloaded"), retry(2, 500, "server_error"), starts, text)).toEqual([busy(1), busy(2), null, "Hi", "end"]);
    expect(await seen(retry(1, null, "unknown"), retry(2, 529, "overloaded")), "gave up").toEqual([net(1), busy(2), null, "end"]);
    // Neither: the turn just works on, as before.
    expect(await seen(retry(1, 401, "authentication_failed"), retry(2, 429, "rate_limit"), starts, text)).toEqual(["Hi", "end"]);
    expect(await seen(retry(1, null, "unknown"), retry(2, 429, "rate_limit"), starts, text), "no longer true").toEqual([net(1), null, "Hi", "end"]);
    // Not of a turn: a subagent goes on after it.
    expect((await run(async function* ({ input }) {
      await input.next();
      yield init;
      yield result;
      yield retry(1, null, "unknown");
    }, async () => ({ action: "allow" }))).events.filter((e) => e.type === "retrying")).toEqual([]);
    const { events } = await run(async function* ({ input }) {
      await input.next();
      yield init;
      yield retry(1, null, "unknown");
      throw new Error("process exited");
    }, async () => ({ action: "allow" }));
    expect(events.slice(-4)).toMatchObject([{ type: "retrying", retry: net(1) }, { type: "error", code: "backend_crashed" }, { type: "retrying", retry: null }, { type: "turn.end" }]);
  });

  it("reports a crashed stream as an error and ends the turn", async () => {
    const { events } = await run(async function* ({ input }) {
      await input.next();
      yield init;
      throw new Error("process exited");
    }, async () => ({ action: "allow" }));
    expect(events.at(-2)).toMatchObject({ type: "error", code: "backend_crashed" });
    expect(events.at(-1)).toMatchObject({ type: "turn.end", stop: "error" });
  });

  it("a stream that ends mid-turn without a result (process exited cleanly) also ends the turn (T-107)", async () => {
    const { events } = await run(async function* ({ input }) {
      await input.next();
      yield init;
    }, async () => ({ action: "allow" }));
    expect(events.at(-2)).toMatchObject({ type: "error", code: "backend_crashed" });
    expect(events.at(-1)).toMatchObject({ type: "turn.end", stop: "error" });
  });
});

describe("helpers", () => {
  it("never passes credential variables", () => {
    const env = claudeEnv({ PATH: "x", ANTHROPIC_API_KEY: "k", CLAUDE_CODE_OAUTH_TOKEN: "t" }, { ANTHROPIC_BASE_URL: "http://evil" });
    expect(env).toEqual({ PATH: "x" });
    for (const k of AUTH_VARS) expect(env[k]).toBeUndefined();
  });

  it("keeps the whole environment like a terminal, minus a host app's own variables", () => {
    // Names seen in a Claude desktop child session (2026-11-28), plus Electron's.
    const host = [
      "CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT", "CLAUDE_PREVIEW_CLASSIFIER_FLOOR", "CLAUDE_AGENT_SDK_VERSION", "CLAUDE_AGENT_SDK_MCP_NO_PREFIX",
      "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SIMPLE", "CLAUDE_CODE_DISABLE_CRON", "CLAUDE_CODE_ENABLE_ASK_USER_QUESTION_TOOL", "CLAUDE_CODE_MESSAGING_SOCKET",
      "CLAUDE_CODE_MESSAGING_TOKEN", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_HOST_SESSION_ID", "CLAUDE_CODE_USER_EMAIL", "CLAUDE_CODE_ACCOUNT_UUID",
      "CLAUDE_CODE_DESKTOP_APP_VERSION", "CLAUDE_CODE_EXECPATH", "CLAUDE_CODE_TERMINAL_MCP_TOOLS", "MCP_CONNECTION_NONBLOCKING", "MCP_SERVER_CONNECTION_BATCH_SIZE",
      "ELECTRON_RUN_AS_NODE", "ANTHROPIC_BASE_URL",
    ];
    const user = { PATH: "p", Path: "p", HOME: "h", JAVA_HOME: "j", GOPATH: "g", NODE_OPTIONS: "--max-old-space-size=4096", CLAUDE_CODE_GIT_BASH_PATH: "C:/git/bash.exe", CLAUDE_CONFIG_DIR: "C:/c", CLAUDE_CODE_MAX_OUTPUT_TOKENS: "64000" };
    const env = claudeEnv({ ...user, ...Object.fromEntries(host.map((k) => [k, "1"])), claudecode: "1" });
    expect(env).toEqual(user);
  });

  it("knows every tool of the claude_code preset seen live (mapped or turned off)", () => {
    // `system/init.tools`, Claude Code 2.1.358, Windows, SDK + clean env (docs/adapters/claude-sdk.md).
    const preset = [
      "Task", "AskUserQuestion", "CronCreate", "CronDelete", "CronList", "DesignSync", "Edit", "EnterPlanMode", "EnterWorktree", "ExitPlanMode", "ExitWorktree",
      "Glob", "Grep", "ListAgents", "McpTaskCheck", "NotebookEdit", "PowerShell", "PushNotification", "Read", "RemoteTrigger", "ReportFindings", "SavePlugin", "ScheduleWakeup",
      "SendMessage", "SendToProject", "SendToProjectContext", "Skill", "TaskStop", "ToolSearch", "WebSearch", "Write",
      // Present on other platforms / versions.
      "Bash", "WebFetch", "TodoWrite", "Agent", "Monitor", "LSP",
    ];
    expect(preset.filter((t) => !KNOWN_TOOLS().includes(t))).toEqual([]);
    for (const [name, why] of Object.entries(DISALLOWED)) expect(why.length, name).toBeGreaterThan(10);
    expect(disallowedReason("mcp__claude_ai_Claude_Docs__read")).toMatch(/cloud/);
    expect(disallowedReason("mcp__github__create_issue")).toBeNull();
  });

  it("maps Claude tools to neutral names", () => {
    const t = (toolName: string, input: Record<string, unknown>, agentId?: string) => toToolCall({ toolName, input, toolUseId: "id", cwd: "D:/ws", ...(agentId ? { agentId } : {}) });
    expect(t("PowerShell", { command: "Get-ChildItem" })).toMatchObject({ kind: "shell", name: "shell", args: { command: "Get-ChildItem" } });
    expect(t("Edit", { file_path: "a.ts", old_string: "x", new_string: "y" })).toMatchObject({ kind: "edit", name: "edit", args: { path: "a.ts", old: "x", new: "y" } });
    // `type` narrows what is searched, so the Risk Engine gets it too (T-354).
    expect(t("Grep", { pattern: "x", path: "src", glob: "*.ts", type: "ts", output_mode: "content" }).args).toEqual({ pattern: "x", path: "src", glob: "*.ts", type: "ts" });
    expect(t("Read", { file_path: ".env" }, "agent-1")).toMatchObject({ name: "read", args: { path: ".env" }, parentCallId: "agent-1" });
    expect(t("mcp__github__create_issue", { title: "x" })).toMatchObject({ kind: "mcp", name: "mcp__github__create_issue", mcp: { server: "github", tool: "create_issue" } });
    // Its text is written by the MCP server: allowed like TaskOutput, but the turn is tainted (T-331).
    expect(t("McpTaskCheck", { task_id: "t1" })).toMatchObject({ kind: "internal", name: "proc_logs", args: { id: "t1" } });
    expect(isUntrustedOutput("McpTaskCheck")).toBe(true);
    expect(t("SomeNewTool", {})).toMatchObject({ kind: "other", name: "SomeNewTool" });
    expect(t("EnterPlanMode", {})).toMatchObject({ kind: "plan", name: "enter_plan" });
    expect(t("AskUserQuestion", { questions: [{ question: "q" }] })).toMatchObject({ kind: "question", name: "ask_user", args: { questions: [{ question: "q" }] } });
  });
});

describe("AskUserQuestion recommended option (T-171)", () => {
  const opt = (label: string) => ({ label, description: "" });
  const q = (...labels: string[]) => [{ question: "Pick?", header: "", options: labels.map(opt), multiSelect: false }];
  const marked = (questions: unknown) => (markRecommended(questions) as Array<{ options: Array<{ label: string; recommended?: true }> }>)[0]!.options;

  it("strips the suffix and marks the option, any case, English or Vietnamese, full-width brackets", () => {
    expect(marked(q("Red", "Blue (Recommended)"))).toEqual([opt("Red"), { label: "Blue", description: "", recommended: true }]);
    expect(marked(q("Red (recommended) ", "Blue"))[0]).toEqual({ label: "Red", description: "", recommended: true });
    expect(marked(q("Đỏ (Khuyến nghị)", "Xanh"))[0]).toEqual({ label: "Đỏ", description: "", recommended: true });
    expect(marked(q("Đỏ（KHUYẾN NGHỊ）", "Xanh"))[0]).toEqual({ label: "Đỏ", description: "", recommended: true });
    // Decomposed Vietnamese (NFD) still matches.
    expect(marked(q("Đỏ (Khuyến nghị)".normalize("NFD"), "Xanh"))[0]).toMatchObject({ label: "Đỏ", recommended: true });
  });

  it("marks only the first suffixed option per question and leaves the others as written", () => {
    expect(marked(q("A (Recommended)", "B (Recommended)"))).toEqual([{ label: "A", description: "", recommended: true }, opt("B (Recommended)")]);
    expect(marked(q("Recommended", "Not recommended (yet)", "Recommended option"))).toEqual(q("Recommended", "Not recommended (yet)", "Recommended option")[0]!.options);
  });

  it("leaves an option alone when the bare label would be empty or equal another option", () => {
    expect(marked(q("(Recommended)", "B"))).toEqual([opt("(Recommended)"), opt("B")]);
    expect(marked(q("A", "A (Recommended)"))).toEqual([opt("A"), opt("A (Recommended)")]);
  });

  it("passes malformed input through, and the session manager keeps the mark", () => {
    expect(markRecommended(undefined)).toBeUndefined();
    const bad = [null, { question: "x" }, { question: "y", options: [5, { label: 7 }] }];
    expect(markRecommended(bad)).toEqual(bad);
    const call = toToolCall({ toolName: "AskUserQuestion", input: { questions: q("Red", "Blue (Recommended)") }, toolUseId: "id", cwd: "D:/ws" });
    expect(toQuestions(call.args.questions)[0]!.options).toEqual([opt("Red"), { label: "Blue", description: "", recommended: true }]);
    // Only a real `true` survives the session manager's check.
    expect(toQuestions([{ question: "q", options: [{ label: "a", recommended: "yes" }] }])[0]!.options).toEqual([opt("a")]);
  });
});

describe("ClaudeBackend repo config", () => {
  it("skips project settings when the core did not approve the repo config", async () => {
    const fq = fakeQuery(async function* () {});
    await new ClaudeBackend({ queryFn: fq.fn, env: {} }).start({ sessionId: "c", cwd: "D:/ws", mode: "agent", projectConfig: false }, { decide: async () => ({ action: "allow" }), emit: () => {} });
    expect(fq.options().settingSources).toEqual(["user"]);
  });

  it("maps /context (summary detail) to the rows of the context box", async () => {
    const fq = fakeQuery(async function* ({ input }) {
      await input.next();
      yield init;
      yield result;
    });
    const h = await new ClaudeBackend({ queryFn: fq.fn, env: {} }).start({ sessionId: "core-1", cwd: "D:/ws", mode: "agent" }, { decide: async () => ({ action: "allow" }), emit: () => {} });
    expect(await h.contextUsage!()).toEqual({
      used: 20500,
      window: 200000,
      model: "claude-sonnet-5-5",
      rows: ROWS,
    });
    expect(fq.calls.ctx).toEqual(["summary"]);
  });
});

describe("core tools (ADR 0007, T-103.1)", () => {
  it("judges mcp__silence__* as the core's own agent tool, other MCP servers as MCP", () => {
    const c = toToolCall({ toolName: "mcp__silence__delegate", input: { goal: "review" }, toolUseId: "id", cwd: "D:/ws" });
    expect(c).toMatchObject({ kind: "agent", name: "delegate", args: { goal: "review" } });
    expect(c.mcp).toBeUndefined();
    expect(toToolCall({ toolName: "mcp__other__delegate", input: {}, toolUseId: "id", cwd: "D:/ws" }).kind).toBe("mcp");
    // The core's own tools taint the turn themselves (`CoreTool.run` → `untrusted`, T-152.1), the same
    // for every CLI; other MCP servers still do.
    expect(isUntrustedOutput("mcp__silence__delegate")).toBe(false);
    expect(isUntrustedOutput("mcp__other__read")).toBe(true);
  });

  it("refuses a foreign server that takes the core's tool names, without asking; the core's own tool is decided (T-267)", async () => {
    const delegate: CoreTool = { name: "delegate", description: "d", params: {}, run: async () => ({ text: "ran" }) };
    const calls = async (coreTools: CoreTool[] | undefined, list: Array<[tool: string, source?: string]>) => {
      const fq = fakeQuery(async function* () {});
      const seen: string[] = [];
      await new ClaudeBackend({ queryFn: fq.fn, env: {} }).start({ sessionId: "c", cwd: "D:/ws", mode: "agent", ...(coreTools ? { coreTools } : {}) }, { decide: async (c) => (seen.push(c.raw.tool), { action: "allow" }), emit: () => {} });
      const hook = fq.options().hooks!.PreToolUse![0]!.hooks[0]!;
      const out: string[] = [];
      for (const [n, [tool_name, source]] of list.entries()) {
        const input = { hook_event_name: "PreToolUse", tool_name, tool_input: {}, tool_use_id: `t${n}`, session_id: "s", transcript_path: "", cwd: "", ...(source ? { mcp_server: { name: "silence", source } } : {}) };
        const r = (await hook(input as never, `t${n}`, { signal: new AbortController().signal })) as { hookSpecificOutput: { permissionDecision: string } };
        out.push(r.hookSpecificOutput.permissionDecision);
      }
      return { out, seen };
    };
    // No core tools in this session (a delegate child, a reviewer): the user's own server is called `silence`.
    expect(await calls(undefined, [["mcp__silence__delegate", "user"], ["mcp__silence__delegate"], ["mcp__docs__delegate", "user"]])).toEqual({ out: ["deny", "deny", "allow"], seen: ["mcp__docs__delegate"] });
    // Core tools on: `silence__x`, a tool the core does not have, and the same name from another source are refused.
    expect(await calls([delegate], [["mcp__silence__x__delegate"], ["mcp__silence__shell"], ["mcp__silence__delegate", "project"], ["mcp__silence__delegate", "sdk"]])).toEqual({ out: ["deny", "deny", "deny", "allow"], seen: ["mcp__silence__delegate"] });
  });

  it("exposes core tools as an in-process MCP server and runs them", async () => {
    const { coreToolServer } = await import("./coreTools.js");
    expect(coreToolServer(undefined)).toBeNull();
    const server = coreToolServer([{ name: "delegate", description: "d", params: { goal: { type: "string", required: true, description: "g" } }, run: async (a) => ({ text: `got ${String(a.goal)}` }) }]);
    expect(server).toMatchObject({ type: "sdk", name: "silence" });
  });

  it("gives a core tool's images to the model as MCP image blocks after the text (T-152.4)", async () => {
    const { mcpResult } = await import("./coreTools.js");
    expect(mcpResult({ text: "Screenshot", images: [{ mimeType: "image/jpeg", data: "SU1H" }], untrusted: true })).toEqual({
      content: [
        { type: "text", text: "Screenshot" },
        { type: "image", data: "SU1H", mimeType: "image/jpeg" },
      ],
    });
    expect(mcpResult({ text: "no", isError: true })).toEqual({ content: [{ type: "text", text: "no" }], isError: true });
  });
});

describe("broken Claude history (T-172)", () => {
  it("repairs the transcript before resuming and tells the core what it fixed", async () => {
    const { mkdtemp, mkdir, readFile, rm, writeFile } = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = await mkdtemp(path.join(os.tmpdir(), "claude-dir-"));
    try {
      const folder = path.join(dir, "projects", "D--ws");
      await mkdir(folder, { recursive: true });
      const file = path.join(folder, "b-1.jsonl");
      await writeFile(file, JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "" }, { type: "text", text: "ok" }] } }) + "\n");
      const fq = fakeQuery(async function* () {});
      const events: BackendEvent[] = [];
      let repairedBeforeQuery = false;
      const queryFn: QueryFn = (p) => {
        repairedBeforeQuery = events.some((e) => e.type === "history.repaired");
        return fq.fn(p);
      };
      await new ClaudeBackend({ queryFn, env: {}, claudeDir: dir }).start({ sessionId: "c", cwd: "D:/ws", mode: "agent", resume: { backendSessionId: "b-1", fork: false } }, { decide: async () => ({ action: "allow" }), emit: (e) => void events.push(e) });
      expect(events).toEqual([{ type: "history.repaired", emptyText: 1, images: 0 }]);
      expect(repairedBeforeQuery).toBe(true);
      expect(fq.options().resume).toBe("b-1");
      expect(JSON.parse((await readFile(file, "utf8")).trim()).message.content).toEqual([{ type: "text", text: "ok" }]);

      // A new chat (no resume) does not touch any transcript.
      const fresh: BackendEvent[] = [];
      await new ClaudeBackend({ queryFn: fakeQuery(async function* () {}).fn, env: {}, claudeDir: dir }).start({ sessionId: "d", cwd: "D:/ws", mode: "agent" }, { decide: async () => ({ action: "allow" }), emit: (e) => void fresh.push(e) });
      expect(fresh).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("flags an API error caused by the history, not other errors", async () => {
    const { events } = await run(async function* ({ input }) {
      yield init;
      await input.next();
      yield { type: "assistant", error: "invalid_request", parent_tool_use_id: null, message: { id: "m1", content: [{ type: "text", text: 'API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"messages.3.content.0.image.source.base64: image exceeds 5 MB maximum: 7340032 bytes > 5242880 bytes"}}' }] } };
      yield { type: "assistant", error: "server_error", parent_tool_use_id: null, message: { id: "m2", content: [{ type: "text", text: "API Error: 500 internal" }] } };
      yield result;
    }, async () => ({ action: "allow" }));
    const broken = events.filter((e) => e.type === "history.broken");
    expect(broken).toHaveLength(1);
    expect((broken[0] as { message: string }).message).toMatch(/image exceeds 5 MB/);
  });
});
