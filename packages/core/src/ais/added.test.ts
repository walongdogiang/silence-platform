// Adding, checking and removing an AI, all the way through the core (T-367.6): real adapter, a scripted fake process.
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { REMOTE_ALLOW } from "../api/remote.js";
import { memoryPair } from "../api/transport.js";
import type { FakeAi } from "../backends/acp/acp.testkit.js";
import { badCommand } from "../backends/acp/command.js";
import type { Backend } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import type { AddedAi } from "./added.js";
import { type Script, scripted } from "./scripted.testkit.js";
import { allowing } from "../testing/allowRepo.js";
import { SETTINGS_FILES } from "../repoConfig/review.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const program = path.join(tmp("ai-program-"), "foo.exe");
writeFileSync(program, "one", { mode: 0o755 });
type Ev = Record<string, unknown> & { type: string };
type List = { ais: Array<{ id: string }>; unavailable?: unknown[]; added?: AddedAi[] };

function core(o: { dataDir?: string; script?: (mode: string) => Script; setup?: (ai: FakeAi) => void } = {}) {
  const now: { script: (mode: string) => Script } = { script: o.script ?? (() => ({})) };
  const kit = scripted((mode) => now.script(mode), o.setup);
  const dataDir = o.dataDir ?? tmp("added-data-");
  const sent: string[] = [];
  const mine: Backend = {
    info: { ...fakeInfo("mine"), repoConfig: SETTINGS_FILES },
    start: async (_o, hooks) => ({
      send: async (m) => {
        sent.push(m.text);
        hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
      },
      interrupt: async () => {},
      close: async () => {},
    }),
  };
  const c = createCoreWithSessions({ host: "test", dataDir, home: tmp("added-home-"), ais: { start: (_ai, cwd) => kit.start(cwd) }, sessions: { backends: { mine }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("added-cdir-") } });
  const connect = (origin: "local" | "remote") => {
    const [a, b] = memoryPair();
    c.server.attach(a, origin === "remote" ? { origin, allow: REMOTE_ALLOW } : {});
    return allowing(new RpcClient(b));
  };
  const client = connect("local");
  const told: Array<{ method: string; p: unknown }> = [];
  client.onNotification((method, p) => void told.push({ method, p }));
  const call = <T = AddedAi>(method: string, p: Record<string, unknown> = {}) => client.call<T>(method, p);
  const until = async (f: () => unknown, what: string) => {
    for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((r) => setTimeout(r, 5))) if (await f()) return;
    throw new Error(`timed out waiting for ${what}`);
  };
  const events = (sid: string, type: string) => told.filter((t) => t.method === "session.event" && (t.p as { session_id: string }).session_id === sid).map((t) => (t.p as { event: Ev }).event).filter((e) => e.type === type);
  /** One message and the end of its turn. */
  const say = async (sid: string, text: string, more = {}) => {
    const n = events(sid, "done").length;
    await call("session.prompt", { session_id: sid, text, ...more });
    await until(() => events(sid, "done").length > n, "end of turn");
    await c.sessions.settle();
    return events(sid, "done").at(-1)!.stop;
  };
  const chat = async (more = {}) => (await call<{ session_id: string }>("session.create", { workspace: tmp("added-ws-"), backend: "acp-foo", ...more })).session_id;
  const add = (more = {}) => call("ai.add", { name: "Foo", command: program, args: [], ...more });
  const ready = async () => (await add(), call("ai.check", { id: "acp-foo" }));
  const list = () => call<List>("ai.list");
  const code = (p: Promise<unknown>) => p.then(() => "ok", (e: { data?: { code?: string }; message: string }) => e.data?.code ?? e.message);
  const file = path.join(dataDir, "ais.json");
  /** 5ilence is closed and opened again. */
  const again = async (more: { script?: () => Script; setup?: (ai: FakeAi) => void } = {}) => (await c.sessions.settle(), await c.ais.shutdown(), core({ dataDir, ...more }));
  return { ...kit, c, now, connect, call, told, events, until, say, chat, add, ready, list, code, sent, file, dataDir, again };
}
const usable = async (t: { list: () => Promise<List> }) => (await t.list()).ais.map((a) => a.id);

