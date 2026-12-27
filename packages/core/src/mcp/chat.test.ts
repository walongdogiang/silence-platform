// Tickets (T-379.3): whatever comes in by the way of an AI, the server hears only of the calls `decide` allowed, each once.
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Vault } from "../accounts/vault.js";
import type { Decision, ToolCall } from "../backends/types.js";
import { ChatMcp } from "./chat.js";
import { stdioServer } from "./fakeServer.testkit.js";
import { McpServers } from "./servers.js";

const YES: Decision = { action: "allow" };
const NO: Decision = { action: "deny", reason: "the user said no" };
const TOOL = (name: string) => ({ name, inputSchema: { type: "object" } });

let dir: string;
let all: McpServers;
let server: ReturnType<typeof stdioServer>;
let id: string;
let chat: ChatMcp;
let runs: string[];
let input: Parameters<McpServers["save"]>[0];

const approve = async () => {
  const c = await all.check(id, (await all.list()).servers.find((s) => s.id === id)!.revision);
  await all.approve(id, c.revision, c.hash);
};
beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "mcp-chat-"));
  const vault = new Vault();
  vault.setKey(randomBytes(32));
  all = new McpServers({ dataDir: path.join(dir, "data"), vault, timeouts: { connect: 20_000, list: 5_000, call: 20_000, relist: 60_000 } });
  server = stdioServer(dir, ["echo", "slow", "fail", "later"].map(TOOL));
  input = { type: "stdio", name: "files", command: server.command, args: server.args, vars: [{ name: "API_KEY", secret: true, value: "made-up-KEY-0123456789" }] };
  id = (await all.save(input)).id;
  await approve();
  runs = [];
  chat = new ChatMcp(all, async (r) => void runs.push(`${r.name}/${r.tool}`));
});
afterEach(async () => {
  vi.useRealTimers();
  chat.close();
  await all.shutdown();
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

let n = 0;
const ask = (tool: string, args: Record<string, unknown>, callId = `c${++n}`) => chat.ask({ callId, kind: "mcp", name: `mcp__files__${tool}`, args, raw: { tool: `mcp__files__${tool}`, input: args }, cwd: dir, mcp: { server: "files", tool, readOnly: false, shared: id } } satisfies ToolCall);
const text = async (p: ReturnType<ChatMcp["call"]>) => {
  const r = await p;
  return `${r.isError ? "ERROR " : ""}${(r.content[0] as { text: string } | undefined)?.text}`;
};
/** Nothing got through. */
const quiet = () => expect(server.calls()).toEqual([]);

it("an allowed call runs once, whatever the order of its keys; the chat is told before", async () => {
  expect(ask("echo", { a: 1, b: { c: [1], d: null } }).settle(YES)).toEqual(YES);
  expect(await text(chat.call(id, "echo", { b: { d: null, c: [1] }, a: 1 }))).toBe('{"a":1,"b":{"c":[1],"d":null}}');
  expect(await text(chat.call(id, "echo", { a: 1, b: { c: [1], d: null } }))).toMatch(/^ERROR not approved/);
  expect(server.calls()).toHaveLength(1);
  expect(runs).toEqual(["files/echo"]);
});

it("nothing runs without a ticket, with other arguments, for another tool or server", async () => {
  expect(await text(chat.call(id, "echo", {}))).toMatch(/^ERROR not approved/);
  ask("echo", { a: 1 }).settle(YES);
  for (const [server, tool, args] of [[id, "echo", { a: 2 }], [id, "echo", { a: "1" }], [id, "echo", { a: 1, b: undefined, c: 0 }], [id, "fail", { a: 1 }], ["other", "echo", { a: 1 }]] as const) expect(await text(chat.call(server, tool, args))).toMatch(/^ERROR not approved/);
  quiet();
  expect(runs).toEqual([]);
});

it("a refusal takes back every unused yes to the same call, and says why", async () => {
  ask("echo", { a: 1 }).settle(YES);
  ask("echo", { a: 1 }).settle(YES);
  ask("echo", { a: 2 }).settle(YES);
  expect(ask("echo", { a: 1 }).settle(NO)).toEqual(NO);
  expect(await text(chat.call(id, "echo", { a: 1 }))).toBe("ERROR denied by 5ilence: the user said no");
  quiet();
  expect(await text(chat.call(id, "echo", { a: 2 }))).toBe('{"a":2}');
  ask("echo", { a: 1 }).settle(YES);
  expect(await text(chat.call(id, "echo", { a: 1 }))).toBe('{"a":1}');
});

it("Stop: no ticket is left, also not by an answer that comes later; what runs is taken back", async () => {
  ask("echo", {}).settle(YES);
  const late = ask("echo", { late: true });
  ask("slow", {}).settle(YES);
  const slow = text(chat.call(id, "slow", {}));
  await vi.waitFor(() => expect(server.calls()).toHaveLength(1));
  chat.stop();
  expect(await slow).toMatch(/^ERROR the call was stopped; the MCP server may have done it already/);
  expect(late.settle(YES)).toMatchObject({ action: "deny", interrupt: true });
  for (const args of [{}, { late: true }]) expect(await text(chat.call(id, "echo", args))).toMatch(/^ERROR not approved/);
  await vi.waitFor(() => expect(server.cancelled()).toBe(true));
  expect(server.calls()).toHaveLength(1);
  // The next turn goes on as before.
  ask("echo", {}).settle(YES);
  expect(await text(chat.call(id, "echo", {}))).toBe("{}");
});

it("two same calls run twice, whichever comes first and ends first", async () => {
  ask("echo", {}, "a").settle(YES);
  ask("echo", {}, "b").settle(YES);
  expect(await text(chat.call(id, "echo", {}))).toBe("{}");
  chat.ended("b");
  expect(await text(chat.call(id, "echo", {}))).toBe("{}");
  chat.ended("a");
  expect(await text(chat.call(id, "echo", {}))).toMatch(/^ERROR not approved/);
});

it("an answer nested too deep to be sent on is an error, not silence", async () => {
  vi.spyOn(all, "call").mockResolvedValue({ content: [], structured: JSON.parse("[".repeat(200_000) + "]".repeat(200_000)), isError: false });
  ask("echo", {}).settle(YES);
  expect(await text(chat.call(id, "echo", {}))).toMatch(/^ERROR/);
});

it("a call the AI is done with, a closed chat and an old yes leave nothing", async () => {
  ask("echo", { a: 1 }, "x").settle(YES);
  chat.ended("x");
  expect(await text(chat.call(id, "echo", { a: 1 }))).toMatch(/^ERROR not approved/);
  vi.useFakeTimers({ toFake: ["Date"] });
  ask("echo", { a: 2 }).settle(YES);
  vi.setSystemTime(Date.now() + 601_000);
  expect(await text(chat.call(id, "echo", { a: 2 }))).toMatch(/^ERROR not approved/);
  vi.useRealTimers();
  const open = ask("echo", { a: 3 });
  ask("echo", { a: 4 }).settle(YES);
  chat.close();
  expect(open.settle(YES).action).toBe("deny");
  expect(await text(chat.call(id, "echo", { a: 4 }))).toMatch(/^ERROR not approved/);
  expect(chat.servers()).toEqual([]);
  expect(ask("echo", {}).refusal()).toMatch(/changed or turned off/);
  quiet();
});

it("a server that was changed or turned off meanwhile: neither the yes nor its ticket counts", async () => {
  const change = (value: string) => all.save({ ...input, id, vars: [{ name: "API_KEY", secret: true, value }] });
  const before = ask("echo", { a: 1 });
  expect(before.refusal()).toBeUndefined();
  ask("echo", { a: 2 }).settle(YES);
  await change("made-up-KEY-another-1");
  expect(before.refusal()).toMatch(/changed or turned off/);
  expect(before.settle(YES)).toMatchObject({ action: "deny" });
  await expect(before.grant(dir)).rejects.toMatchObject({ code: "stale" });
  expect(await text(chat.call(id, "echo", { a: 2 }))).toMatch(/^ERROR the MCP server was changed/);
  await all.setEnabled(id, false);
  expect(ask("echo", {}).refusal()).toBeDefined();
  await all.setEnabled(id, true);
  await all.save({ ...input, id, name: "renamed" });
  await approve();
  // Rules and the card go by the name the AI was given.
  expect(ask("echo", {}).refusal()).toBeDefined();
  quiet();
});

it("when it cannot be written down, the call does not run", async () => {
  chat = new ChatMcp(all, () => Promise.reject(new Error("disk full")));
  ask("echo", {}).settle(YES);
  expect(await text(chat.call(id, "echo", {}))).toBe("ERROR 5ilence could not make this call.");
  quiet();
});

it("what is judged is what runs, also when the AI's object changes; words of the server come masked", async () => {
  const args = { a: 1 };
  ask("echo", args).settle(YES);
  args.a = 2;
  expect(await text(chat.call(id, "echo", { a: 1 }))).toBe('{"a":1}');
  ask("fail", {}).settle(YES);
  expect(await text(chat.call(id, "fail", {}))).toMatch(/^ERROR the MCP server refused the request\n\nbad key \*\*\*$/);
});

it("arguments too deep to compare are refused, not an error", async () => {
  const deep = JSON.parse(`${'{"a":'.repeat(5000)}1${"}".repeat(5000)}`) as Record<string, unknown>;
  for (let d = deep, i = 0; i < 1; i++) for (let k = 0; k < 20; k++) d.a = { a: d.a };
  expect(await text(chat.call(id, "echo", deep))).toMatch(/^ERROR/);
  quiet();
});

it("\"Always allow\" is for one tool of this server in one project, and goes with the approval", async () => {
  await ask("echo", {}).grant(path.join(dir, "p"));
  await ask("echo", {}).grant(path.join(dir, "p"));
  const granted = (tool: string, project: string) => ask(tool, {}).granted(path.join(dir, project));
  expect([granted("echo", "p"), granted("echo", "p/"), granted("echo", "q"), granted("fail", "p")]).toEqual([true, true, false, false]);
  if (process.platform === "win32") expect(granted("echo", "P")).toBe(true);
  await all.save({ ...input, id, vars: [{ name: "API_KEY", secret: true, value: "made-up-KEY-another-2" }] });
  expect(granted("echo", "p")).toBe(true);
  server.setTools(["echo", "slow"].map(TOOL));
  await approve();
  expect(granted("echo", "p")).toBe(false);
  await ask("echo", {}).grant(path.join(dir, "p"));
  await all.save({ ...input, id, name: "other" });
  await all.save({ ...input, id, name: "files" });
  await approve();
  expect(granted("echo", "p")).toBe(false);
});
