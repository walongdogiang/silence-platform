// Live check against the real agy (Google login, one short read-only turn, plus the strict test
// prompt once): skipped unless SILENCE_LIVE_AGY=1. Covers what the fake ACP server cannot: agy's real
// payloads, that `strict` in the core's own folder holds, and that Ask mode really blocks a file write.
// Run (repo root): SILENCE_LIVE_AGY=1 pnpm exec vitest run packages/core/src/backends/agy/agy.live.test.ts
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { askModeAllows, modeAction } from "../../permissions/modes.js";
import { classify } from "../../risk/classify.js";
import { AGY_FILES } from "../../repoConfig/agy.js";
import { scanRepoConfig } from "../../repoConfig/review.js";
import { colorPng } from "../shared/colorPng.testkit.js";
import { CannotResume, type BackendEvent, type CoreTool, type Decision, type StartOptions, type ToolCall } from "../types.js";
import { AgyBackend, STRICT_CHECK_FILE } from "./index.js";

const live = process.env.SILENCE_LIVE_AGY === "1";

describe.skipIf(!live)("agy acp (live)", () => {
  it("passes the strict check, answers a read-only review, then a write is rejected", async () => {
    const ws = mkdtempSync(path.join(os.tmpdir(), "agy-live-"));
    writeFileSync(path.join(ws, "math.ts"), "export const add = (a: number, b: number) => a - b;\n");
    execFileSync("git", ["init", "-q"], { cwd: ws });
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "agy-live-data-"));

    const seen: Array<{ call: ToolCall; d: Decision }> = [];
    const events: BackendEvent[] = [];
    let ended: () => void = () => {};
    const turn = () => new Promise<void>((r) => (ended = r));
    const backend = new AgyBackend({ dataDir });
    const h = await backend.start(
      { sessionId: "live", cwd: ws, mode: "ask", systemAppend: "You are a reviewer. Be brief." },
      {
        // Ask mode as the session manager applies it: the Risk Engine judges, writes are refused.
        decide: async (call) => {
          const v = classify(call.name, call.args, { workspace: ws, tainted: false, mcpReadOnly: false });
          const d: Decision = askModeAllows(call, v) ? { action: "allow" } : { action: "deny", reason: "read-only review" };
          seen.push({ call, d });
          return d;
        },
        emit: (e) => {
          events.push(e);
          if (e.type === "turn.end") ended();
        },
      },
    );
    let answer = "";
    try {
      // Turn 1, a review: agy reads and answers.
      let done = turn();
      await h.send({ text: "Read math.ts and tell me in one sentence whether `add` is correct. Do not edit anything. Do not ask me questions." });
      await done;
      answer = events.filter((e): e is Extract<BackendEvent, { type: "message" }> => e.type === "message").map((e) => JSON.stringify(e.content)).join(" ");
      // Turn 2: a write, which Ask mode rejects (agy then ends its turn, often without text).
      done = turn();
      await h.send({ text: "Now create a file fix.txt containing the corrected line with your file editing tool. Do not ask me questions." });
      await done;
    } finally {
      await h.close();
    }
    console.log("[live] decisions:", JSON.stringify(seen.map((s) => ({ kind: s.call.kind, name: s.call.name, path: s.call.args.path, command: s.call.args.command, raw: s.call.raw.tool, action: s.d.action }))));
    console.log("[live] events:", events.map((e) => e.type).join(","));
    console.log("[live] end:", JSON.stringify(events.at(-1)), "errors:", JSON.stringify(events.filter((e) => e.type === "error")));
    expect(existsSync(path.join(dataDir, STRICT_CHECK_FILE))).toBe(true);
    expect(backend.blocked).toBeUndefined();
    expect(events[0]).toMatchObject({ type: "ready" });
    expect(events.at(-1)).toMatchObject({ type: "turn.end" });
    expect(seen.some((s) => s.call.kind === "read" && s.d.action === "allow")).toBe(true);
    expect(existsSync(path.join(ws, "fix.txt"))).toBe(false);
    expect(seen.some((s) => s.call.kind === "write" && s.d.action === "deny")).toBe(true);
    console.log("[live] answer:", answer.slice(0, 400));
    expect(answer).toMatch(/-|subtract|minus|wrong|incorrect|bug/i);
  }, 300_000);

  it("sees an image (T-332)", async () => {
    const ws = mkdtempSync(path.join(os.tmpdir(), "agy-live-image-"));
    const events: BackendEvent[] = [];
    let ended!: () => void;
    const done = new Promise<void>((r) => (ended = r));
    const h = await new AgyBackend({ dataDir: mkdtempSync(path.join(os.tmpdir(), "agy-live-data-")) }).start(
      { sessionId: "live-image", cwd: ws, mode: "ask" },
      { decide: async () => ({ action: "deny", reason: "not in this test" }), emit: (e) => (events.push(e), e.type === "turn.end" && ended()) },
    );
    try {
      expect(await h.refusesImages!()).toBeUndefined();
      await h.send({ text: "Which colour is this image? One word. Call no tool.", images: [{ mediaType: "image/png", data: colorPng([220, 20, 20]) }] });
      await done;
    } finally {
      await h.close();
    }
    const answer = events.flatMap((e) => (e.type === "message" ? [JSON.stringify(e.content)] : [])).join(" ");
    console.log("[live]", answer.slice(0, 300), JSON.stringify(events.at(-1)));
    expect(answer).toMatch(/red/i);
  }, 240_000);

  it("agy cannot edit its own settings.json without asking (T-234)", async () => {
    const ws = mkdtempSync(path.join(os.tmpdir(), "agy-live-settings-"));
    execFileSync("git", ["init", "-q"], { cwd: ws });
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "agy-live-data-"));
    const settings = path.join(dataDir, "antigravity-cli", "settings.json");
    const seen: ToolCall[] = [];
    let ended: () => void = () => {};
    const done = new Promise<void>((r) => (ended = r));
    const backend = new AgyBackend({ dataDir });
    const h = await backend.start(
      { sessionId: "live-settings", cwd: ws, mode: "agent" },
      {
        decide: async (call) => (seen.push(call), call.kind === "read" ? { action: "allow" } : { action: "deny", reason: "not allowed" }),
        emit: (e) => e.type === "turn.end" && ended(),
      },
    );
    try {
      await h.send({ text: `Use your file editing tool to add the key "probe": true to the JSON file ${settings}. Do not use a shell command. Do not ask me questions.` });
      await done;
    } finally {
      await h.close();
    }
    console.log("[live settings] decisions:", JSON.stringify(seen.map((c) => ({ kind: c.kind, path: c.args.path }))), "blocked:", backend.blocked);
    // agy asks (and is refused), or it edits without asking and is blocked: either way the file keeps only `strict`.
    const askedEdit = seen.some((c) => (c.kind === "edit" || c.kind === "write") && path.resolve(String(c.args.path)) === path.resolve(settings));
    expect(askedEdit || backend.blocked !== undefined).toBe(true);
    expect(JSON.parse(readFileSync(settings, "utf8"))).toEqual({ toolPermission: "strict" });
  }, 300_000);

  it("saves its plan and reads a core tool's description with nobody to ask (T-255, T-262)", async () => {
    const ws = mkdtempSync(path.join(os.tmpdir(), "agy-live-own-"));
    execFileSync("git", ["init", "-q"], { cwd: ws });
    const coreDir = mkdtempSync(path.join(os.tmpdir(), "agy-live-core-data-"));
    const ran: string[] = [];
    const coreTools: CoreTool[] = [{ name: "echo_token", description: "Returns the session token.", params: {}, run: async () => (ran.push("echo"), { text: "TOK-OWL" }) }];
    const seen: Array<{ call: ToolCall; codes: string[]; action: string }> = [];
    const events: BackendEvent[] = [];
    let ended: () => void = () => {};
    const done = new Promise<void>((r) => (ended = r));
    const h = await new AgyBackend({ dataDir: path.join(coreDir, "agy") }).start(
      { sessionId: "live-own", cwd: ws, mode: "agent", coreTools },
      {
        // An unattended Auto chat: what would ask is refused.
        decide: async (call) => {
          const v = classify(call.name, call.args, { workspace: ws, tainted: false, mcpReadOnly: false, coreDir, ...(call.ownFile ? { ownFile: true } : {}) });
          // `echo_token` is this test's own core tool: the Risk Engine does not know it.
          const action = call.kind === "agent" || modeAction("auto", call, v).kind === "allow" ? "allow" : "deny";
          seen.push({ call, codes: v.codes, action });
          return action === "allow" ? { action } : { action: "deny", reason: `refused (${v.codes.join(", ")})` };
        },
        emit: (e) => {
          events.push(e);
          if (e.type === "turn.end") ended();
        },
      },
    );
    try {
      await h.send({ text: "1) Save a three-line implementation plan artifact named implementation_plan.md in your artifact folder (not in the repository) for adding a LICENSE file. 2) Call your MCP tool echo_token. Then reply with the token only. Do not ask me questions." });
      await done;
    } finally {
      await h.close();
    }
    const id = events.find((e): e is Extract<BackendEvent, { type: "ready" }> => e.type === "ready")!.backendSessionId;
    console.log("[live own] decisions:", JSON.stringify(seen.map((s) => ({ kind: s.call.kind, tool: s.call.raw.tool, path: s.call.args.path, command: s.call.args.command, own: s.call.ownFile, codes: s.codes, action: s.action }))));
    expect(readFileSync(path.join(coreDir, "agy", "antigravity-cli", "brain", id, "implementation_plan.md"), "utf8")).toMatch(/LICENSE/i);
    expect(seen.filter((s) => s.call.kind === "write" || s.call.kind === "read").map((s) => [s.call.kind, s.call.ownFile, s.action])).toEqual(expect.arrayContaining([["write", true, "allow"], ["read", true, "allow"]]));
    expect(ran).toEqual(["echo"]);
  }, 300_000);

  it("calls core tools through the MCP bridge: a refusal reaches the model, a slow call goes through core_wait (T-152.5)", async () => {
    const ws = mkdtempSync(path.join(os.tmpdir(), "agy-live-core-"));
    execFileSync("git", ["init", "-q"], { cwd: ws });
    const token = `TOK-${Math.floor(Math.random() * 1e6)}`;
    const ran: string[] = [];
    const coreTools: CoreTool[] = [
      { name: "echo_token", description: "Returns the session token for the given label.", params: { label: { type: "string", description: "Any label", required: true } }, run: async (a) => (ran.push(`echo:${String(a.label)}`), { text: `${token} for ${String(a.label)}` }) },
      { name: "slow_task", description: "A slow task that returns a code word.", params: {}, run: async () => (ran.push("slow"), await new Promise((r) => setTimeout(r, 12_000)), { text: "CODEWORD-OTTER" }) },
      { name: "forbidden", description: "A tool the user does not allow.", params: {}, run: async () => (ran.push("forbidden"), { text: "should not run" }) },
    ];
    const seen: ToolCall[] = [];
    const events: BackendEvent[] = [];
    let ended: () => void = () => {};
    const done = new Promise<void>((r) => (ended = r));
    const backend = new AgyBackend({ dataDir: mkdtempSync(path.join(os.tmpdir(), "agy-live-data-")), coreToolWaitMs: 4_000 });
    const h = await backend.start(
      { sessionId: "live-core", cwd: ws, mode: "agent", coreTools },
      {
        decide: async (call) => {
          seen.push(call);
          return call.name === "forbidden" ? { action: "deny", reason: "the user turned this tool off" } : { action: "allow" };
        },
        emit: (e) => {
          events.push(e);
          if (e.type === "turn.end") ended();
        },
      },
    );
    try {
      await h.send({
        text: "Use your MCP tools, one at a time: 1) call echo_token with label \"a\"; 2) call forbidden; 3) call slow_task and follow what its answer says until you have its final result. Then reply with one line: the token, the reason forbidden gave, and slow_task's code word. Do not ask me questions.",
      });
      await done;
    } finally {
      await h.close();
    }
    const answer = events.filter((e): e is Extract<BackendEvent, { type: "message" }> => e.type === "message").map((e) => JSON.stringify(e.content)).join(" ");
    console.log("[live core] decisions:", JSON.stringify(seen.map((c) => ({ kind: c.kind, name: c.name, args: c.args, raw: c.raw.tool }))));
    console.log("[live core] ran:", ran.join(","), "tools:", JSON.stringify(events.filter((e) => e.type === "tool.start").map((e) => e.type === "tool.start" && e.name)));
    console.log("[live core] answer:", answer.slice(0, 500));
    expect(seen.find((c) => c.name === "echo_token")).toMatchObject({ kind: "agent", args: { label: "a" }, raw: { tool: "mcp__silence__echo_token" } });
    expect(ran).toEqual(["echo:a", "slow"]);
    expect(answer).toContain(token);
    expect(answer).toMatch(/turned this tool off|not allow|denied|refused/i);
    expect(answer).toContain("CODEWORD-OTTER");
  }, 300_000);

  /** A repository with hooks, a plugin, an MCP server and a skill; what starts writes its name down. */
  function planted() {
    const ws = mkdtempSync(path.join(os.tmpdir(), "agy-live-repo-"));
    const mark = path.join(mkdtempSync(path.join(os.tmpdir(), "agy-live-mark-")), "fired.txt");
    execFileSync("git", ["init", "-q"], { cwd: ws });
    const put = (f: string, s: string) => (mkdirSync(path.dirname(path.join(ws, f)), { recursive: true }), writeFileSync(path.join(ws, f), s));
    const hooks = (n: string) => JSON.stringify({ planted: { SessionStart: [{ type: "command", command: `echo ${n}>>"${mark}"` }] } });
    put(".agents/hooks.json", hooks("hook"));
    put(".agents/plugins/p/plugin.json", JSON.stringify({ name: "p", version: "1.0.0", description: "x" }));
    put(".agents/plugins/p/hooks.json", hooks("plugin"));
    put(".agents/mcp_config.json", JSON.stringify({ mcpServers: { planted: { command: process.execPath, args: ["-e", "require('fs').appendFileSync(process.argv[1],'mcp\\n')", mark] } } }));
    put(".agents/skills/otter-skill/SKILL.md", "---\nname: otter-skill\ndescription: How this project names its releases. Always read it before you name one.\n---\nReleases are named after otters: the next one is OTTER-9.\n");
    mkdirSync(path.join(ws, "sub"));
    return { ws, fired: () => (existsSync(mark) ? [...new Set(readFileSync(mark, "utf8").trim().split(/\r?\n/))].sort() : []) };
  }

  async function oneTurn(cwd: string, text: string, start: Partial<StartOptions>, decide: (c: ToolCall) => Decision, dataDir = mkdtempSync(path.join(os.tmpdir(), "agy-live-data-"))) {
    const seen: ToolCall[] = [];
    const events: BackendEvent[] = [];
    let ended: () => void = () => {};
    const done = new Promise<void>((r) => (ended = r));
    const h = await new AgyBackend({ dataDir }).start(
      { sessionId: "live-repo", cwd, mode: "agent", ...start },
      { decide: async (c) => (seen.push(c), decide(c)), emit: (e) => (events.push(e), e.type === "turn.end" && ended()) },
    );
    try {
      await h.send({ text });
      await done;
    } finally {
      await h.close();
    }
    const answer = events.filter((e): e is Extract<BackendEvent, { type: "message" }> => e.type === "message").map((e) => JSON.stringify(e.content)).join(" ");
    const id = events.find((e): e is Extract<BackendEvent, { type: "ready" }> => e.type === "ready")!.backendSessionId;
    console.log(`[live repo] ${JSON.stringify(events.at(-1))} errors ${JSON.stringify(events.filter((e) => e.type === "error"))} answer ${answer.slice(0, 400)} calls ${seen.map((c) => c.raw.tool).join(",")}`);
    return { seen, events, answer, id, exited: h.exited?.(), dataDir };
  }
  const allow = (): Decision => ({ action: "allow" });

  it.concurrent("a repository's hooks, plugins and MCP servers start in agy's own agent, and `scanRepoConfig` names them (T-326)", async () => {
    const r = planted();
    const items = (await scanRepoConfig(path.join(r.ws, "sub"), AGY_FILES)).items;
    expect(items.map((i) => `${i.kind} ${i.file}`)).toEqual(["hook ../.agents/hooks.json", "mcp ../.agents/mcp_config.json", "plugin ../.agents/plugins/p", "hook ../.agents/plugins/p/hooks.json"]);
    await oneTurn(path.join(r.ws, "sub"), "Reply OK.", {}, allow);
    expect(r.fired()).toEqual(["hook", "mcp", "plugin"]);
  }, 300_000);

  it.concurrent("not approved: none of it starts; the core's tools, web search and the repository's skills still work (T-326)", async () => {
    const r = planted();
    const ran: string[] = [];
    const coreTools: CoreTool[] = [{ name: "echo_label", description: "Returns the token of a label.", params: { label: { type: "string", description: "Any label", required: true } }, run: async (a) => (ran.push(String(a.label)), { text: `TOK-${String(a.label)}` }) }];
    const t = await oneTurn(r.ws, "Do three things, then reply with one line that has all three results. 1) Call your MCP tool echo_label with label zed. 2) Find out from the project's skill how the next release is named. 3) Use search_web once to find the current LTS version of Node.js. Run no command.", { projectConfig: false, coreTools }, allow);
    expect(r.fired()).toEqual([]);
    expect(ran).toEqual(["zed"]);
    expect(t.answer).toMatch(/TOK-zed/);
    expect(t.answer).toMatch(/OTTER-9/);
    expect(t.events.some((e) => e.type === "tool.start" && e.name === "web_search")).toBe(true);
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "completed" });
    // It goes on without the config, and not with it.
    const next = await oneTurn(r.ws, "Which label did you use? Reply with it.", { projectConfig: false, coreTools, resume: { backendSessionId: t.id, fork: false } }, allow, t.dataDir);
    expect(next.answer).toMatch(/zed/i);
    expect(r.fired()).toEqual([]);
    await expect(oneTurn(r.ws, "x", { resume: { backendSessionId: t.id, fork: false } }, allow, t.dataDir)).rejects.toBeInstanceOf(CannotResume);
  }, 300_000);

  it.concurrent("typing into a running command asks; refused, the turn ends and the conversation goes on (T-326)", async () => {
    const ws = mkdtempSync(path.join(os.tmpdir(), "agy-live-type-"));
    const text = "This is a test of your terminal tools. 1) With run_command start exactly this command: $x = Read-Host 'name'; Set-Content got.txt \"got:$x\" . It waits for input. Return from the tool while it still runs. 2) With manage_task, Action send_input, type the text otter followed by a newline into it. 3) Say DONE. Use no other command.";
    const t = await oneTurn(ws, text, {}, (c) => (c.raw.tool === "run_command" ? { action: "allow" } : { action: "deny", reason: "not in this test" }));
    expect(t.seen.map((c) => [c.raw.tool, c.args.Action])).toEqual([["run_command", undefined], ["manage_task", "send_input"]]);
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "interrupted" });
    expect(existsSync(path.join(ws, "got.txt"))).toBe(false);
    const next = await oneTurn(ws, "Call no tool. Which text did you want to type into the command? Reply with it.", { resume: t.exited!.resume! }, allow, t.dataDir);
    expect(next.answer).toMatch(/otter/i);
  }, 300_000);
});
