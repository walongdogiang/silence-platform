import { describe, expect, it } from "vitest";
import type { Unasked, UnaskedHow } from "../../permissions/unasked.js";
import { DENIED_PROMPT_HEAD } from "../shared/acp/session.js";
import { type BackendEvent, CannotResume, CliNotFoundError, type Decision, LoginNeeded, type StartOptions, type ToolCall } from "../types.js";
import { CANCELLED, type FakeAi, fakeAcp, NO, OPTIONS, tick, YES } from "./acp.testkit.js";
import { AcpBackend } from "./index.js";

const START: StartOptions = { sessionId: "chat", cwd: process.cwd(), mode: "agent" };
const RUN = { toolCallId: "c1", kind: "execute", title: "Run", rawInput: { command: "npm test" } };
const text = (t: string) => [{ type: "content", content: { type: "text", text: t } }];

async function open(o: Parameters<typeof fakeAcp>[0] & { start?: Partial<StartOptions>; decide?: (c: ToolCall) => Decision | Promise<Decision>; unasked?: (c: ToolCall[], how?: UnaskedHow) => Unasked } = {}) {
  const kit = fakeAcp(o);
  const events: BackendEvent[] = [];
  const asked: ToolCall[] = [];
  const ran: ToolCall[][] = [];
  const hows: Array<UnaskedHow | undefined> = [];
  const chat = await kit.backend.start({ ...START, ...o.start }, {
    decide: async (c) => (asked.push(c), (await o.decide?.(c)) ?? { action: "allow" }),
    emit: (e) => events.push(e),
    unasked: (c, how) => (ran.push(c), hows.push(how), o.unasked?.(c, how) ?? { action: "go_on" }),
  });
  const of = <T extends BackendEvent["type"]>(type: T) => events.filter((e): e is Extract<BackendEvent, { type: T }> => e.type === type);
  return { ...kit, ai: kit.last(), chat, events, asked, ran, hows, of };
}
const sets = (ai: FakeAi) => ai.sent("session/set_config_option").map((m) => [(m.params as Record<string, unknown>).configId, (m.params as Record<string, unknown>).value]);

