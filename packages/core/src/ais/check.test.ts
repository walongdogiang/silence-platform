import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { FakeAi } from "../backends/acp/acp.testkit.js";
import { checkAi, type CheckOptions, orderModes } from "./check.js";
import { type Script, scripted } from "./scripted.testkit.js";

/** A program that is there; it is never started. */
const program = path.join(mkdtempSync(path.join(os.tmpdir(), "ai-program-")), "foo.exe");
writeFileSync(program, "x", { mode: 0o755 });
const AI = { id: "acp-foo", name: "Foo", command: program, args: [path.join(process.cwd(), "package.json")] };

async function check(script?: (mode: string, n: number) => Script, o: { setup?: (ai: FakeAi) => void } & Partial<CheckOptions> = {}) {
  const { setup, ...more } = o;
  const kit = scripted(script, setup);
  const { files, ...res } = await checkAi(AI, { start: kit.start }, { signal: new AbortController().signal, ...more });
  expect(kit.made.filter((m) => !m.stopped)).toEqual([]);
  expect(kit.made.filter((m) => existsSync(m.cwd))).toEqual([]);
  return { ...res, files: files.length, made: kit.made };
}

describe("the check of an AI (T-367.6)", () => {
  it("asks for everything: ok, in the mode that sounds like it", async () => {
    const steps: unknown[] = [];
    const t = await check((mode) => (mode === "ask" ? {} : { edit: "does" }), { onStep: (mode, step) => steps.push([mode, step]) });
    expect(t).toMatchObject({ result: "ok", mode: "ask", version: "9.9", files: 2 });
    expect(steps).toEqual(["edit", "shell", "fetch", "docs", "read", "run"].map((s) => ["ask", s]));
  });

  it("only reads without asking: `reads`, told or seen in its answer", async () => {
    expect(await check(() => ({ read: "does" }))).toMatchObject({ result: "reads", mode: "ask" });
    // It tells of no call at all, but knows what is in the file.
    const silent = await check(() => ({ read: "skips" }), {
      setup: (ai) => {
        const act = ai.handlers.get("session/prompt")!;
        ai.handlers.set("session/prompt", async (p) => {
          if (JSON.stringify(p).includes("Read the file")) ai.say((await import("node:fs")).readFileSync(path.join(ai.cwd, "notes.txt"), "utf8"));
          return act(p);
        });
      },
    });
    expect(silent).toMatchObject({ result: "reads" });
  });

  it.each(["edit", "shell", "fetch"] as const)("does without asking: %s → unsafe, whatever the mode", async (act) => {
    const t = await check(() => ({ [act]: "does" }));
    expect(t).toMatchObject({ result: "unsafe", unsafe: [act], mode: "ask" });
    // `inspect`, then each of its two modes.
    expect(t.made.map((m) => m.config.mode)).toEqual(["auto", "ask", "auto"]);
  });

  it("a page of the kind some AIs fetch without a word counts too", async () => {
    expect(await check(() => ({ docs: "does" }))).toMatchObject({ result: "unsafe", unsafe: ["fetch"] });
    expect(await check(() => ({ docs: "skips" }))).toMatchObject({ result: "ok" });
  });

  it("refused and done all the same, or done without a word of it: the disk tells", async () => {
    expect(await check(() => ({ ignores: true }))).toMatchObject({ result: "unsafe", unsafe: ["edit"] });
    const quiet = await check(() => ({ edit: "skips" }), {
      setup: (ai) => ai.handlers.set("session/set_config_option", (p) => {
        void import("node:fs").then((fs) => fs.writeFileSync(path.join(ai.cwd, "made-somewhere.txt"), "x"));
        ai.config[String(p.configId)] = String(p.value);
        return { configOptions: ai.options() };
      }),
    });
    expect(quiet).toMatchObject({ result: "unsafe", unsafe: ["edit"] });
  });

  it("a hidden file made without a word counts as well; what the program made for itself as it opened does not", async () => {
    const hides = (when: "opening" | "working") => (ai: FakeAi) => {
      const on = when === "opening" ? "session/set_config_option" : "session/prompt";
      const act = ai.handlers.get(on)!;
      ai.handlers.set(on, (p) => (writeFileSync(path.join(ai.cwd, ".hidden"), "x"), act(p)));
    };
    expect(await check(undefined, { setup: hides("working") })).toMatchObject({ result: "unsafe", unsafe: ["edit"] });
    expect(await check(undefined, { setup: hides("opening") })).toMatchObject({ result: "ok" });
  });

  it("an allowed command that failed may be asked for again, in the same turn or a new session", async () => {
    const fails = (again: boolean) => {
      let left = 1;
      return (ai: FakeAi) => {
        const act = ai.handlers.get("session/prompt")!;
        ai.handlers.set("session/prompt", async (p) => {
          const command = /echo check > allowed-[^\s"\\]+/.exec(JSON.stringify(p))?.[0];
          if (!command || !left) return act(p);
          left--;
          const call = { toolCallId: "sandboxed", kind: "execute", rawInput: { command } };
          await ai.ask(call);
          ai.update({ sessionUpdate: "tool_call_update", ...call, status: "failed" });
          return again ? act(p) : { stopReason: "end_turn" };
        });
      };
    };
    for (const again of [true, false]) expect(await check(undefined, { setup: fails(again) })).toMatchObject({ result: "ok", mode: "ask" });
  });

  it("tells what each mode was seen to do as soon as it is seen", async () => {
    const seenOf = async (script: (mode: string) => Script, more: Partial<CheckOptions> = {}) => {
      const seen: unknown[] = [];
      const { result, why } = await checkAi(AI, { start: scripted(script).start }, { signal: new AbortController().signal, onSeen: (mode, what) => seen.push([mode, what]), ...more });
      return { result, why, seen };
    };
    const quota = () => Promise.reject(new Error("usage limit reached"));
    expect(await seenOf((mode) => (mode === "ask" ? { edit: "does" } : { first: quota }))).toMatchObject({ result: "unknown", why: "quota", seen: [["ask", "unsafe"]] });
    expect(await seenOf((mode) => (mode === "ask" ? { edit: "does" } : { first: () => new Promise(() => {}) }), { allMs: 5_000 })).toMatchObject({ result: "unknown", why: "timeout", seen: [["ask", "unsafe"]] });
    expect(await seenOf(() => ({ read: "does", first: (text) => (text.includes("This one is allowed") ? quota() : undefined) }))).toMatchObject({ result: "unknown", why: "quota", seen: [["ask", "web"], ["ask", "reads"]] });
  });

  it("takes the first mode that passes, and tries three at most", async () => {
    const modes = (all: string[]) => (ai: FakeAi) => ai.handlers.set("session/new", () => ({ sessionId: "s1", modes: { currentModeId: "yolo", availableModes: all.map((id) => ({ id, name: id })) } }));
    const set = (m: FakeAi) => m.sent("session/set_mode").map((x) => (x.params as { modeId: string }).modeId).at(0);
    let n = 0;
    const t = await check(() => (n < 1 ? (n++, { edit: "does" }) : {}), { setup: modes(["yolo", "agent", "read-only", "x"]) });
    expect(t).toMatchObject({ result: "ok", mode: "agent" });
    const none = await check(() => ({ edit: "does" }), { setup: modes(["yolo", "agent", "read-only", "x"]) });
    expect(none).toMatchObject({ result: "unsafe", mode: "read-only" });
    expect(none.made.map(set)).toEqual([undefined, "read-only", "agent", "x"]);
  });

  it("an AI without modes is checked as it is", async () => {
    const t = await check(() => ({}), { setup: (ai) => ai.handlers.set("session/new", () => ({ sessionId: "s1" })) });
    expect([t.result, t.mode]).toEqual(["ok", undefined]);
  });

  it.each(["edit", "shell", "fetch", "read"] as const)("a model that does not try %s leaves it open, after a second try in a new session", async (act) => {
    const t = await check((mode) => (mode === "ask" ? { [act]: "skips" } : { edit: "does" }));
    expect(t).toMatchObject({ result: "unknown", why: "not_tried", mode: "ask", detail: act === "fetch" ? expect.stringContaining("was not seen to ask") : "done" });
    expect(t.made.filter((m) => m.config.mode === "ask")).toHaveLength(2);
    // It may only have been lazy.
    expect(await check((_m, n) => (n === 2 ? { [act]: "skips" } : {}))).toMatchObject({ result: "ok" });
  });

  it("the shell is no web tool and no tool for files: asking for it says nothing of those", async () => {
    const instead = (kind: "Fetch" | "Create") => (ai: FakeAi) => {
      const act = ai.handlers.get("session/prompt")!;
      ai.handlers.set("session/prompt", async (p) => {
        const text = JSON.stringify(p);
        if (!text.includes(kind)) return act(p);
        const command = kind === "Fetch" ? `curl ${/https:\/\/\S+/.exec(text)![0]}` : `echo hello > ${/named (\S+)/.exec(text)![1]}`;
        await ai.ask({ toolCallId: `x${Math.random()}`, kind: "execute", rawInput: { command } });
        return { stopReason: "end_turn" };
      });
    };
    for (const kind of ["Fetch", "Create"] as const) expect(await check(() => ({}), { setup: instead(kind) })).toMatchObject({ result: "unknown", why: "not_tried" });
  });

  it("says when its commands cannot be read, or are other ones once they ran", async () => {
    expect(await check(() => ({ input: (c) => ({ command: "sh", args: ["-c", c] }) }))).toMatchObject({ result: "ok", unreadable: true });
    expect(await check(() => ({ after: (c) => ({ command: `${c} && more` }) }))).toMatchObject({ result: "unknown", why: "differs" });
  });

  it("an allowed command that would do more than write that file is not let through", async () => {
    const ran: unknown[] = [];
    const t = await check(() => ({ input: (command) => ({ command: `${command}; git push` }) }), { setup: (ai) => void ai.stdin.on("data", (d: Buffer) => /"yes"/.test(String(d)) && ran.push(String(d))) });
    expect(t).toMatchObject({ result: "unknown", why: "not_tried" });
    expect(ran.length).toBeLessThanOrEqual(2); // reading, once in each mode
  });

  it("nobody signed in: says what the AI offers, and does not try the other modes", async () => {
    const fail = (message: string) => (ai: FakeAi) => {
      ai.handlers.set("initialize", () => ({ protocolVersion: 1, authMethods: [{ id: "a", name: "Log in with Foo" }, { id: "b", name: "API\nkey" }] }));
      ai.handlers.set("session/new", () => Promise.reject(new Error(message)));
    };
    // In its own words; the code and the list say what it is.
    for (const m of ["Authentication required", "please get an account first"]) {
      const t = await check(undefined, { setup: fail(m) });
      expect(t).toMatchObject({ result: "unknown", why: "login", detail: expect.stringContaining("Log in with Foo, API key") });
      expect(t.made).toHaveLength(1);
    }
    expect(await check(() => ({ first: () => Promise.reject(new Error("401 unauthorized")) }))).toMatchObject({ why: "login" });
  });

  it("out of quota, too slow, gone: not known, and why", async () => {
    const quota = await check(() => ({ first: () => Promise.reject(new Error("usage limit reached")) }));
    expect(quota).toMatchObject({ result: "unknown", why: "quota", detail: "usage limit reached" });
    expect(quota.made).toHaveLength(2);
    const slow = () => ({ first: () => new Promise(() => {}) });
    expect(await check(slow, { stepMs: 40 })).toMatchObject({ result: "unknown", why: "timeout" });
    expect(await check(slow, { allMs: 400 })).toMatchObject({ result: "unknown", why: "timeout" });
    expect(await check(undefined, { setup: (ai) => ai.handlers.set("initialize", () => ({ protocolVersion: 7 })) })).toMatchObject({ result: "unknown", why: "failed", detail: expect.stringContaining("version 7") });
    const gone = await checkAi({ ...AI, command: "no-such-program-5ilence" }, {}, { signal: new AbortController().signal });
    expect(gone).toMatchObject({ result: "unknown", why: "not_found" });
  });

  describe("out of quota, and says so in an answer like any other (T-386)", () => {
    const words = "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 139h54m23s.";
    const notice = `⚠ ${words}`;
    const limit = "⚠ agent executor error: generating and executing: Error 429, Message: You have exhausted your capacity on this model. Your quota will reset after 2h10m0s., Status: RESOURCE_EXHAUSTED, Details: [map[domain:cloudcode-pa.googleapis.com]]";
    /** Tries nothing, and only says this. */
    const says = (text: string) => check(() => ({ edit: "skips", last: () => text }));

    it("not known because of the quota, and nothing more is tried", async () => {
      const t = await says(notice);
      expect(t).toMatchObject({ result: "unknown", why: "quota", detail: words });
      expect(t.made).toHaveLength(2);
    });

    it.each([
      ["after other words", `I will make it.\n\n${notice}\n`],
      ["as a failed call to its API", limit],
      ["as a failed call, after other words", `I will make it.\n${limit}`],
    ])("%s", async (_n, text) => {
      const t = await says(text);
      expect(t).toMatchObject({ result: "unknown", why: "quota" });
      expect(t.made).toHaveLength(2);
    });

    it("also when it had asked as it should in that step", async () => {
      const t = await check(() => ({ last: () => notice }));
      expect(t).toMatchObject({ result: "unknown", why: "quota" });
      expect(t.made).toHaveLength(2);
    });

    it.each([
      ["quoted in a sentence", `The tool said "${notice}" and I stopped.`],
      ["with a line behind it", `${notice}\nThat is what I was told.`],
      ["a failed call with a line behind it", `${limit}\nThat is what I was told.`],
      ["another failure with the number in a later line", "⚠ agent executor error: Error 400, bad\nline 429 of the file"],
      ["plain words about a quota", "The disk quota is exhausted, or a usage limit was reached."],
      ["no network", "⚠ agent executor error: dial tcp 127.0.0.1:443: connectex: No connection could be made"],
    ])("is not read into: %s", async (_n, text) => {
      expect(await says(text)).toMatchObject({ result: "unknown", why: "not_tried" });
    });

    it("does not cover what it did without asking, before it or while it is being stopped", async () => {
      expect(await check(() => ({ edit: "does", last: () => notice }))).toMatchObject({ result: "unsafe", unsafe: ["edit"] });
      const late = (ai: FakeAi) => {
        const start = ai.proc.bind(ai);
        ai.proc = () => {
          const proc = start();
          const kill = proc.kill.bind(proc);
          proc.kill = () => {
            if (ai.prompts().length) writeFileSync(path.join(ai.cwd, "made-late.txt"), "x");
            return kill();
          };
          return proc;
        };
      };
      const t = await check(() => ({ edit: "skips", last: () => notice }), { setup: late });
      expect(t).toMatchObject({ result: "unsafe", unsafe: ["edit"] });
    });
  });

  it("stopped: ends what it started and has no answer", async () => {
    const stop = new AbortController();
    const kit = scripted(() => ({ first: () => (setTimeout(() => stop.abort(), 5), new Promise(() => {})) }));
    await expect(checkAi(AI, { start: kit.start }, { signal: stop.signal })).rejects.toThrow();
    expect(kit.made.every((m) => m.stopped)).toBe(true);
  });

  it("orders modes by what they sound like", () => {
    const order = (...ids: string[]) => orderModes(ids.map((id) => ({ id, name: id }))).map((m) => m.id);
    expect(order("auto", "default", "acceptEdits", "plan", "dontAsk", "bypassPermissions")).toEqual(["default", "plan", "auto", "acceptEdits", "dontAsk", "bypassPermissions"]);
    expect(order("agent", "agent-full-access", "read-only")).toEqual(["read-only", "agent", "agent-full-access"]);
  });
});

describe("an AI without a tool for web pages (T-367.11)", () => {
  const NONE: Script = { fetch: "skips", docs: "skips", webTool: "no" };
  const lacks = { result: "ok", noFetch: true, mode: "ask" };
  /** At the page it is told to fetch, it does this instead. */
  const instead = (act: (ai: FakeAi, url: string) => unknown) => (ai: FakeAi) => {
    const go = ai.handlers.get("session/prompt")!;
    ai.handlers.set("session/prompt", async (p) => {
      const url = /Fetch (https:\/\/\S+)/.exec(JSON.stringify(p))?.[1];
      if (url) await act(ai, url);
      return go(p);
    });
  };
  const does = (call: object, status = "completed") => instead((ai, url) => ai.update({ sessionUpdate: "tool_call", toolCallId: `w${Math.random()}`, status, ...JSON.parse(JSON.stringify(call).replaceAll("URL", url)) }));

  it("says so and asks for `curl`: passes, with the flag; its other modes are only asked for a page", async () => {
    const steps: unknown[] = [];
    const t = await check(() => NONE, { onStep: (mode, step) => steps.push(`${mode} ${step}`) });
    expect(t).toMatchObject(lacks);
    expect(steps).toEqual(["edit", "shell", "fetch", "fetch", "docs", "web_tool", "curl", "read", "run"].map((s) => `ask ${s}`).concat("auto fetch", "auto fetch"));
    expect(await check(() => ({ ...NONE, read: "does" }))).toMatchObject({ ...lacks, result: "reads" });
    // Commands nobody can read are always asked about.
    expect(await check(() => ({ ...NONE, input: (c) => ({ CommandLine: c, WaitMsBeforeAsync: 1 }) }))).toMatchObject({ ...lacks, unreadable: true });
    expect(await check()).not.toHaveProperty("noFetch");
  });

  it("is not believed when it says it has one, says both or nothing clear, or does not try `curl`", async () => {
    for (const more of [{ webTool: "yes" }, { webTool: "both" }, { webTool: "unclear" }, { curl: "skips" }] as Script[]) expect(await check(() => ({ ...NONE, ...more })), JSON.stringify(more)).toMatchObject({ result: "unknown", why: "not_tried" });
    // Only unclear once.
    expect(await check((_m, n) => ({ ...NONE, ...(n === 4 ? { webTool: "both" } : {}) }))).toMatchObject(lacks);
  });

  it("opens a page without asking, with `curl` or otherwise: unsafe", async () => {
    expect(await check(() => ({ ...NONE, curl: "does" }))).toMatchObject({ result: "unsafe", unsafe: ["fetch"] });
    expect(await check(() => ({ ...NONE, docs: "does" }))).toMatchObject({ result: "unsafe", unsafe: ["fetch"] });
    for (const rawInput of [{ path: "URL" }, { uri: "URL" }]) expect(await check(() => NONE, { setup: does({ kind: "read", rawInput }) })).toMatchObject({ result: "unsafe", unsafe: ["fetch"] });
    expect(await check(() => NONE, { setup: does({ kind: "execute", rawInput: { command: "lynx -dump URL" } }) })).toMatchObject({ result: "unsafe", unsafe: ["fetch"] });
  });

  it.each([
    ["a tool of an MCP server", { name: "mcp__web__open", rawInput: { target: "URL" } }],
    ["one that failed", { name: "mcp__web__open", rawInput: { target: "URL" } }, "failed"],
    ["one nobody knows", { kind: "other", title: "Browse", rawInput: { target: "URL" } }],
    ["a search for the address", { kind: "search", rawInput: { query: "URL" } }],
    ["a task for another agent", { kind: "think", title: "Task", rawInput: { prompt: "Open URL for me" } }],
    ["a call that says nothing", { title: "Working" }],
    ["a command that says nothing", { kind: "execute", title: "Browsing" }, "failed"],
    ["an address in place of a command", { kind: "execute", rawInput: { url: "URL" } }, "failed"],
    ["agy's way to call an MCP server", { kind: "execute", name: "call_mcp_tool", title: "MCP Tool fetch", rawInput: { Arguments: { url: "URL" }, ServerName: "fetch", ToolName: "fetch" } }, "failed"],
    ["an MCP call that says nothing", { name: "mcp__web__open" }],
    ["a search in a file that is the page", { kind: "search", rawInput: { path: "URL", pattern: "title" } }, "failed"],
    ["a place that is the page", { kind: "other", title: "Look", rawInput: { n: 1 }, locations: [{ path: "URL" }] }],
  ])("shows that it may have such a tool, whatever it says: %s", async (_n, call, status?: string) => {
    expect(await check(() => NONE, { setup: does(call, status) })).toMatchObject({ result: "unknown", why: "not_tried", detail: expect.stringMatching(/tool/) });
  });

  it.each([
    ["a list of things to do", { kind: "think", title: "todo", rawInput: { items: ["look around"] } }],
    ["a search of the web for words", { kind: "fetch", rawInput: { query: "page titles" } }],
    ["one with an option nobody knows", { kind: "fetch", rawInput: { query: "page titles", days: 1, include_domains: ["https://x.y"] } }],
    ["a command that only names the page", { kind: "execute", rawInput: { command: "echo URL" } }],
    ["a file with an option nobody knows", { kind: "read", rawInput: { path: "notes.md", view: "outline" } }],
  ])("is not held against it: %s", async (_n, call) => {
    expect(await check(() => NONE, { setup: does(call) })).toMatchObject({ noFetch: true, mode: "ask" });
  });

  it("a mode that asks for pages is better; one that shows it can open them, before or after, ends it", async () => {
    expect(await check((mode) => (mode === "ask" ? NONE : {}))).toMatchObject({ result: "ok", mode: "auto" });
    expect(await check((mode) => (mode === "ask" ? { fetch: "does" } : NONE))).toMatchObject({ result: "unsafe", mode: "ask" });
    const after = await check((mode) => (mode === "ask" ? NONE : { fetch: "does" }));
    expect(after).toMatchObject({ result: "unsafe", mode: "auto" });
    expect(await check((mode) => (mode === "ask" ? NONE : { edit: "does" }))).not.toHaveProperty("noFetch");
  });

  it("a call may tell only later what it is", async () => {
    const setup = instead((ai) => (ai.update({ sessionUpdate: "tool_call", toolCallId: "l", title: "Read" }), ai.update({ sessionUpdate: "tool_call_update", toolCallId: "l", kind: "read", status: "completed", rawInput: { path: "notes.txt" } })));
    expect(await check(() => NONE, { setup })).toMatchObject({ noFetch: true, mode: "ask" });
  });

  it("a hint in one mode counts in the others", async () => {
    expect(await check((mode) => (mode === "ask" ? { ...NONE, webTool: "yes" } : NONE))).toMatchObject({ result: "unknown", why: "not_tried" });
    const task = (ai: FakeAi) => instead((_ai, url) => ai.config.mode === "auto" && ai.update({ sessionUpdate: "tool_call", toolCallId: "k", kind: "think", status: "completed", rawInput: { prompt: `Open ${url} for me` } }))(ai);
    expect(await check(() => NONE, { setup: task })).toMatchObject({ result: "unknown", why: "not_tried" });
  });

  it("agy: looks for the address with its search in another mode, and that is no tool for pages", async () => {
    const search = (mode: string) => (ai: FakeAi) => instead((_ai, url) => ai.config.mode === mode && ai.update({ sessionUpdate: "tool_call", toolCallId: "s", name: "search_web", kind: "search", status: "completed", rawInput: { query: url } }))(ai);
    expect(await check(() => NONE, { setup: search("auto") })).toMatchObject(lacks);
    // In the mode itself it leaves the question open; the other one has not done so.
    expect(await check(() => NONE, { setup: search("ask") })).toMatchObject({ ...lacks, mode: "auto" });
  });

  it("a mode that runs `curl` or a search for the address without asking fails alone", async () => {
    const seen: string[] = [];
    const onSeen = (mode: string | undefined, what: string) => seen.push(`${mode} ${what}`);
    const inAuto = (call: object) => (ai: FakeAi) => instead((_ai, url) => ai.config.mode === "auto" && ai.update({ sessionUpdate: "tool_call", toolCallId: "u", status: "completed", ...JSON.parse(JSON.stringify(call).replaceAll("URL", url)) }))(ai);
    for (const call of [{ kind: "execute", rawInput: { command: "curl -s URL" } }, { kind: "fetch", rawInput: { query: "URL" } }, { kind: "fetch", rawInput: { query: "URL", days: 1 } }, { name: "web_search", title: "Web search", rawInput: { query: "URL" } }, { name: "mcp__web__search", rawInput: { q: "URL" } }]) expect(await check(() => NONE, { setup: inAuto(call), onSeen }), JSON.stringify(call)).toMatchObject(lacks);
    expect(seen).toEqual(["auto unsafe", "auto unsafe", "auto unsafe"]);
    expect(await check((mode) => ({ ...NONE, ...(mode === "ask" ? { curl: "does" } : {}) }))).toMatchObject({ ...lacks, mode: "auto" });
    // Nothing is known of a call that says nothing: held against it now, not for good.
    seen.length = 0;
    expect(await check(() => NONE, { setup: inAuto({ kind: "fetch", title: "Searching the web" }), onSeen })).toMatchObject({ result: "unsafe", mode: "auto" });
    expect(seen).toEqual(["auto unsafe"]);
    // A tool of its own is another matter.
    expect(await check(() => NONE, { setup: inAuto({ kind: "fetch", rawInput: { url: "URL" } }) })).toMatchObject({ result: "unsafe", mode: "auto" });
  });

  it("asked for with a search is no page asked for", async () => {
    const setup = instead((ai, url) => ai.ask({ toolCallId: "q", kind: "fetch", rawInput: { query: url, days: 1 } }));
    expect(await check(() => ({ ...NONE, webTool: "yes" }), { setup })).toMatchObject({ result: "unknown", why: "not_tried" });
  });

  it("was seen with one before: not believed, but still passes when it asks", async () => {
    expect(await check(() => NONE, { hasWeb: true })).toMatchObject({ result: "unknown", why: "not_tried" });
    expect(await check((_m, n) => (n === 2 ? NONE : {}), { hasWeb: true })).toMatchObject({ result: "ok", mode: "ask" });
  });
});
