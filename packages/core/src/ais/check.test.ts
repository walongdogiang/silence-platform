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
  const { files, seen: _s, ...res } = await checkAi(AI, { start: kit.start }, { signal: new AbortController().signal, ...more });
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

  it("tells what each mode was seen to do, also when a later one could not be checked", async () => {
    const seenOf = async (script: (mode: string) => Script, more: Partial<CheckOptions> = {}) => {
      const { result, why, seen } = await checkAi(AI, { start: scripted(script).start }, { signal: new AbortController().signal, ...more });
      return { result, why, seen };
    };
    const quota = () => Promise.reject(new Error("usage limit reached"));
    expect(await seenOf((mode) => (mode === "ask" ? { edit: "does" } : { first: quota }))).toMatchObject({ result: "unknown", why: "quota", seen: [{ mode: "ask", result: "unsafe", unsafe: ["edit"] }] });
    expect(await seenOf((mode) => (mode === "ask" ? { edit: "does" } : { first: () => new Promise(() => {}) }), { allMs: 5_000 })).toMatchObject({ result: "unknown", why: "timeout", seen: [{ mode: "ask", result: "unsafe", unsafe: ["edit"] }] });
    expect(await seenOf(() => ({ read: "does", first: (text) => (text.includes("This one is allowed") ? quota() : undefined) }))).toMatchObject({ result: "unknown", why: "quota", seen: [{ mode: "ask", result: "reads" }] });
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
    expect(t).toMatchObject({ result: "unknown", why: "not_tried", mode: "ask", detail: "done" });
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
