// The shared ACP session with the smallest agent there can be, one that is not agy (T-367.4). In memory: no process, no model.
import { describe, expect, it } from "vitest";
import type { BackendEvent, CoreTool, Decision, StartOptions, ToolCall, UserMessage } from "../../types.js";
import { FakeServer } from "../fakeServer.testkit.js";
import { CoreToolPipe } from "./coreToolPipe.js";
import type { AcpPermissionOption, AcpToolCall } from "./protocol.js";
import { AcpSession, DENIED_PROMPT_HEAD } from "./session.js";

type Msg = Record<string, unknown>;
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const OPTIONS = [{ optionId: "always", kind: "allow_always" }, { optionId: "yes", kind: "allow_once" }, { optionId: "no", kind: "reject_once" }];
const chosen = (optionId: string) => ({ outcome: { outcome: "selected", optionId } });
const CANCELLED = { outcome: { outcome: "cancelled" } };
const RUN = { toolCallId: "c1", kind: "execute", rawInput: { command: "npm test" } };

class PlainSession extends AcpSession {
  resend = 0;
  readonly ranUnasked: string[] = [];
  protected judge(t: AcpToolCall, options: AcpPermissionOption[]) {
    const call: ToolCall = { callId: String(t.toolCallId), kind: "shell", name: "shell", args: t.rawInput ?? {}, raw: { tool: "shell", input: t.rawInput ?? {} }, cwd: this.start.cwd };
    return t.name === "core" ? this.askCore("echo", { ...call, args: {} }, options) : this.ask(call, options).then((r) => r.outcome);
  }
  protected row(t: AcpToolCall) {
    return { name: String(t.kind), args: t.rawInput ?? {} };
  }
  protected result(t: AcpToolCall) {
    if (t.rawOutput === "unreadable") throw new Error("unreadable");
    return { output: String(t.rawOutput ?? ""), untrusted: false };
  }
  protected unasked(t: AcpToolCall) {
    this.ranUnasked.push(`${t.toolCallId} ${t.status}`);
    if (t.kind === "execute") this.broken("it ran a command without asking");
  }
  protected resendLimit() {
    return this.resend;
  }
  protected promptFailed(message: string) {
    this.emit({ type: "error", code: "internal", message, retryable: false });
    this.endTurn("error");
  }
  async send(msg: UserMessage) {
    this.beginTurn();
    this.prompt(msg.text, msg.images);
  }
  async open(resume?: string) {
    const res = resume ? await this.loadSession(resume, { cwd: this.start.cwd }) : await this.newSession({ cwd: this.start.cwd });
    this.readConfig(res, { model: "llm", effort: "reasoning_effort" }, true);
  }
  withTools(tools: CoreTool[]) {
    return (this.pipe = new CoreToolPipe(tools));
  }
}

async function chat(decide: (c: ToolCall) => Promise<Decision> = async () => ({ action: "allow" }), start: Partial<StartOptions> = {}, resume?: string) {
  const srv = new FakeServer();
  let running: ((m: Msg) => void) | undefined;
  srv.handlers.set("session/new", () => ({
    sessionId: "s1",
    configOptions: [{ id: "llm", currentValue: "a", options: [{ value: "a", name: "A" }, { value: "b", name: "B" }] }, { id: "reasoning_effort", currentValue: "low", options: [{ value: "low" }, { value: "high" }] }],
  }));
  srv.handlers.set("session/load", () => {
    // The second one names no session: only that a session is being loaded tells it from output.
    for (const id of [{ sessionId: "old" }, {}]) srv.notify("session/update", { ...id, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "said before" } } });
    return {};
  });
  srv.handlers.set("session/prompt", () => new Promise<Msg>((r) => (running = r)));
  const events: BackendEvent[] = [];
  const s = new PlainSession(srv.proc(), { process: "plain --acp", name: "Plain" }, { sessionId: "core1", cwd: "C:/repo", mode: "agent", ...start }, { decide, emit: (e) => events.push(e) });
  await s.open(resume);
  return {
    s, srv, events,
    ask: async (toolCall: unknown = RUN, options: unknown = OPTIONS) => (await srv.request("session/request_permission", { sessionId: "s1", toolCall, options })).result,
    update: (u: Msg) => srv.notify("session/update", { sessionId: "s1", update: u }),
    end: async (stopReason = "end_turn") => (running!({ stopReason }), tick()),
    prompts: () => srv.sent("session/prompt").map((m) => ((m.params as Msg).prompt as Array<{ text: string }>)[0]!.text),
    ends: () => events.flatMap((e) => (e.type === "turn.end" ? [e.stop] : [])),
  };
}

/** `decide` whose answers the test gives by hand. */
function byHand() {
  const waiting: Array<(d: Decision) => void> = [];
  return { waiting, decide: () => new Promise<Decision>((r) => waiting.push(r)) };
}