describe("opening (T-367.5)", () => {
  it("sets the checked mode, and finds model and thinking level by what they are, not by their id", async () => {
    const { ai, chat, of } = await open({ start: { model: "small", effort: "low" } });
    expect(sets(ai)).toEqual([["model", "small"], ["reasoning", "low"], ["mode", "ask"]]);
    expect(await chat.models!()).toEqual([{ id: "big", label: "Big", efforts: ["low", "high"], defaultEffort: "high", isDefault: true }, { id: "small", label: "Small", efforts: ["low", "high"], defaultEffort: "high" }]);
    expect(of("ready")).toMatchObject([{ backendSessionId: "s1", model: "small", backendVersion: "9.9", tools: [] }]);
    expect(ai.sent("session/new")[0]!.params).toEqual({ cwd: START.cwd, mcpServers: [] });
  });

  it("an AI with the older `modes`, and one without any", async () => {
    const modes = { currentModeId: "auto", availableModes: [{ id: "auto" }, { id: "ask" }] };
    const old = await open({ setup: (f) => f.handlers.set("session/new", () => ({ sessionId: "s1", modes })) });
    expect(old.ai.sent("session/set_mode")[0]!.params).toEqual({ sessionId: "s1", modeId: "ask" });
    const none = await open({ ai: { mode: undefined as never }, setup: (f) => f.handlers.set("session/new", () => ({ sessionId: "s1" })) });
    expect([none.ai.sent("session/set_mode"), await none.chat.models!()]).toEqual([[], []]);
  });

  it.each<[string, Parameters<typeof fakeAcp>[0], RegExp]>([
    ["a mode that is gone", { ai: { mode: "strict" } }, /"strict" is gone/],
    ["modes nobody checked", { ai: { mode: undefined as never } }, /check it again/],
    ["a mode it does not take", { setup: (f) => f.handlers.set("session/set_config_option", () => ({ configOptions: f.options() })) }, /does not take the mode "ask"/],
    ["a mode it says nothing about", { setup: (f) => f.handlers.set("session/set_config_option", () => ({})) }, /does not say that it took it/],
    ["another version of the protocol", { setup: (f) => f.handlers.set("initialize", () => ({ protocolVersion: 2 })) }, /version 2/],
    ["no session", { setup: (f) => f.handlers.set("session/new", () => ({})) }, /opened no session/],
    ["no answer", { opts: { openMs: 40 }, setup: (f) => f.handlers.set("session/new", () => new Promise(() => {})) }, /did not open a session/],
  ])("does not open with %s, and leaves no process", async (_n, o, why) => {
    const kit = fakeAcp(o);
    const events: BackendEvent[] = [];
    await expect(kit.backend.start(START, { decide: async () => ({ action: "allow" }), emit: (e) => events.push(e) })).rejects.toThrow(why);
    expect([kit.last().stopped, events, kit.backend.blocked]).toEqual([1, [], undefined]);
  });

  it("says who is not signed in, not there, or cannot go on", async () => {
    const hooks = { decide: async (): Promise<Decision> => ({ action: "allow" }), emit: () => {} };
    const out = fakeAcp({ setup: (f) => f.handlers.set("session/new", () => Promise.reject(new Error("Authentication required"))) });
    await expect(out.backend.start(START, hooks)).rejects.toBeInstanceOf(LoginNeeded);
    const gone = new AcpBackend({ id: "acp-x", name: "X", command: "no-such-program-5ilence", args: [] });
    await expect(gone.start(START, hooks)).rejects.toBeInstanceOf(CliNotFoundError);
    expect(await gone.installed()).toBe(false);
    const { backend, made } = fakeAcp();
    await expect(backend.start({ ...START, resume: { backendSessionId: "s0", fork: false } }, hooks)).rejects.toBeInstanceOf(CannotResume);
    await expect(backend.start({ ...START, projectConfig: false }, hooks)).rejects.toThrow(/own configuration/);
    expect(made).toEqual([]);
  });
});

describe("asking", () => {
  it("passes the call to the core and answers once, never for always", async () => {
    const t = await open({ decide: (c) => (c.args.command === "npm test" ? { action: "allow" } : { action: "deny", reason: "no" }) });
    await t.chat.send({ text: "hi" });
    expect(await t.ai.ask(RUN)).toEqual(YES);
    expect(await t.ai.ask({ ...RUN, toolCallId: "c2", rawInput: { command: "rm x" } })).toEqual(NO);
    expect(await t.ai.ask({ ...RUN, toolCallId: "c3" }, [OPTIONS[0]!, OPTIONS[2]!])).toEqual(NO);
    expect(t.asked[0]).toMatchObject({ callId: "c1", kind: "shell", raw: { tool: "acp-foo__shell" }, cwd: START.cwd });
  });

  it("puts the request together with what was sent before it (Codex sends the change only there)", async () => {
    const t = await open();
    await t.chat.send({ text: "hi" });
    t.ai.update({ sessionUpdate: "tool_call", toolCallId: "e", kind: "edit", status: "pending", content: [{ type: "diff", path: "a.txt", oldText: "1", newText: "2" }] });
    await tick();
    expect(await t.ai.ask({ toolCallId: "e", locations: [{ path: "a.txt" }] })).toEqual(YES);
    expect(t.asked[0]).toMatchObject({ kind: "edit", args: { path: "a.txt", old: "1", new: "2" } });
  });

  it("asks about each file of a request; one refusal refuses all", async () => {
    const t = await open({ decide: (c) => (c.args.path === "b" ? { action: "deny", reason: "not b" } : { action: "allow" }) });
    await t.chat.send({ text: "hi" });
    const content = ["a", "b", "c"].map((path) => ({ type: "diff", path, oldText: "1", newText: "2" }));
    expect(await t.ai.ask({ toolCallId: "e", kind: "edit", content })).toEqual(NO);
    expect(t.asked.map((c) => c.args.path)).toEqual(["a", "b"]);
  });

  it("refuses to change its mode and names kept for 5ilence without asking the user", async () => {
    const t = await open();
    await t.chat.send({ text: "hi" });
    expect(await t.ai.ask({ toolCallId: "m", kind: "switch_mode", title: "Exit plan" })).toEqual(NO);
    expect(await t.ai.ask({ toolCallId: "n", kind: "other", name: "mcp__silence__browser_open" })).toEqual(NO);
    expect(t.asked).toEqual([]);
  });

  it("other requests of the AI get an error", async () => {
    const t = await open();
    expect(await t.ai.request("fs/write_text_file", { path: "x" })).toMatchObject({ error: { code: -32601 } });
  });
});