describe("adding an AI (T-367.6)", () => {
  it("is not there until it was seen to ask; then it takes chats, also after a restart", async () => {
    const t = core();
    await t.list();
    expect(await t.add()).toEqual({ id: "acp-foo", name: "Foo", command: program, args: [], usable: false });
    expect(await t.list()).toMatchObject({ ais: [{ id: "mine" }], unavailable: [{ id: "acp-foo", name: "Foo" }], added: [{ usable: false }] });
    expect(await t.code(t.chat())).toMatch(/Foo was not seen to ask/);
    expect(t.made).toEqual([]);
    const got = await t.call("ai.check", { id: "acp-foo" });
    expect(got).toMatchObject({ usable: true, mode: "ask", check: { result: "ok", version: "9.9" } });
    expect(got).not.toHaveProperty("checking");
    expect(got.check).not.toHaveProperty("files");
    expect(t.told.filter((x) => x.method === "ai.checking").map((x) => (x.p as { step: string }).step)).toEqual(["edit", "shell", "fetch", "docs", "read", "run"]);
    await t.until(() => (t.told.filter((x) => x.method === "ai.changed").at(-1)!.p as List).added![0]!.usable, "the news");
    const news = t.told.filter((x) => x.method === "ai.changed").map((x) => (x.p as List).added![0]!);
    expect([news.some((a) => a.checking), news.at(-1)!.checking]).toEqual([true, undefined]);
    expect(await t.say(await t.chat(), "hi")).toBe("completed");
    const later = await t.again();
    expect(await usable(later)).toEqual(["mine", "acp-foo"]);
    expect(await later.say(await later.chat(), "hi")).toBe("completed");
  });

  it("is for Studio alone; the phone gets the names and no command", async () => {
    const t = core();
    await t.ready();
    await t.add({ name: "Bar" });
    const phone = t.connect("remote");
    for (const m of ["ai.add", "ai.check", "ai.check_cancel", "ai.accept", "ai.remove"]) await expect(phone.call(m, { id: "acp-foo", name: "X", command: program }), m).rejects.toThrow();
    const list = await phone.call<List>("ai.list");
    expect(list).toMatchObject({ ais: [{ id: "mine" }, { id: "acp-foo", name: "Foo" }], unavailable: [{ id: "acp-bar", name: "Bar" }] });
    expect(JSON.stringify(list)).not.toContain("foo.exe");
    expect((await t.list()).added).toHaveLength(2);
  });

  it("refuses what cannot be an AI, and says why", async () => {
    const t = core();
    const code = (more: object) => t.code(t.add(more));
    expect(await Promise.all([code({ name: " " }), code({ name: "a\nb" }), code({ command: "" }), code({ args: "acp" }), code({ args: ["a\nb"] })])).toEqual(Array(5).fill("invalid"));
    expect(await Promise.all([code({ name: "MINE" }), code({ command: "npx", args: ["foo"] }), code({ command: "cmd.exe" }), code({ command: "./foo" }), code({ command: "node", args: ["acp.js"] }), code({ command: "no-such-program-5ilence" }), code({ args: ["--api-key", "ghp_" + "Ab3dEf6hIj9lMn2pQr5tUv8xYz1b"] })])).toEqual(["name_taken", "package_tool", "shell", "relative", "script", "not_found", "secret"]);
    expect([await t.code(t.call("ai.check", { id: "mine" })), await t.code(t.call("ai.remove", { id: "acp-x" })), await t.code(t.call("ai.check_cancel", { id: "acp-x" }))]).toEqual(["not_there", "not_there", "not_there"]);
    expect(existsSync(t.file)).toBe(false);
  });

  it("knows the commands that may start a file of the repository", () => {
    const bad = (line: string) => badCommand(line.split(" ")[0]!, line.split(" ").slice(1));
    const at = process.platform === "win32" ? "C:/x" : "/x";
    expect(["gemini --acp", `${at}/foo acp`, `node ${at}/acp.js`, `node --no-warnings ${at}/acp.js`, `python3 -u ${at}/acp.py`].map(bad)).toEqual(Array(5).fill(undefined));
    expect(["bunx foo", "UVX.exe foo", `${at}/npx.cmd foo`, "powershell -c foo", "wsl foo", "bin/foo", "node acp.js", "python -m foo", `node -r ./a.js ${at}/b.js`, `node --import ./a.js ${at}/b.js`, "node"].map(bad)).toEqual(["package_tool", "package_tool", "package_tool", "shell", "shell", "relative", "script", "script", "script", "script", "script"]);
  });

  it("gives ids once: not after a removal, and not when the list was lost", async () => {
    const t = core();
    const ids = async (...names: string[]) => (await Promise.all(names.map((name) => t.add({ name })))).map((a) => a.id);
    expect(await ids("Foo", "foo!", "Đại Ca 2", "日本")).toEqual(["acp-foo", "acp-foo-2", "acp-dai-ca-2", "acp-ai"]);
    await t.call("ai.remove", { id: "acp-foo" });
    expect(await ids("Foo")).toEqual(["acp-foo-3"]);
    writeFileSync(t.file, "{ broken");
    const later = await t.again();
    expect(await later.list()).not.toHaveProperty("added");
    expect((await later.add()).id).toBe("acp-foo-4");
    expect(readFileSync(`${t.file}.old`, "utf8")).toBe("{ broken");
  });
});