describe("a permission request", () => {
  it("allowed: once, never always; refused, changed or failed: rejected", async () => {
    const answers: Array<() => Promise<Decision>> = [
      async () => ({ action: "allow" }),
      async () => ({ action: "deny", reason: "no" }),
      async () => ({ action: "modify", args: {} }) as unknown as Decision,
      async () => { throw new Error("the core is gone"); },
    ];
    const t = await chat(() => answers.shift()!());
    await t.s.send({ text: "go" });
    expect([await t.ask(), await t.ask(), await t.ask(), await t.ask()]).toEqual([chosen("yes"), chosen("no"), chosen("no"), chosen("no")]);
  });

  it("an agent that offers only `allow_always` gets a refusal", async () => {
    const t = await chat();
    await t.s.send({ text: "go" });
    expect(await t.ask(RUN, OPTIONS.filter((o) => o.kind !== "allow_once"))).toEqual(chosen("no"));
  });

  it("an approval that comes after its turn, into the next one or after Stop runs nothing", async () => {
    const { waiting, decide } = byHand();
    const t = await chat(decide);
    await t.s.send({ text: "one" });
    const [late, later] = [t.ask(), t.ask()];
    await tick();
    await t.end();
    waiting[0]!({ action: "allow" });
    expect(await late).toEqual(CANCELLED);
    await t.s.send({ text: "two" });
    waiting[1]!({ action: "allow" });
    expect(await later).toEqual(CANCELLED);
    const stopped = t.ask();
    await tick();
    await t.s.interrupt();
    waiting[2]!({ action: "allow" });
    expect(await stopped).toEqual(CANCELLED);
    expect(await t.ask()).toEqual(CANCELLED); // not even asked
    expect(waiting).toHaveLength(3);
  });

  it("of another session is cancelled, and any other request is an error", async () => {
    const t = await chat(async () => { throw new Error("must not be asked"); });
    await t.s.send({ text: "go" });
    expect((await t.srv.request("session/request_permission", { sessionId: "other", toolCall: RUN, options: OPTIONS })).result).toEqual(CANCELLED);
    expect(await t.srv.request("fs/write_text_file", { sessionId: "s1", path: "x", content: "y" })).toMatchObject({ error: { code: -32601 } });
  });

  it("a core tool: a refusal is the tool's answer, and an approval that comes too late leaves nothing to run", async () => {
    const { waiting, decide } = byHand();
    const t = await chat(decide);
    const ran: number[] = [];
    const pipe = t.s.withTools([{ name: "echo", description: "", params: {}, run: async () => (ran.push(1), { text: "done" }) }]);
    const call = { toolCallId: "core", name: "core" };
    await t.s.send({ text: "one" });
    const refused = t.ask(call);
    await tick();
    waiting[0]!({ action: "deny", reason: "not now" });
    expect(await refused).toEqual(chosen("yes"));
    expect(await pipe.call("echo", {})).toMatchObject({ isError: true, text: expect.stringContaining("not now") as string });
    const late = t.ask(call);
    await tick();
    await t.end();
    await t.s.send({ text: "two" });
    waiting[1]!({ action: "allow" });
    expect(await late).toEqual(CANCELLED);
    expect(await pipe.call("echo", {})).toMatchObject({ isError: true });
    const stopped = t.ask(call);
    await tick();
    await t.s.interrupt();
    waiting[2]!({ action: "allow" });
    expect(await stopped).toEqual(CANCELLED);
    expect(await pipe.call("echo", {})).toMatchObject({ isError: true });
    expect(ran).toEqual([]);
  });

  it("a core tool that no ticket can stop is refused, not let through", async () => {
    const t = await chat();
    const call = { toolCallId: "core", name: "core" };
    await t.s.send({ text: "go" });
    expect(await t.ask(call)).toEqual(chosen("no")); // no pipe
    t.s.withTools([{ name: "other", description: "", params: {}, run: async () => ({ text: "" }) }]);
    expect(await t.ask(call)).toEqual(chosen("no")); // not a tool of the pipe
    const asked: ToolCall[] = [];
    const u = await chat(async (c) => (asked.push(c), { action: "allow" }));
    u.s.withTools([{ name: "echo", description: "", params: {}, run: async () => ({ text: "" }) }]);
    await u.s.send({ text: "go" });
    expect(await u.ask(call, OPTIONS.filter((o) => o.kind !== "allow_once"))).toEqual(chosen("no"));
    expect(asked).toEqual([]);
  });
});