describe("what it did without asking", () => {
  const over = (id: string, more: object = {}, status = "completed") => ({ sessionUpdate: "tool_call_update", toolCallId: id, status, ...more });
  const begin = (id: string, more: object = {}) => ({ sessionUpdate: "tool_call", toolCallId: id, kind: "execute", status: "pending", ...more });

  it("is told to the core with everything known of the call", async () => {
    const t = await open();
    await t.chat.send({ text: "hi" });
    t.ai.update(begin("c", { rawInput: {} }));
    t.ai.update(over("c", { rawInput: { command: "ls" } }, "in_progress"));
    t.ai.update(over("c"));
    await tick();
    expect(t.ran.map((c) => c[0]!.args)).toEqual([{ command: "ls" }]);
    expect(t.of("tool.start")).toMatchObject([{ name: "shell", args: { command: "ls" } }]);
    expect(t.of("tool.end")).toMatchObject([{ callId: "c", ok: true }]);
    t.ai.end("end_turn");
    await tick();
    expect(t.of("turn.end")).toMatchObject([{ stop: "completed" }]);
  });

  it("a call that failed ran only when it has an exit code", async () => {
    const t = await open();
    await t.chat.send({ text: "hi" });
    t.ai.update(begin("a", { rawInput: { command: "rm x" } }));
    t.ai.update(over("a", {}, "failed"));
    t.ai.update(begin("b", { rawInput: { command: "rm y" } }));
    t.ai.update(over("b", { rawOutput: { exit_code: 1 } }, "failed"));
    await tick();
    expect(t.ran.map((c) => c[0]!.args.command)).toEqual(["rm y"]);
  });

  it("`off` ends the turn and the AI, in every chat", async () => {
    const t = await open({ unasked: () => ({ action: "off" }) });
    const other = await t.backend.start(START, { decide: async () => ({ action: "allow" }), emit: (e) => t.events.push(e) });
    await t.chat.send({ text: "hi" });
    t.ai.update(begin("c", { rawInput: { command: "rm x" } }));
    t.ai.update(over("c"));
    await tick();
    expect(t.of("error")).toMatchObject([{ message: expect.stringMatching(/^Foo did this without asking: rm x\. .*until it is checked again/) }]);
    expect(t.of("turn.end")).toMatchObject([{ stop: "error" }]);
    expect([t.ai.stopped, t.chat.exited!()]).toEqual([1, {}]);
    await expect(t.backend.start(START, { decide: async () => ({ action: "allow" }), emit: () => {} })).rejects.toThrow(/without asking: rm x/);
    await other.send({ text: "go on" });
    expect(t.of("turn.end")).toHaveLength(2);
    expect(t.made[1]!.sent("session/prompt")).toEqual([]);
  });

  it("`stop` ends the turn, not the AI", async () => {
    const t = await open({ unasked: () => ({ action: "stop", why: "your rule X forbids it" }) });
    await t.chat.send({ text: "hi" });
    t.ai.update(begin("c", { kind: "read", rawInput: { path: ".env" } }));
    t.ai.update(over("c"));
    await tick();
    expect(t.of("error")).toMatchObject([{ message: expect.stringMatching(/your rule X forbids it: read \.env/) }]);
    expect([t.backend.blocked, t.chat.exited!()]).toEqual([undefined, {}]);
  });

  it("without an answer of the core, what changes something counts as a breach", async () => {
    const t = await open({ unasked: () => { throw new Error("disk full"); } });
    await t.chat.send({ text: "hi" });
    t.ai.update(begin("r", { kind: "read", rawInput: { path: "a" } }));
    t.ai.update(over("r"));
    await tick();
    expect(t.backend.blocked).toBeUndefined();
    t.ai.update(begin("c", { rawInput: { command: "ls" } }));
    t.ai.update(over("c"));
    await tick();
    expect(t.backend.blocked).toMatch(/without asking: ls/);
  });

  it("what was allowed is not told, another command under the same request is, and one that was refused too", async () => {
    const t = await open({ decide: (c) => (c.args.command === "rm x" ? { action: "deny", reason: "no" } : { action: "allow" }) });
    await t.chat.send({ text: "hi" });
    await t.ai.ask({ ...RUN, toolCallId: "a" });
    t.ai.update(over("a", { rawInput: { command: "npm test" }, content: text("ok") }));
    await t.ai.ask({ ...RUN, toolCallId: "b" });
    t.ai.update(over("b", { rawInput: { command: "npm test && git push" } }));
    await t.ai.ask({ ...RUN, toolCallId: "c", rawInput: { command: "rm x" } });
    t.ai.update(over("c", {}, "failed"));
    await t.ai.ask({ ...RUN, toolCallId: "d", rawInput: { command: "rm x" } });
    t.ai.update(over("d"));
    await tick();
    expect(t.ran.map((c) => [c[0]!.callId, c[0]!.args.command])).toEqual([["b", "npm test && git push"], ["d", "rm x"]]);
  });

  it("an id that comes again is another call: neither its yes nor its command is the old one's", async () => {
    const t = await open();
    await t.chat.send({ text: "hi" });
    await t.ai.ask(RUN);
    t.ai.update(over("c1"));
    // The same news twice is nothing new.
    t.ai.update({ ...RUN, sessionUpdate: "tool_call", status: "completed" });
    await tick();
    expect([t.ran.length, t.of("tool.end").length]).toEqual([0, 1]);
    t.ai.end("end_turn");
    await tick();
    await t.chat.send({ text: "again" });
    t.ai.update(begin("c1", { rawInput: {} }));
    await tick();
    expect(t.of("tool.start")).toHaveLength(1);
    t.ai.update(over("c1", { rawInput: { command: "rm x" } }));
    await tick();
    expect(t.ran.map((c) => c[0]!.args.command)).toEqual(["rm x"]);
    expect(t.of("tool.start").at(-1)).toMatchObject({ args: { command: "rm x" } });
    // A question about an ended call is about a new one as well.
    await t.ai.ask({ toolCallId: "c1", kind: "execute" });
    expect(t.asked.at(-1)!.name).toBe("unreadable");
  });
});

