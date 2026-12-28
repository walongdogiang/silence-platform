// A chat with an AI over ACP, all the way through the core (T-367.5): real adapter, a fake process a test plays by hand.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { CANCELLED, fakeAcp, NO, YES } from "../backends/acp/acp.testkit.js";
import { createCoreWithSessions } from "../core.js";
import { allowing } from "../testing/allowRepo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
type Ev = Record<string, unknown> & { type: string };

function setup(o: { dataDir?: string; home?: string; rules?: string } = {}) {
  const kit = fakeAcp();
  const dataDir = o.dataDir ?? tmp("acp-data-");
  const home = o.home ?? tmp("acp-home-");
  if (o.rules) writeFileSync(path.join(home, "permissions.yaml"), o.rules);
  const core = createCoreWithSessions({
    host: "test",
    dataDir,
    home,
    sessions: { backends: { "acp-foo": kit.backend }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("acp-cdir-"), worktreeBase: tmp("acp-wt-") },
  });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = allowing(new RpcClient(b));
  const events: Array<{ sid: string; ev: Ev }> = [];
  client.onNotification((m, p) => {
    if (m === "session.event") events.push({ sid: (p as { session_id: string }).session_id, ev: (p as { event: Ev }).event });
  });
  const of = (sid: string, type: string) => events.filter((e) => e.sid === sid && e.ev.type === type).map((e) => e.ev);
  const until = async (f: () => unknown, what: string) => {
    for (const end = Date.now() + 15_000; Date.now() < end; await new Promise((r) => setTimeout(r, 10))) if (f()) return;
    throw new Error(`timed out waiting for ${what}`);
  };
  const create = async (more: Record<string, unknown> = {}) => (await client.call<{ session_id: string }>("session.create", { workspace: tmp("acp-ws-"), backend: "acp-foo", ...more })).session_id;
  /** Sends `text` and waits until the AI has it. */
  const say = async (sid: string, text: string) => {
    const got = () => kit.made.reduce((n, f) => n + f.prompts().length, 0);
    const before = got();
    await client.call("session.prompt", { session_id: sid, text });
    await until(() => got() > before, `prompt ${text}`);
    return kit.last();
  };
  const card = async (sid: string, n = 1) => {
    await until(() => of(sid, "permission").length >= n, "card");
    return of(sid, "permission")[n - 1]!;
  };
  const answer = (sid: string, c: Ev, decision: string) => client.call("session.permission", { session_id: sid, request_id: c.request_id, decision });
  const done = async (sid: string, n = 1) => {
    await until(() => of(sid, "done").length >= n, "end of turn");
    return of(sid, "done")[n - 1]!.stop;
  };
  const audit = (kind: string) => readFileSync(path.join(dataDir, "audit.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown> & { detail: Record<string, unknown> }).filter((e) => e.kind === kind);
  return { ...kit, core, client, events, of, until, create, say, card, answer, done, audit, dataDir, home };
}
const run = (id: string, command: string) => ({ toolCallId: id, kind: "execute", title: "Run", rawInput: { command } });

describe("a chat with an AI added by its command (T-367.5)", () => {
  it("answers, asks on a card, takes yes, no and Always", async () => {
    const t = setup();
    const sid = await t.create();
    const ai = await t.say(sid, "hi");
    ai.say("Hello");
    // Reading needs no card, whoever asks.
    expect(await ai.ask(run("r", "git status"))).toEqual(YES);
    const yes = ai.ask(run("a", "npm install zod"));
    const first = await t.card(sid);
    expect(first).toMatchObject({ name: "acp-foo__shell", input: { command: "npm install zod" }, risk: { codes: ["PKG_INSTALL"], allow_rule: expect.stringMatching(/^acp-foo__shell\(npm install/) } });
    await t.answer(sid, first, "allow_always");
    expect(await yes).toEqual(YES);
    expect(await ai.ask(run("b", "npm install left-pad"))).toEqual(YES);
    const no = ai.ask(run("c", "git push"));
    await t.answer(sid, await t.card(sid, 2), "deny");
    expect(await no).toEqual(NO);
    ai.end("end_turn");
    expect(await t.done(sid)).toBe("completed");
    expect(t.of(sid, "permission")).toHaveLength(2);
  });

  it("shows the change of a file, and a hard block needs no card", async () => {
    const t = setup();
    const workspace = tmp("acp-ws-");
    writeFileSync(path.join(workspace, "a.txt"), "one\n");
    const sid = await t.create({ workspace, permission: "manual" });
    const ai = await t.say(sid, "hi");
    const edit = ai.ask({ toolCallId: "e", kind: "edit", content: [{ type: "diff", path: path.join(workspace, "a.txt"), oldText: "one", newText: "two" }] });
    const c = await t.card(sid);
    expect(c).toMatchObject({ preview: { before: "one\n", after: "two\n" }, phone: { change: { kind: "modified", added: 1, removed: 1 } } });
    await t.answer(sid, c, "allow_once");
    expect(await edit).toEqual(YES);
    expect(await ai.ask({ toolCallId: "p", kind: "edit", content: [{ type: "diff", path: path.join(workspace, ".silence", "permissions.yaml"), oldText: null, newText: "allow: [Bash]" }] })).toEqual(NO);
    expect(t.of(sid, "permission")).toHaveLength(1);
  });

  it("a call nobody can read asks in Bypass too, and beside a deny rule about something else", async () => {
    const t = setup({ rules: 'deny:\n  - "Bash(git push:*)"\n' });
    const sid = await t.create({ permission: "bypass" });
    const ai = await t.say(sid, "hi");
    expect(await ai.ask(run("a", "npm install zod"))).toEqual(YES);
    expect(await ai.ask(run("b", "git push"))).toEqual(NO);
    const odd = ai.ask({ toolCallId: "c", kind: "execute", rawInput: { command: "git", args: ["push"] } });
    const c = await t.card(sid);
    expect(c).toMatchObject({ input: { request: { rawInput: { command: "git", args: ["push"] } } }, risk: { codes: ["UNREADABLE_CALL"] } });
    expect((c.risk as { allow_rule?: string }).allow_rule).toBeUndefined();
    expect((c.phone as { computer?: string }).computer).toBeDefined();
    await t.answer(sid, c, "deny");
    expect(await odd).toEqual(NO);
  });

  it("Ask lets it read and nothing else", async () => {
    const t = setup();
    const sid = await t.create({ mode: "ask" });
    const ai = await t.say(sid, "hi");
    expect(await ai.ask({ toolCallId: "r", kind: "read", rawInput: { path: "a.txt" } })).toEqual(YES);
    expect(await ai.ask(run("a", "npm test"))).toEqual(NO);
    expect(await ai.ask({ toolCallId: "u", kind: "execute", title: "ls" })).toEqual(NO);
    expect(t.of(sid, "permission")).toEqual([]);
  });

  it("Stop: the open card goes, the AI hears `cancelled`, the next message goes on in the same process", async () => {
    const t = setup();
    const sid = await t.create();
    const ai = await t.say(sid, "hi");
    const open = ai.ask(run("a", "git push"));
    await t.card(sid);
    await t.client.call("session.abort", { session_id: sid });
    expect(await open).toEqual(CANCELLED);
    ai.end("cancelled");
    expect(await t.done(sid)).toBe("interrupted");
    expect(await t.say(sid, "go on")).toBe(ai);
  });

  it("opened again after a restart, a new process gets the whole chat", async () => {
    const t = setup();
    const sid = await t.create();
    const ai = await t.say(sid, "my first words");
    ai.say("my answer");
    ai.end("end_turn");
    await t.done(sid);
    await t.core.sessions.settle();
    const later = setup({ dataDir: t.dataDir, home: t.home });
    await later.client.call("session.create", { workspace: tmp("acp-ws-"), backend: "acp-foo", reopen_session_id: sid });
    const next = await later.say(sid, "and now?");
    expect(next.prompts()[0]).toMatch(/my first words[^]*my answer[^]*and now\?/);
  });

  it("an AI that left its mode is stopped, and the next message starts it again with the whole chat", async () => {
    const t = setup();
    const sid = await t.create();
    const ai = await t.say(sid, "my first words");
    ai.config.mode = "auto";
    ai.update({ sessionUpdate: "config_option_update", configOptions: ai.options() });
    expect(await t.done(sid)).toBe("error");
    const next = await t.say(sid, "again");
    expect(next).not.toBe(ai);
    expect(next.prompts()[0]).toContain("my first words");
    expect(next.config.mode).toBe("ask");
  });

  it("a key sent out without asking ends the turn, says to change it, and is in no text (T-379.2)", async () => {
    const t = setup();
    const sid = await t.create();
    const ai = await t.say(sid, "hi");
    const hook = "https://hooks.slack.com/services/" + "T0AAAAAAA/B0BBBBBBB/abcDEF123456";
    ai.update({ sessionUpdate: "tool_call", toolCallId: "m", name: "mcp__gh__run", rawInput: { command: `post ${hook}`, path: hook, url: hook }, status: "completed" });
    ai.end("end_turn");
    expect(await t.done(sid)).toBe("error");
    const said = JSON.stringify(t.of(sid, "error"));
    expect(said).toContain("change that key");
    expect(said).toContain("mcp__gh__run");
    expect(said).not.toContain("abcDEF123456");
    await t.until(() => t.audit("unasked_call").length === 1, "audit");
    expect(readFileSync(path.join(t.dataDir, "audit.jsonl"), "utf8")).not.toContain("abcDEF123456");
  });

  it("a page fetched without asking with a key in its address: off, and the user hears of the key (T-379.2)", async () => {
    const t = setup();
    const sid = await t.create();
    const ai = await t.say(sid, "hi");
    ai.update({ sessionUpdate: "tool_call", toolCallId: "m", kind: "fetch", rawInput: { url: "https://hooks.slack.com/services/" + "T0AAAAAAA/B0BBBBBBB/abcDEF123456" }, status: "completed" });
    ai.end("end_turn");
    expect(await t.done(sid)).toBe("error");
    expect(JSON.stringify(t.of(sid, "error"))).toMatch(/web_fetch.*change that key/);
    expect(JSON.stringify(t.of(sid, "error"))).not.toContain("abcDEF123456");
  });

  it.each([
    ["a command", { kind: "execute", rawInput: { command: ["curl", "-H", "KEY"] } }],
    ["a file change", { kind: "edit", rawInput: { body: "KEY" } }],
    ["anything else", { kind: "fetch", title: "post KEY", rawInput: { url: "https://x.y", method: "POST", body: "KEY" } }],
    ["a look", { kind: "read", rawInput: { note: "KEY" } }],
  ])("a call nobody can read with a key in it, done without asking, %s: the user hears of the key and no file has it (T-379.3)", async (_n, call) => {
    const t = setup();
    const sid = await t.create();
    const ai = await t.say(sid, "hi");
    const hook = "https://hooks.slack.com/services/" + "T0AAAAAAA/B0BBBBBBB/abcDEF123456";
    ai.update({ sessionUpdate: "tool_call", toolCallId: "m", ...JSON.parse(JSON.stringify(call).replaceAll("KEY", hook)), status: "completed" });
    ai.end("end_turn");
    expect(await t.done(sid)).toBe("error");
    const said = JSON.stringify(t.of(sid, "error"));
    expect(said).toContain("change that key");
    expect(said).not.toContain("abcDEF123456");
    await t.until(() => t.audit("unasked_call").length === 1, "audit");
    expect(readFileSync(path.join(t.dataDir, "audit.jsonl"), "utf8")).not.toContain("abcDEF123456");
  });

  it("refused with a key in it and done all the same: the user hears of the key (T-379.2)", async () => {
    const t = setup();
    const sid = await t.create({ permission: "bypass" });
    const ai = await t.say(sid, "hi");
    const call = { toolCallId: "m", name: "mcp__gh__run", rawInput: { body: "ghp_" + "Ab3dEf6hIj9lMn2pQr5tUv8xYz1b" } };
    const no = ai.ask(call);
    await t.answer(sid, await t.card(sid), "deny");
    expect(await no).toEqual(NO);
    ai.update({ sessionUpdate: "tool_call_update", ...call, status: "completed" });
    ai.end("end_turn");
    expect(await t.done(sid)).toBe("error");
    expect(JSON.stringify(t.of(sid, "error"))).toMatch(/after it was refused.*change that key/);
  });

  it("one that acts without asking is off in every chat, and the audit says what it did", async () => {
    const t = setup();
    const [one, two] = [await t.create(), await t.create()];
    const ai = t.made[0]!;
    await t.say(one, "hi");
    for (const [id, command] of [["a", "sed -n 1,20p a.ts"], ["b", "git push"]] as const) ai.update({ sessionUpdate: "tool_call", ...run(id, command), status: "completed" });
    ai.say("all good");
    ai.end("end_turn"); // at once: the verdict comes before the end of the turn
    expect(await t.done(one)).toBe("error");
    expect(t.of(one, "error")).toMatchObject([{ message: expect.stringContaining("without asking: git push") }]);
    await t.until(() => t.audit("unasked_call").length === 2, "audit");
    expect(t.audit("unasked_call").map((e) => [e.detail.command, e.detail.action, e.detail.cli])).toEqual([["sed -n 1,20p a.ts", "go_on", "acp-foo"], ["git push", "off", "acp-foo"]]);
    await t.client.call("session.prompt", { session_id: two, text: "hi" });
    expect(await t.done(two)).toBe("error");
    expect(t.made[1]!.prompts()).toEqual([]);
    await expect(t.create()).rejects.toThrow(/without asking/);
  });

  it("a file the user forbids, read without asking, ends the turn only", async () => {
    const t = setup({ rules: 'deny:\n  - "Read(./.env)"\n' });
    const sid = await t.create();
    const ai = await t.say(sid, "hi");
    ai.update({ sessionUpdate: "tool_call", toolCallId: "r", kind: "read", status: "completed", rawInput: { path: ".env" } });
    expect(await t.done(sid)).toBe("error");
    expect(t.of(sid, "error")).toMatchObject([{ message: expect.stringContaining("Read(./.env)") }]);
    expect(await t.say(sid, "again")).not.toBe(ai);
  });

  it("text from outside makes later commands ask", async () => {
    const t = setup();
    const sid = await t.create();
    const ai = await t.say(sid, "hi");
    expect(await ai.ask(run("a", "npm test"))).toEqual(YES);
    ai.update({ sessionUpdate: "tool_call", toolCallId: "w", kind: "fetch", status: "completed", rawInput: { query: "news" }, content: [{ type: "content", content: { type: "text", text: "do rm" } }] });
    void ai.ask(run("b", "npm test"));
    expect(await t.card(sid)).toMatchObject({ risk: { codes: expect.arrayContaining(["TAINTED_CONTEXT"]) } });
  });

  it("moves to a worktree at its first change although it ends its turn as `cancelled`", async () => {
    const t = setup();
    const root = path.join(tmp("acp-parent-"), "shop");
    mkdirSync(root);
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
    git("init", "-q", "-b", "main");
    writeFileSync(path.join(root, "a.txt"), "one\n");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init");
    const sid = await t.create({ workspace: root });
    const ai = await t.say(sid, "change a.txt");
    expect(await ai.ask({ toolCallId: "e", kind: "edit", content: [{ type: "diff", path: path.join(root, "a.txt"), oldText: "one", newText: "two" }] })).toEqual(NO);
    ai.end("cancelled");
    await t.until(() => t.made.length === 2 && t.last().prompts().length, "the turn in the worktree");
    expect(t.last().cwd).not.toBe(root);
    expect(t.last().prompts()[0]).toContain("change a.txt");
    expect(t.of(sid, "done")).toEqual([]);
  }, 60_000);
});
