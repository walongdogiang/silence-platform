// T-348: what the AI says with `update_steps` reaches the client as a `steps` event of the turn it belongs to, and nothing else.
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, Decision, StartOptions, ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { STEPS_TOOL } from "../steps/steps.js";
import type { ClientEvent } from "./manager.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

async function setup(mode: "agent" | "ask" = "agent") {
  let cli!: { opts: StartOptions; hooks: BackendHooks };
  let sent: () => void = () => undefined;
  const backend: Backend = {
    info: fakeInfo("claude", { decide: "callback" }),
    start: async (opts, hooks) => {
      cli = { opts, hooks };
      return {
        send: async () => {
          hooks.emit({ type: "ready", backendSessionId: "b1", model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
          sent();
        },
        interrupt: async () => undefined,
        close: async () => undefined,
      };
    },
  };
  const core = createCoreWithSessions({ host: "test", dataDir: tmp("steps-data-"), home: tmp("steps-home-"), sessions: { backends: { claude: backend }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("steps-claude-") } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const c = new RpcClient(b);
  const events: ClientEvent[] = [];
  c.onNotification((method, params) => {
    if (method === "session.event") events.push((params as { event: ClientEvent }).event);
  });
  const { session_id: sid } = await c.call<{ session_id: string }>("session.create", { workspace: tmp("steps-ws-"), mode, permission: "manual" });
  const prompt = async (text: string) => {
    const sending = new Promise<void>((r) => (sent = r));
    await c.call("session.prompt", { session_id: sid, text });
    await sending;
  };
  let n = 0;
  /** One call as the CLIs make it: decided, started, run, ended. */
  const call = async (args: Record<string, unknown>, parentCallId?: string): Promise<{ d: Decision; text?: string }> => {
    const callId = `s${++n}`;
    const tool: ToolCall = { callId, kind: "agent", name: STEPS_TOOL, args, raw: { tool: `mcp__silence__${STEPS_TOOL}`, input: args }, cwd: "", ...(parentCallId ? { parentCallId } : {}) };
    const d = await cli.hooks.decide(tool);
    if (d.action !== "allow") {
      cli.hooks.emit({ type: "tool.end", callId, ok: false, output: "denied", untrusted: false });
      return { d };
    }
    cli.hooks.emit({ type: "tool.start", callId, name: STEPS_TOOL, args });
    const r = await cli.opts.coreTools!.find((t) => t.name === STEPS_TOOL)!.run(args);
    cli.hooks.emit({ type: "tool.end", callId, ok: !r.isError, output: r.text, untrusted: false });
    return { d, text: r.text };
  };
  const end = async () => {
    cli.hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await expect.poll(() => events.at(-1)?.type).toBe("done");
  };
  const tool = (callId: string, name: string, args: Record<string, unknown>, ok = true) => {
    cli.hooks.emit({ type: "tool.start", callId, name, args });
    cli.hooks.emit({ type: "tool.end", callId, ok, output: "", untrusted: false });
  };
  const shown = () => events.filter((e) => e.type === "steps").map((e) => ({ steps: e.steps, current: e.current }));
  const records = async () => (await c.call<{ records: Array<{ type: string; summary?: string }> }>("session.history", { session_id: sid, all: true })).records;
  /** The AI asks for a command that waits for the user, who then says yes. */
  const ask = async (command: string) => {
    const callId = `s${++n}`;
    const d = cli.hooks.decide({ callId, kind: "shell", name: "shell", args: { command }, raw: { tool: "Bash", input: { command } }, cwd: "" });
    await expect.poll(() => events.at(-1)?.type).toBe("permission");
    const before = events.length;
    const card = events.at(-1) as Extract<ClientEvent, { type: "permission" }>;
    return { before, callId, no: async () => (await c.call("session.permission", { session_id: sid, request_id: card.request_id, decision: "deny" }), await d), yes: async () => (await c.call("session.permission", { session_id: sid, request_id: card.request_id, decision: "allow_once" }), await d) };
  };
  return { prompt, call, tool, ask, end, shown, events, records, core };
}

describe("update_steps in a chat (T-348)", () => {
  it.each(["agent", "ask"] as const)("shows the list with no card and no tool row (%s, Manual)", async (mode) => {
    const t = await setup(mode);
    await t.prompt("go");
    await t.call({ steps: ["Read", "Write"], current: "1" });
    await t.call({ current: "2" });
    await t.call({ current: "done" });
    expect(t.shown()).toEqual([0, 1, 2].map((current) => ({ steps: ["Read", "Write"], current })));
    await t.end();
    expect(t.events.filter((e) => ["permission", "tool_start", "tool_end"].includes(e.type))).toEqual([]);
    expect((await t.records()).filter((r) => r.type === "tool")).toEqual([]);
  });

  it("a sub-agent cannot change the list", async () => {
    const t = await setup();
    await t.prompt("go");
    await t.call({ steps: ["Read", "Write"], current: "1" });
    expect((await t.call({ steps: ["Mine"], current: "1" }, "agent-1")).d).toMatchObject({ action: "deny" });
    expect(t.shown()).toHaveLength(1);
  });

  it("a call with a mistake is told to the client, whose text before and after it stays apart", async () => {
    const t = await setup();
    await t.prompt("go");
    await t.call({ current: "1" });
    expect(t.shown()).toEqual([]);
    expect(t.events.filter((e) => e.type === "tool_end")).toMatchObject([{ name: STEPS_TOOL, ok: false }]);
    await t.end();
    expect((await t.records()).filter((r) => r.type === "tool")).toEqual([]);
  });

  it("a list ends with its turn: a late call shows nothing, and the next turn starts without one", async () => {
    const t = await setup();
    await t.prompt("go");
    await t.call({ steps: ["Read", "Write"], current: "2" });
    await t.end();
    expect((await t.call({ current: "1" })).text).toMatch(/turn is over/);
    await t.prompt("something else");
    expect((await t.call({ current: "1" })).text).toMatch(/no list yet/);
    expect(t.shown()).toHaveLength(2); // as it was told, and once more at the end of its turn with the times
  });

  it("says what was done in each step, and stops the clock at the end (T-396)", async () => {
    const t = await setup();
    await t.prompt("three things");
    await t.call({ intro: "I fix it and test it.", steps: ["fix", "test"], current: "1" });
    t.tool("e1", "edit", { path: "a.ts" });
    await t.call({ current: "2" });
    t.tool("c1", "shell", { command: "pnpm test" }, false);
    await t.end();
    const last = t.events.filter((e) => e.type === "steps").at(-1)!;
    expect(last).toMatchObject({ intro: "I fix it and test it.", current: 1, work: [{ files: ["a.ts"], commands: [] }, { files: [], commands: [{ text: "pnpm test", ok: false }] }] });
    expect(last.work[1]).not.toHaveProperty("since");
    expect(t.events.at(-1)!.type).toBe("done");
  });

  it("counts an update it refused as no step, and a command the user refused as not run (T-396)", async () => {
    const t = await setup();
    await t.prompt("two things");
    await t.call({ steps: ["fix", "test"], current: "1" });
    expect((await t.call({ current: "4" })).text).toMatch(/from 1 to 2/);
    t.tool("e1", "edit", { path: "a.ts" });
    const { callId, no } = await t.ask("npm install left-pad");
    expect((await no()).action).toBe("deny");
    t.tool(callId, "shell", { command: "npm install left-pad" }, false); // Codex tells of it all the same
    await t.end();
    const last = t.events.filter((e) => e.type === "steps").at(-1)!;
    expect(last.work).toMatchObject([{ files: ["a.ts"], commands: [] }, null]);
  });

  it("tells the clients when the clock stops for a card and when it goes on (T-396)", async () => {
    const t = await setup();
    await t.prompt("two things");
    await t.call({ steps: ["fix", "test"], current: "1" });
    const { before, yes } = await t.ask("npm install left-pad");
    const last = (from: ClientEvent[]) => from.filter((e) => e.type === "steps").at(-1);
    expect(last(t.events)!.work[0]).not.toHaveProperty("since");
    expect((await yes()).action).toBe("allow");
    await expect.poll(() => last(t.events.slice(before))?.work[0]).toHaveProperty("since");
    await t.end();
    // Only the list the AI sent is a new one: the others come in the middle of what it writes.
    expect(t.events.filter((e) => e.type === "steps").map((e) => e.clock)).toEqual([undefined, true, true, true]);
  });
});