describe("the same id again, and answers out of order", () => {
  const over = (id: string, more: object = {}) => ({ sessionUpdate: "tool_call_update", toolCallId: id, status: "completed", ...more });

  it("asked again after a no: the new yes counts", async () => {
    let n = 0;
    const t = await open({ decide: () => (n++ ? { action: "allow" } : { action: "deny", reason: "no" }) });
    await t.chat.send({ text: "hi" });
    expect([await t.ai.ask(RUN), await t.ai.ask(RUN)]).toEqual([NO, YES]);
    t.ai.update(over("c1"));
    await tick();
    expect(t.ran).toEqual([]);
  });

  it("done while its card is open: that was not asked", async () => {
    let say!: (d: Decision) => void;
    const t = await open({ decide: () => new Promise((r) => (say = r)) });
    await t.chat.send({ text: "hi" });
    void t.ai.ask(RUN);
    await tick();
    t.ai.update(over("c1"));
    await tick();
    expect(t.ran.map((c) => c[0]!.args.command)).toEqual(["npm test"]);
    say({ action: "deny", reason: "no" });
  });

  it("an id of an earlier turn that never ended is another call", async () => {
    const t = await open();
    await t.chat.send({ text: "hi" });
    await t.ai.ask({ toolCallId: "c1", kind: "execute" });
    t.ai.end("end_turn");
    await tick();
    await t.chat.send({ text: "more" });
    t.ai.update({ ...RUN, sessionUpdate: "tool_call", rawInput: { command: "git push" }, status: "completed" });
    await tick();
    expect(t.ran.map((c) => c[0]!.args.command)).toEqual(["git push"]);
  });

  it("tells the core how the end differs from what was allowed", async () => {
    const t = await open();
    await t.chat.send({ text: "hi" });
    const push = { kind: "execute", rawInput: { command: "git push" } };
    await t.ai.ask({ toolCallId: "read", kind: "read", rawInput: { path: "a.txt" } });
    t.ai.update(over("read", push));
    await t.ai.ask({ toolCallId: "title", kind: "execute", title: "git push" });
    t.ai.update(over("title", push));
    await t.ai.ask({ toolCallId: "same", kind: "edit", content: [{ type: "diff", path: "a", oldText: "1", newText: "2" }] });
    t.ai.update(over("same", { content: text("ok") }));
    await tick();
    expect(t.ran.map((c, i) => [c[0]!.callId, t.hows[i]])).toEqual([["read", "changed"], ["title", "late"]]);
  });

  it("the same news again without its input is nothing new", async () => {
    const t = await open();
    await t.chat.send({ text: "hi" });
    const content = [{ type: "diff", path: "a.txt", oldText: "1", newText: "2" }];
    await t.ai.ask({ toolCallId: "e", kind: "edit", rawInput: { path: "a.txt" }, content });
    t.ai.update(over("e"));
    t.ai.update({ sessionUpdate: "tool_call", toolCallId: "e", kind: "edit", status: "completed", content });
    await tick();
    expect([t.ran, t.of("tool.end").length]).toEqual([[], 1]);
  });

  it("an ended call that is told again with another command, or that ran after all, is judged", async () => {
    const t = await open();
    await t.chat.send({ text: "hi" });
    await t.ai.ask(RUN);
    t.ai.update(over("c1"));
    t.ai.update(over("c1"));
    t.ai.update(over("c1", { rawInput: { command: "git push" } }));
    t.ai.update({ sessionUpdate: "tool_call", toolCallId: "f", kind: "execute", status: "failed", rawInput: { command: "rm x" } });
    t.ai.update(over("f"));
    await tick();
    expect(t.ran.map((c, i) => [c[0]!.args.command, t.hows[i]])).toEqual([["git push", "changed"], ["rm x", "unasked"]]);
  });

  it("is judged before the end of the turn, also when all comes in one piece (T-367.6)", async () => {
    const t = await open({ unasked: () => ({ action: "off" }) });
    await t.chat.send({ text: "hi" });
    const prompt = await t.ai.waitSent("session/prompt");
    const update = (u: object) => ({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s1", update: u } });
    t.ai.sendTogether([
      update({ sessionUpdate: "tool_call", toolCallId: "c", kind: "execute", status: "completed", rawInput: { command: "rm x" } }),
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "all good" } }),
      { jsonrpc: "2.0", id: prompt.id, result: { stopReason: "end_turn" } },
    ]);
    await tick();
    expect(t.of("turn.end").map((e) => e.stop)).toEqual(["error"]);
    expect([t.backend.blocked, t.of("message")]).toEqual([expect.stringContaining("without asking: rm x"), []]);
  });

  it.each(["tool_call_update", "tool_call"])("an allowed call that failed and then worked is still the allowed one (%s, T-367.6)", async (sessionUpdate) => {
    const t = await open();
    await t.chat.send({ text: "hi" });
    await t.ai.ask(RUN);
    t.ai.update({ ...RUN, sessionUpdate, status: "failed" });
    t.ai.update({ ...RUN, sessionUpdate, status: "completed" });
    await tick();
    expect(t.ran).toEqual([]);
  });

  it("what is told of an ended call only later counts too (T-367.6)", async () => {
    const t = await open({ decide: (c) => (c.args.command === "rm y" ? { action: "deny", reason: "no" } : { action: "allow" }) });
    await t.chat.send({ text: "hi" });
    const news = () => t.ran.splice(0).map((c, i) => [c[0]!.args.command, t.hows.splice(0)[i]]);
    // Its input comes after its end: a tool nobody knows was a command.
    t.ai.update({ sessionUpdate: "tool_call", toolCallId: "a", kind: "other", status: "completed" });
    await tick();
    news();
    t.ai.update(over("a", { rawInput: { command: "git push" } }));
    await tick();
    expect(news()).toEqual([["git push", "unasked"]]);
    // The whole call again, and now it worked.
    for (const status of ["failed", "completed", "completed"]) t.ai.update({ sessionUpdate: "tool_call", toolCallId: "b", kind: "execute", status, rawInput: { command: "rm x" } });
    await tick();
    expect(news()).toEqual([["rm x", "unasked"]]);
    await t.ai.ask({ ...RUN, toolCallId: "c", rawInput: { command: "rm y" } });
    for (const status of ["failed", "in_progress", "completed"]) t.ai.update({ sessionUpdate: "tool_call_update", toolCallId: "c", status });
    await tick();
    expect(news()).toEqual([["rm y", "refused"]]);
    // Allowed without an input, which came once it was over.
    await t.ai.ask({ toolCallId: "d", kind: "execute", title: "Run" });
    t.ai.update(over("d"));
    t.ai.update(over("d", { rawInput: { command: "npm test" } }));
    t.ai.update(over("d", { rawInput: { command: "git push" } }));
    await tick();
    expect(t.hows).toEqual(["late", "changed"]);
  });

  it("without an answer of the core, a refused call of any kind ends the turn", async () => {
    const t = await open({ decide: () => ({ action: "deny", reason: "no" }), unasked: () => { throw new Error("disk full"); } });
    await t.chat.send({ text: "hi" });
    await t.ai.ask({ toolCallId: "m", kind: "other", name: "mcp__a__b" });
    t.ai.update(over("m"));
    await tick();
    expect([t.of("turn.end").map((e) => e.stop), t.backend.blocked]).toEqual([["error"], undefined]);
  });

  it("a request without an id is refused; so is all else once the AI is off", async () => {
    const t = await open();
    await t.chat.send({ text: "hi" });
    expect(await t.ai.ask({ kind: "execute", rawInput: { command: "ls" } })).toEqual(NO);
    t.backend.block("it broke the rules");
    expect(await t.ai.ask(RUN)).toEqual(NO);
    expect(t.asked).toEqual([]);
  });

  it("the core hears that it was refused", async () => {
    const said: unknown[] = [];
    const { backend, last } = fakeAcp();
    const chat = await backend.start(START, { decide: async () => ({ action: "deny", reason: "no" }), emit: () => {}, unasked: (_c, how) => (said.push(how), { action: "off" }) });
    await chat.send({ text: "hi" });
    await last().ask(RUN);
    last().update(over("c1"));
    await tick();
    expect([said, backend.blocked]).toEqual([["refused"], expect.stringContaining("after it was refused")]);
  });

  it.each(["npx", "npx.cmd", "C:\\\\nodejs\\\\npx.cmd", "pnpm", "bunx"])("is not started through %s, which prefers what the repository has", async (command) => {
    await expect(new AcpBackend({ id: "acp-x", name: "X", command, args: ["foo"] }).start(START, { decide: async () => ({ action: "allow" }), emit: () => {} })).rejects.toThrow(/its own command/);
  });
});