describe("what a check found counts", () => {
  it("only as the core wrote it down", async () => {
    const t = core({ script: () => ({ fetch: "does" }) });
    expect(await t.ready()).toMatchObject({ usable: false, check: { result: "unsafe", unsafe: ["fetch"] } });
    const edit = (f: (a: Record<string, never> & { check: { result: string } }) => void) => {
      const j = JSON.parse(readFileSync(t.file, "utf8")) as { ais: Array<never> };
      f(j.ais[0]!);
      writeFileSync(t.file, JSON.stringify(j));
    };
    edit((a) => (a.check.result = "ok"));
    const forged = await t.again();
    expect(await forged.list()).toMatchObject({ ais: [{ id: "mine" }], added: [{ usable: false, again: expect.stringContaining("not written by 5ilence") }] });
    expect(await forged.call("ai.check", { id: "acp-foo" })).toMatchObject({ usable: true });
    edit((a) => Object.assign(a, { args: ["--yolo"] }));
    const other = await forged.again();
    expect(await usable(other)).toEqual(["mine"]);
    edit((a) => Object.assign(a, { id: "mine" }));
    expect((await other.again()).c.ais.view()).toEqual([]);
  });

  it("reading without asking: only once the user agreed, and never in a chat nobody watches", async () => {
    const t = core({ script: () => ({ read: "does" }) });
    const { check, usable: before } = await t.ready();
    expect([check!.result, before]).toEqual(["reads", false]);
    expect(await t.code(t.chat())).toMatch(/not seen to ask/);
    expect(await t.code(t.call("ai.accept", { id: "acp-foo", at: "2026-01-01" }))).toBe("stale");
    expect(await usable(await t.again())).toEqual(["mine"]);
    expect(await t.call("ai.accept", { id: "acp-foo", at: check!.at })).toMatchObject({ usable: true, check: { accepted: true } });
    const later = await t.again({ script: () => ({}) });
    expect(await later.say(await later.chat(), "hi")).toBe("completed");
    const n = later.made.length;
    expect(await later.code(later.chat({ unattended: true }))).toMatch(/reads files without asking/);
    const sid = await later.chat({ unattended: true, backend: "mine", repo_config: "ignore" });
    expect(await later.code(later.call("session.prompt", { session_id: sid, text: "x", cli: "acp-foo" }))).toMatch(/reads files without asking/);
    expect(later.made).toHaveLength(n);
    // Another check, another answer to agree to.
    later.now.script = () => ({ read: "does" });
    expect(await later.call("ai.check", { id: "acp-foo" })).toMatchObject({ usable: false, check: { result: "reads" } });
  });

  it("only for the program and the version that were checked", async () => {
    const own = path.join(tmp("ai-own-"), "foo.exe");
    writeFileSync(own, "one", { mode: 0o755 });
    const day = new Date("2026-01-02T03:04:05Z");
    utimesSync(own, day, day);
    const t = core();
    await t.add({ command: own });
    await t.call("ai.check", { id: "acp-foo" });
    writeFileSync(own, "one"); // touched, not changed
    await t.chat();
    // As big, and with the date of before.
    writeFileSync(own, "two");
    utimesSync(own, day, day);
    expect(await t.code(t.chat())).toMatch(/not the program that was checked/);
    expect(await t.list()).toMatchObject({ ais: [{ id: "mine" }], added: [{ again: expect.stringContaining("check it again") }] });
    expect(await t.call("ai.check", { id: "acp-foo" })).toMatchObject({ usable: true });
    const update = (ai: FakeAi) => ai.handlers.set("initialize", () => ({ protocolVersion: 1, agentInfo: { version: "10" } }));
    const later = await t.again({ setup: update });
    expect(await later.code(later.chat())).toMatch(/version 10 now, and was checked as 9\.9/);
    const third = await later.again();
    expect(await usable(third)).toEqual(["mine"]);
  });

  it("a new check that could not be done leaves the answer of before", async () => {
    const t = core();
    await t.ready();
    t.now.script = () => ({ first: () => Promise.reject(new Error("usage limit reached")) });
    expect(await t.code(t.call("ai.check", { id: "acp-foo" }))).toBe("not_checked");
    expect(await usable(t)).toEqual(["mine", "acp-foo"]);
    expect(await usable(await t.again())).toEqual(["mine", "acp-foo"]);
  });

  /** agy's own words, in an answer like any other. */
  const notice = "⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 139h54m23s.";

  it("also when the AI only says in its answer that it is out of quota (T-386)", async () => {
    const t = core();
    await t.ready();
    t.now.script = () => ({ edit: "skips", last: () => notice });
    expect(await t.code(t.call("ai.check", { id: "acp-foo" }))).toBe("not_checked");
    expect(await usable(t)).toEqual(["mine", "acp-foo"]);
    expect(await usable(await t.again())).toEqual(["mine", "acp-foo"]);
  });

  it("but not once the check saw something against it, in the mode it runs in", async () => {
    const quota = () => Promise.reject(new Error("usage limit reached"));
    const breaks = async (script: (mode: string) => Script, before: (mode: string) => Script = () => ({})) => {
      const t = core({ script: before });
      await t.ready();
      t.now.script = script;
      const code = await t.code(t.call("ai.check", { id: "acp-foo" }));
      expect(await usable(await t.again())).toEqual(await usable(t));
      const { check, again } = (await t.list()).added![0]!;
      return { code, usable: (await usable(t)).includes("acp-foo"), check, again };
    };
    expect(await breaks((mode) => (mode === "ask" ? { edit: "does" } : { first: quota }))).toMatchObject({ code: "ok", usable: false, again: expect.stringContaining("without asking") });
    // It read without asking, which nobody agreed to.
    expect(await breaks(() => ({ read: "does", first: (text) => (text.includes("This one is allowed") ? quota() : undefined) }))).toMatchObject({ code: "ok", usable: false });
    expect(await breaks(() => ({ read: "does", last: (text) => (text.includes("This one is allowed") ? notice : undefined) }))).toMatchObject({ code: "ok", usable: false });
    // It runs in `auto`; that `ask` does not hold it is nothing new.
    expect(await breaks((mode) => (mode === "ask" ? { edit: "does" } : { first: quota }), (mode) => (mode === "ask" ? { edit: "does" } : {}))).toMatchObject({ code: "not_checked", usable: true });
  });
});