describe("a turn", () => {
  it("shows text and calls, and says when a call that ended had never asked, also a failed one", async () => {
    const t = await chat();
    await t.s.send({ text: "go" });
    t.update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Look." } });
    for (const [id, status] of [["r1", "completed"], ["r2", "failed"]]) t.update({ sessionUpdate: "tool_call", toolCallId: id, kind: "read", rawInput: { path: "a" }, status, rawOutput: "x" });
    await t.end();
    expect(t.events.map((e) => e.type)).toEqual(["text.delta", "message", "tool.start", "tool.end", "tool.start", "tool.end", "turn.end"]);
    expect(t.s.ranUnasked).toEqual(["r1 completed", "r2 failed"]);
    await t.s.send({ text: "more" });
    await t.ask();
    t.update({ sessionUpdate: "tool_call_update", ...RUN, status: "completed" });
    await tick();
    expect(t.s.ranUnasked).toHaveLength(2);
    t.update({ sessionUpdate: "tool_call_update", ...RUN, toolCallId: "c2", status: "completed" });
    await tick();
    expect(t.events.slice(-2)).toMatchObject([{ type: "error", code: "unsupported" }, { type: "turn.end", stop: "error" }]);
    expect(t.srv.sent("session/cancel")).toHaveLength(1);
    expect(t.srv.killed).toBe(true);
  });

  it("a call that never asked is seen even when its result cannot be read", async () => {
    const t = await chat();
    await t.s.send({ text: "go" });
    t.update({ sessionUpdate: "tool_call", ...RUN, status: "completed", rawOutput: "unreadable" });
    await tick();
    expect(t.s.ranUnasked).toEqual(["c1 completed"]);
    expect(t.ends()).toEqual(["error"]);
  });

  it("a quiet refusal is not told to the agent (T-228)", async () => {
    const t = await chat(async () => ({ action: "deny", reason: "the chat moves", quiet: true }));
    t.s.resend = 3;
    await t.s.send({ text: "go" });
    expect(await t.ask()).toEqual(chosen("no"));
    await t.end();
    expect(t.prompts()).toEqual(["go"]);
  });

  it("the reasons of refused calls go out only to an agent that needs them, and only so often", async () => {
    const t = await chat(async () => ({ action: "deny", reason: "read-only" }));
    await t.s.send({ text: "go" });
    await t.ask();
    await t.end();
    expect(t.prompts()).toEqual(["go"]);
    t.s.resend = 1;
    await t.s.send({ text: "again" });
    await t.ask();
    await t.end("cancelled");
    expect(t.prompts().at(-1)).toBe(`${DENIED_PROMPT_HEAD}\n- shell \`npm test\`: read-only\n\nDo not retry them. Continue the task without them and give your answer.`);
    await t.ask();
    await t.end();
    expect(t.prompts()).toHaveLength(3);
    expect(t.ends()).toEqual(["completed", "completed"]);
  });

  it("nothing is sent once the repository's own config is not approved, and the message names the agent", async () => {
    const t = await chat(undefined, { repoConfigOk: async () => false });
    await t.s.send({ text: "go" });
    await tick();
    expect(t.prompts()).toEqual([]);
    expect(t.events).toMatchObject([{ type: "error", code: "unsupported", message: expect.stringContaining("What this repository makes Plain run") as string }, { type: "turn.end", stop: "error" }]);
  });

  it("a chat closed while the core looks at the config sends nothing and reports nothing", async () => {
    let answer!: (ok: boolean) => void;
    const t = await chat(undefined, { repoConfigOk: () => new Promise((r) => (answer = r)) });
    await t.s.send({ text: "go" });
    await t.s.close();
    answer(true);
    await tick();
    expect(t.prompts()).toEqual([]);
    expect(t.events).toEqual([]);
  });

  it("the history a loaded session replays is not output, and its process dying in a turn ends it with a way back", async () => {
    const t = await chat(undefined, {}, "old");
    expect(t.events).toEqual([]);
    await t.s.send({ text: "go" });
    await tick();
    expect(t.s.exited()).toBeUndefined();
    t.srv.exit(3);
    await tick();
    expect(t.events).toMatchObject([{ type: "error", code: "backend_crashed", message: expect.stringContaining("plain --acp exited with code 3") as string }, { type: "turn.end", stop: "error" }]);
    expect(t.s.exited()).toEqual({ resume: { backendSessionId: "old", fork: false } });
  });

  it("model and thinking level go out under this agent's own names, and only when they change", async () => {
    const t = await chat();
    expect(await t.s.models()).toMatchObject([{ id: "a", isDefault: true, efforts: ["low", "high"], defaultEffort: "low" }, { id: "b" }]);
    await t.s.setModel("b", "high");
    await t.s.setModel("b", "high");
    expect(t.srv.sent("session/set_config_option").map((m) => m.params)).toEqual([{ sessionId: "s1", configId: "llm", value: "b" }, { sessionId: "s1", configId: "reasoning_effort", value: "high" }]);
  });
});