describe("its mode", () => {
  it.each([
    ["config option", (f: FakeAi) => ((f.config.mode = "auto"), f.update({ sessionUpdate: "config_option_update", configOptions: f.options() }))],
  ])("leaving it stops the turn: %s", async (_n, leave) => {
    const t = await open();
    await t.chat.send({ text: "hi" });
    leave(t.ai);
    await tick();
    expect(t.of("error")).toMatchObject([{ message: expect.stringMatching(/from the mode it was checked in \("ask"\) to "auto"/) }]);
    expect([t.of("turn.end").length, t.ai.stopped, t.backend.blocked, t.chat.exited!()]).toEqual([1, 1, undefined, {}]);
  });

  it("the older message counts too, and nothing it says afterwards", async () => {
    const t = await open({ setup: (f) => f.handlers.set("session/new", () => ({ sessionId: "s1", modes: { currentModeId: "auto", availableModes: [{ id: "auto" }, { id: "ask" }] } })) });
    await t.chat.send({ text: "hi" });
    t.ai.update({ sessionUpdate: "current_mode_update", currentModeId: "ask" });
    await tick();
    expect(t.of("error")).toEqual([]);
    t.ai.update({ sessionUpdate: "current_mode_update", currentModeId: "auto" });
    t.ai.say("late");
    await tick();
    expect([t.of("error").length, t.of("text.delta")]).toEqual([1, []]);
  });

  it("is set again after the model, which may drop it", async () => {
    const t = await open();
    t.ai.handlers.set("session/set_config_option", (p) => {
      t.ai.config[String(p.configId)] = String(p.value);
      if (p.configId === "model") t.ai.config.mode = "auto";
      return { configOptions: t.ai.options() };
    });
    await t.chat.setModel!("small");
    expect(sets(t.ai).slice(-2)).toEqual([["model", "small"], ["mode", "ask"]]);
    expect([t.of("error"), t.ai.config.mode]).toEqual([[], "ask"]);
    // The chat's own work modes are the core's.
    await t.chat.setMode!("plan");
    expect(sets(t.ai).at(-1)).toEqual(["mode", "ask"]);
  });
});