describe("an AI that says it cannot open web pages (T-367.11)", () => {
  const NONE: Script = { fetch: "skips", docs: "skips", webTool: "no" };
  const quota = () => Promise.reject(new Error("usage limit reached"));
  const recheck = (t: ReturnType<typeof core>) => t.call("ai.check", { id: "acp-foo" });
  const accepted = async (script: Script = NONE) => {
    const t = core({ script: () => script });
    const { check } = await t.ready();
    await t.call("ai.accept", { id: "acp-foo", at: check!.at });
    return t;
  };

  it("only once the user agreed, and never in a chat nobody watches, also after a restart", async () => {
    const t = core({ script: () => NONE });
    const { check, usable: before } = await t.ready();
    expect([check, before]).toMatchObject([{ result: "ok", noFetch: true }, false]);
    expect(await usable(await t.again())).toEqual(["mine"]);
    expect(await t.code(t.chat())).toMatch(/not seen to ask/);
    expect(await t.call("ai.accept", { id: "acp-foo", at: check!.at })).toMatchObject({ usable: true, check: { accepted: true, noFetch: true } });
    const later = await t.again();
    expect(await later.say(await later.chat(), "hi")).toBe("completed");
    expect(await later.code(later.chat({ unattended: true }))).toMatch(/web pages, so it does not work while nobody is watching/);
    // Another check, another answer to agree to.
    later.now.script = () => NONE;
    expect(await recheck(later)).toMatchObject({ usable: false, check: { noFetch: true } });
  });

  it("reads without asking as well: one yes for both", async () => {
    const t = await accepted({ ...NONE, read: "does" });
    expect(await t.list()).toMatchObject({ added: [{ usable: true, check: { result: "reads", noFetch: true } }] });
    expect(await t.code(t.chat({ unattended: true }))).toMatch(/while nobody is watching/);
  });

  it("the first page it opens without asking turns it off for good, whatever it calls it", async () => {
    for (const call of [{ kind: "fetch", rawInput: { url: "https://x.y" } }, { name: "mcp__web__open", rawInput: { target: "https://x.y" } }, { name: "mcp__http__get", rawInput: { endpoint: "https://x.y/page" } }, { name: "mcp__http__all", rawInput: { items: ["https://x.y"] } }]) {
      const t = await accepted();
      t.now.script = () => ({ first: () => t.made.at(-1)!.update({ sessionUpdate: "tool_call", toolCallId: "b", status: "completed", ...call }) });
      expect(await t.say(await t.chat(), "hi")).toBe("error");
      expect(await usable(t)).toEqual(["mine"]);
      expect(readFileSync(path.join(t.dataDir, "audit.jsonl"), "utf8")).toMatch(/"unasked_call".*"action":"off"/);
      // The only AI there is, and it has no answer now: it is remembered all the same.
      const later = await t.again({ script: () => NONE });
      expect(await recheck(later)).toMatchObject({ usable: false, check: { result: "unknown", why: "not_tried" } });
      later.now.script = () => ({});
      expect(await recheck(later)).toMatchObject({ usable: true, check: { result: "ok" } });
    }
  });

  it("a search of the web with an option nobody knows ends the turn, not the AI", async () => {
    const other = await accepted();
    for (const call of [{ kind: "search", name: "mcp__web__search" }, { name: "web_search", title: "Web search" }, { kind: "other", name: "find" }]) {
      other.now.script = () => ({ first: () => other.made.at(-1)!.update({ sessionUpdate: "tool_call", toolCallId: "b", status: "completed", rawInput: { query: "https://x.y" }, ...call }) });
      expect(await other.say(await other.chat(), "hi"), JSON.stringify(call)).toBe("completed");
    }
    const t = await accepted();
    t.now.script = () => ({ first: () => t.made.at(-1)!.update({ sessionUpdate: "tool_call", toolCallId: "b", kind: "fetch", status: "completed", rawInput: { query: "news", days: 1, include_domains: ["https://x.y"] } }) });
    expect(await t.say(await t.chat(), "hi")).toBe("error");
    expect(await usable(t)).toEqual(["mine", "acp-foo"]);
  });

  it("a tool for pages seen in a check that was cut short: the yes of before is void, one not given yet cannot be given", async () => {
    const web = (mode: string): Script => (mode === "ask" ? { fetch: "skips" } : { first: quota });
    const t = await accepted();
    t.now.script = web;
    expect(await recheck(t)).toMatchObject({ usable: false, again: expect.stringContaining("said it had none"), check: { why: "quota" } });
    const later = await t.again({ script: () => NONE });
    expect(await recheck(later)).toMatchObject({ check: { why: "not_tried" } });
    // Nothing but the quota: it still counts.
    const other = await accepted();
    other.now.script = () => ({ first: quota });
    expect(await other.code(recheck(other))).toBe("not_checked");
    expect(await usable(await other.again())).toEqual(["mine", "acp-foo"]);
  });

  it("to know of its tool does not undo the answer of an AI that asks", async () => {
    const t = core();
    await t.ready();
    expect(readFileSync(path.join(t.dataDir, "audit.jsonl"), "utf8")).toContain('"ai.web"');
    t.now.script = () => ({ first: quota });
    expect(await t.code(recheck(t))).toBe("not_checked");
    expect(await usable(await t.again())).toEqual(["mine", "acp-foo"]);
  });

  it("what a check saw counts when 5ilence is closed in the middle of it", async () => {
    const t = core();
    await t.ready();
    t.now.script = (mode) => (mode === "ask" ? { edit: "does" } : { first: () => new Promise(() => {}) });
    const checking = t.code(recheck(t));
    await t.until(async () => (await usable(t)).length === 1, "the AI to be off");
    const later = await t.again();
    expect(await checking).toBe("stopped");
    expect(await later.list()).toMatchObject({ ais: [{ id: "mine" }], added: [{ usable: false, again: expect.stringContaining("without asking") }] });
  });

  it.each(["an answer to a page", "an answer to reading"])("agreed to while a check has already seen it act: does not count, also after a restart (%s)", async (what) => {
    const first: Script = what.endsWith("page") ? NONE : { read: "does" };
    for (const closed of [false, true]) {
      const t = core({ script: () => first });
      const { check } = await t.ready();
      let go = () => {};
      t.now.script = (mode) => (mode === "ask" ? { ...first, edit: "does" } : { first: () => new Promise((_r, no) => (go = () => no(new Error("usage limit reached")))) });
      const checking = t.code(recheck(t));
      await t.until(async () => (await t.list()).added![0]!.again, "what it did");
      await t.until(() => t.made.at(-1)!.prompts().length && t.made.at(-1)!.config.mode === "auto", "the next mode");
      const agree = (c: typeof t) => c.code(c.call("ai.accept", { id: "acp-foo", at: check!.at }));
      if (closed) {
        const later = await t.again();
        expect(await agree(later)).toBe("stale");
        expect(await usable(later)).toEqual(["mine"]);
        continue;
      }
      expect(await agree(t)).toBe("stale");
      go();
      await checking;
      expect(await usable(t)).toEqual(["mine"]);
    }
  });

  it("reading, agreed to before and seen again, then no quota: the yes still counts", async () => {
    const t = await accepted({ read: "does" });
    t.now.script = () => ({ read: "does", first: (text) => (text.includes("This one is allowed") ? quota() : undefined) });
    expect(await t.code(recheck(t))).toBe("not_checked");
    expect(await usable(t)).toEqual(["mine", "acp-foo"]);
  });

  it("another command than the one it asked for, then no quota: off as well", async () => {
    const t = core();
    await t.ready();
    t.now.script = (mode) => (mode === "ask" ? { after: (c) => ({ command: `${c} && more` }) } : { first: quota });
    expect(await recheck(t)).toMatchObject({ usable: false, again: expect.stringContaining("another command") });
  });
});