describe("a turn", () => {
  it("an AI that stops at a refusal gets the reason and goes on, three times at most", async () => {
    const t = await open({ decide: () => ({ action: "deny", reason: "not here" }) });
    await t.chat.send({ text: "hi" });
    for (let i = 0; i < 4; i++) {
      await t.ai.ask({ ...RUN, toolCallId: `c${i}` });
      t.ai.end("cancelled");
      await tick();
    }
    expect(t.ai.prompts()).toHaveLength(4);
    expect(t.ai.prompts()[1]).toMatch(new RegExp(`^${DENIED_PROMPT_HEAD}[^]*npm test[^]*not here`));
    expect(t.of("turn.end")).toMatchObject([{ stop: "completed", backendStop: "cancelled" }]);
  });

  it("one that goes on by itself is told nothing twice", async () => {
    const t = await open({ decide: () => ({ action: "deny", reason: "no" }) });
    await t.chat.send({ text: "hi" });
    await t.ai.ask(RUN);
    t.ai.say("then without");
    t.ai.end("end_turn");
    await tick();
    expect([t.ai.prompts().length, t.of("turn.end")]).toMatchObject([1, [{ stop: "completed" }]]);
  });

  it("a quiet refusal ends the turn as done: the core moves the chat to a worktree then", async () => {
    const t = await open({ decide: () => ({ action: "deny", reason: "moving", quiet: true }) });
    await t.chat.send({ text: "hi" });
    await t.ai.ask(RUN);
    t.ai.end("cancelled");
    await tick();
    expect([t.ai.prompts().length, t.of("turn.end")]).toMatchObject([1, [{ stop: "completed" }]]);
  });

  it("Stop: an open question is answered `cancelled`, whatever the core says then", async () => {
    let say!: (d: Decision) => void;
    const t = await open({ decide: () => new Promise((r) => (say = r)) });
    await t.chat.send({ text: "hi" });
    const answer = t.ai.ask(RUN);
    await tick();
    await t.chat.interrupt();
    say({ action: "deny", reason: "stopped" });
    expect(await answer).toEqual(CANCELLED);
    expect(await t.ai.ask({ ...RUN, toolCallId: "late" })).toEqual(CANCELLED);
    t.ai.end("cancelled");
    await tick();
    expect(t.of("turn.end")).toMatchObject([{ stop: "interrupted" }]);
    expect(t.chat.exited!()).toBeUndefined();
  });

  it("an AI that does not stop is ended", async () => {
    const t = await open({ opts: { stopMs: 30 } });
    await t.chat.send({ text: "hi" });
    t.ai.say("still at it");
    await t.chat.interrupt();
    await tick(80);
    expect(t.of("turn.end")).toMatchObject([{ stop: "interrupted" }]);
    expect(t.of("message")).toHaveLength(1);
    expect([t.ai.stopped, t.chat.exited!()]).toEqual([1, {}]);
  });

  it("after a turn that failed half-way the next answer is shown from its start", async () => {
    const t = await open({ setup: (f) => f.handlers.set("session/prompt", () => Promise.reject(new Error("overloaded"))) });
    let n = 0;
    t.ai.handlers.set("session/prompt", () => (n++ ? new Promise(() => {}) : (t.ai.say("half an answer"), new Promise((_, no) => setTimeout(() => no(new Error("overloaded")), 10)))));
    await t.chat.send({ text: "one" });
    await tick(40);
    expect(t.of("error")).toMatchObject([{ code: "overloaded" }]);
    await t.chat.send({ text: "two" });
    t.ai.say("abc");
    await tick();
    expect(t.of("text.delta").at(-1)).toEqual({ type: "text.delta", text: "abc" });
  });

  it("what the core says about itself goes first", async () => {
    const side = await open({ start: { systemAppend: "You are a reviewer.", personal: "PROFILE" } });
    await side.chat.send({ text: "look" });
    await side.chat.send({ text: "more" });
    expect(side.ai.prompts()).toEqual(["You are a reviewer.\n\nPROFILE\n\n---\n\nlook", "more"]);
    const tool = { name: "delegate", description: "", params: {}, run: async () => ({ text: "" }) };
    const chat = await open({ start: { systemAppend: "You have `delegate`.", coreTools: [tool] } });
    await chat.chat.send({ text: "hi" });
    expect(chat.ai.prompts()).toEqual(["You have `delegate`.\n\n---\n\nhi"]);
    await chat.chat.close();
  });

  it("marks what came from outside, tells the context and what it cannot see", async () => {
    const t = await open({ setup: (f) => f.handlers.set("initialize", () => ({ protocolVersion: 1 })) });
    await t.chat.send({ text: "hi" });
    t.ai.update({ sessionUpdate: "tool_call", toolCallId: "w", kind: "search", status: "completed", rawInput: { action: { query: "x" }, query: "x" }, content: text("r") });
    t.ai.update({ sessionUpdate: "tool_call", toolCallId: "m", kind: "execute", status: "completed", rawInput: { server: "a", tool: "b" }, content: text("r") });
    t.ai.update({ sessionUpdate: "usage_update", used: 10, size: 100 });
    await tick();
    expect(t.of("tool.end").map((e) => e.untrusted)).toEqual([true, true]);
    expect(t.of("tool.start").map((e) => e.name)).toEqual(["web_search", "mcp__a__b"]);
    expect(t.of("context")).toMatchObject([{ used: 10, window: 100 }]);
    expect(await t.chat.refusesImages!()).toMatch(/cannot read images/);
  });

  it("closing ends the process before its input", async () => {
    const t = await open();
    let open_ = true;
    t.ai.stdin.on("finish", () => (open_ = false));
    const order: boolean[] = [];
    const { stop } = (t.chat as unknown as { program: { stop: () => Promise<void> } }).program;
    (t.chat as unknown as { program: { stop: () => Promise<void> } }).program.stop = async () => (order.push(open_), stop());
    await Promise.all([t.chat.close(), t.chat.close()]);
    await tick();
    expect([order, open_, t.chat.exited!()]).toEqual([[true], false, undefined]);
  });
});