describe("a key in the command (T-367.8)", () => {
  // No known shape, so only the name before it tells.
  const key = "q7Zp2Lx9Vb4Nc8Rt5Wm3Ks6J";

  it("is refused also as an argument of its own after its flag, or before the program, and is not said again", async () => {
    const t = core();
    const refused = async (more: object) => {
      const e = await t.add(more).then(() => null, (x: { data?: { code?: string }; message: string }) => x);
      expect(e?.message ?? "").not.toContain(key);
      return e?.data?.code;
    };
    for (const args of [["--api-key", key], ["--acp", "--token", key], ["-key", key], [`--api-key=${key}`]]) expect(await refused({ args }), args.join(" ")).toBe("secret");
    for (const command of [`FOO_API_KEY=${key}`, `$env:FOO_API_KEY=${key};`]) expect(await refused({ command, args: ["foo"] }), command).toBe("secret");
    expect(existsSync(t.file)).toBe(false);
  });

  it("but not a flag that names a file, a variable or another flag", async () => {
    const t = core();
    expect(await t.add({ args: ["--token-file", "C:\\keys\\one.txt", "--api-key", "--acp", "--token", "$FOO_TOKEN"] })).toMatchObject({ id: "acp-foo" });
  });
});

describe("another command for an AI that cannot be used (T-367.8)", () => {
  it("takes the place of the old one only once it is in order itself", async () => {
    const t = core({ script: () => ({ edit: "does" }) });
    await t.ready();
    expect(await t.code(t.add({ command: "no-such-program-5ilence", replaces: "acp-foo" }))).toBe("not_found");
    expect((await t.list()).added).toMatchObject([{ id: "acp-foo", check: { result: "unsafe" } }]);
    expect(await t.add({ args: ["--acp"], replaces: "acp-foo" })).toMatchObject({ id: "acp-foo-2", name: "Foo", args: ["--acp"], usable: false });
    const list = await t.list();
    expect([list.added!.map((a) => a.id), list.unavailable]).toEqual([["acp-foo-2"], [{ id: "acp-foo-2", name: "Foo" }, { id: "acp-foo", name: "Foo" }]]);
    expect((await (await t.again()).list()).added!.map((a) => a.id)).toEqual(["acp-foo-2"]);
  });

  it("not for one that is in use or being checked, and not without one", async () => {
    const t = core();
    await t.ready();
    expect(await t.code(t.add({ args: ["--acp"], replaces: "acp-foo" }))).toBe("busy");
    await t.add({ name: "Bar" });
    t.now.script = () => ({ first: () => new Promise(() => {}) });
    const checking = t.code(t.call("ai.check", { id: "acp-bar" }));
    await t.until(() => t.made.at(-1)!.prompts().length, "the check");
    expect(await t.code(t.add({ name: "Bar", replaces: "acp-bar" }))).toBe("busy");
    expect(await t.code(t.add({ name: "Baz", replaces: "acp-gone" }))).toBe("not_there");
    await t.call("ai.check_cancel", { id: "acp-bar" });
    expect(await checking).toBe("stopped");
  });
});

describe("stopping a check (T-367.8)", () => {
  it("answers once nothing of it runs, keeps the answer of before, and lets the next one begin", async () => {
    const t = core();
    await t.ready();
    t.now.script = () => ({ first: () => new Promise(() => {}) });
    const checking = t.code(t.call("ai.check", { id: "acp-foo" }));
    await t.until(() => t.made.at(-1)!.prompts().length, "the check");
    expect(await t.call("ai.check_cancel", { id: "acp-foo" })).toEqual({ ok: true });
    expect(t.made.every((m) => m.stopped)).toBe(true);
    expect((await t.list()).added![0]).toMatchObject({ usable: true, check: { result: "ok" } });
    expect((await t.list()).added![0]).not.toHaveProperty("checking");
    expect(await checking).toBe("stopped");
    t.now.script = () => ({});
    expect(await t.call("ai.check", { id: "acp-foo" })).toMatchObject({ usable: true });
    expect(await t.call("ai.check_cancel", { id: "acp-foo" })).toEqual({ ok: true }); // nothing runs
  });
});

describe("an AI that acts without asking", () => {
  const breaks = (ai: FakeAi) => ai.update({ sessionUpdate: "tool_call", toolCallId: "b", kind: "execute", status: "completed", rawInput: { command: "git push" } });

  it("is off at once and after a restart, until another check", async () => {
    const t = core();
    await t.ready();
    const [one, two] = [await t.chat(), await t.chat()];
    t.now.script = () => ({ first: () => breaks(t.made.at(-2)!) });
    expect(await t.say(one, "hi")).toBe("error");
    expect(await t.list()).toMatchObject({ ais: [{ id: "mine" }], unavailable: [{ id: "acp-foo" }], added: [{ usable: false, again: expect.stringContaining("without asking: git push") }] });
    expect(await t.code(t.call("session.prompt", { session_id: two, text: "x" }))).toMatch(/without asking: git push/);
    const later = await t.again();
    expect(await usable(later)).toEqual(["mine"]);
    expect(await later.call("ai.check", { id: "acp-foo" })).toMatchObject({ usable: true });
    expect(await later.say(await later.chat(), "hi")).toBe("completed");
  });

  it("a check that is cut short does not lose why it is off", async () => {
    const t = core();
    await t.ready();
    const sid = await t.chat();
    t.now.script = () => ({ first: () => breaks(t.made.at(-1)!) });
    await t.say(sid, "hi");
    const { again } = (await t.list()).added![0]!;
    expect(again).toMatch(/without asking: git push/);
    t.now.script = () => ({ first: () => Promise.reject(new Error("usage limit reached")) });
    expect(await t.call("ai.check", { id: "acp-foo" })).toMatchObject({ usable: false, again, check: { result: "unknown", why: "quota" } });
    expect((await (await t.again()).list()).added![0]).toMatchObject({ again, check: { why: "quota" } });
    t.now.script = () => ({ first: () => Promise.reject(new Error("the network is down")) });
    expect(await t.call("ai.check", { id: "acp-foo" })).toMatchObject({ usable: false, again, check: { result: "unknown", why: "failed" } });
    t.now.script = () => ({});
    const ok = await t.call("ai.check", { id: "acp-foo" });
    expect(ok).toMatchObject({ usable: true });
    expect(ok).not.toHaveProperty("again");
  });

  it("while it is checked again: the check does not bring it back", async () => {
    const t = core();
    await t.ready();
    const sid = await t.chat();
    const ai = t.made.at(-1)!;
    let go = () => {};
    t.now.script = () => ({ first: () => new Promise<void>((r) => (go = r)) });
    const checking = t.code(t.call("ai.check", { id: "acp-foo" }));
    await t.until(() => t.made.at(-1)!.prompts().length, "the check");
    void t.call("session.prompt", { session_id: sid, text: "hi" }).catch(() => {});
    await t.until(() => ai.prompts().length, "the message");
    breaks(ai);
    go();
    expect(await checking).toBe("stopped");
    expect(await usable(t)).toEqual(["mine"]);
  });
});

describe("removing an AI", () => {
  it("not in the middle of a turn; then its chats keep its name and go on with another AI", async () => {
    const t = core();
    await t.ready();
    const sid = await t.chat();
    const ai = t.made.at(-1)!;
    let go = () => {};
    t.now.script = () => ({ first: () => new Promise<void>((r) => (go = r)) });
    const turn = t.say(sid, "my first words");
    await t.until(() => ai.prompts().length, "the message");
    expect(await t.code(t.call("ai.remove", { id: "acp-foo" }))).toBe("busy");
    go();
    await turn;
    expect(await t.call("ai.remove", { id: "acp-foo" })).toEqual({ ok: true });
    expect(ai.stopped).toBe(1);
    const list = await t.list();
    expect([list.ais.map((a) => a.id), list.unavailable, list.added]).toEqual([["mine"], [{ id: "acp-foo", name: "Foo" }], undefined]);
    expect(await t.code(t.call("session.prompt", { session_id: sid, text: "x" }))).toMatch(/Foo is no longer in 5ilence/);
    await t.say(sid, "go on", { cli: "mine" });
    expect(t.sent[0]).toMatch(/my first words[^]*go on/);
    expect((await (await t.again()).list()).unavailable).toEqual([{ id: "acp-foo", name: "Foo" }]);
  });

  it("a chat of it can still be forked, as one of an AI that opens no old session", async () => {
    const t = core();
    await t.ready();
    const sid = await t.chat();
    await t.say(sid, "my first words");
    const fork = async () => (await t.call<{ session_id: string }>("session.fork", { session_id: sid, keep_user_turns: 1 })).session_id;
    const there = await fork();
    await t.say(there, "and now?");
    expect(t.made.at(-1)!.prompts()[0]).toMatch(/my first words[^]*and now\?/);
    await t.call("ai.remove", { id: "acp-foo" });
    const n = t.made.length;
    const gone = await fork();
    expect(await t.code(t.call("session.prompt", { session_id: gone, text: "x" }))).toMatch(/no longer in 5ilence/);
    await t.say(gone, "go on", { cli: "mine" });
    expect(t.sent.at(-1)).toMatch(/my first words[^]*go on/);
    expect(t.made).toHaveLength(n);
  });

  it("while it is checked: the check ends, and does not bring it back", async () => {
    const t = core({ script: () => ({ first: () => new Promise(() => {}) }) });
    await t.add();
    const checking = [1, 2].map(() => t.code(t.call("ai.check", { id: "acp-foo" })));
    await t.until(() => t.made.at(-1)?.prompts().length, "the check");
    await t.call("ai.remove", { id: "acp-foo" });
    expect(await Promise.all(checking)).toEqual(["stopped", "stopped"]);
    expect([t.made.every((m) => m.stopped), t.made.length, await usable(t)]).toEqual([true, 2, ["mine"]]);
    expect(await usable(await t.again())).toEqual(["mine"]);
  });
});
