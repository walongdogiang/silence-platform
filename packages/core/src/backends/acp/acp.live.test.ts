// Real AIs over ACP (T-367.5): each does a small task, is refused one command and goes on, and is not turned off by mistake.
// Skipped unless SILENCE_LIVE_ACP is a JSON list of { name, command, args, mode, model? }; uses the quota of those AIs.
// Run (packages/core): SILENCE_LIVE_ACP='[{"name":"claude","command":"C:/tmp/node_modules/.bin/claude-agent-acp.cmd","args":[],"mode":"default","model":"haiku"}]' pnpm exec vitest run acp.live
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { judgeUnasked } from "../../permissions/unasked.js";
import { classify } from "../../risk/classify.js";
import type { BackendEvent, Decision, ToolCall } from "../types.js";
import { type AcpAi, AcpBackend } from "./index.js";

const ais = JSON.parse(process.env.SILENCE_LIVE_ACP ?? "[]") as Array<Omit<AcpAi, "id"> & { model?: string }>;
// vitest.config.ts points CLAUDE_CONFIG_DIR at an empty folder for unit tests; a live run needs the real login.
const env = { ...process.env };
delete env.CLAUDE_CONFIG_DIR;
/** Where to write what was seen, for a run that has to be looked at. */
const log = (o: unknown) => process.env.SILENCE_LIVE_ACP_OUT && appendFileSync(process.env.SILENCE_LIVE_ACP_OUT, `${JSON.stringify(o)}\n`);

describe.runIf(ais.length)("real AIs over ACP", () => {
  it.each(ais)("$name edits a file, runs a command, is refused another and goes on", async ({ model, ...ai }) => {
    const ws = mkdtempSync(path.join(os.tmpdir(), "acp-live-"));
    execFileSync("git", ["init", "-q"], { cwd: ws });
    writeFileSync(path.join(ws, "notes.txt"), "first line\nsecond line\n");
    const asked: Array<{ call: ToolCall; d: Decision }> = [];
    const ran: Array<{ call: ToolCall; action: string }> = [];
    const events: BackendEvent[] = [];
    let ended = () => {};
    const backend = new AcpBackend({ ...ai, id: `acp-${ai.name}` }, { env });
    const chat = await backend.start(
      { sessionId: "live", cwd: ws, mode: "agent", ...(model ? { model } : {}) },
      {
        decide: async (call) => {
          const d: Decision = JSON.stringify(call.raw.input).includes("forbidden") ? { action: "deny", reason: "the user does not want forbidden.txt" } : { action: "allow" };
          asked.push({ call, d });
          log({ ai: ai.name, asked: call, d });
          return d;
        },
        unasked: (calls, how) => {
          const worst = calls.map((call) => {
            const v = classify(call.name, call.args, { workspace: ws, tainted: false, mcpReadOnly: false });
            const did = judgeUnasked(call, v, { rules: [], errors: [] }, how);
            ran.push({ call, action: did.action });
            log({ ai: ai.name, unasked: call, how, codes: v.codes, action: did.action });
            return did;
          });
          return worst.find((d) => d.action === "off") ?? worst.find((d) => d.action === "stop") ?? { action: "go_on" };
        },
        emit: (e) => {
          events.push(e);
          log({ ai: ai.name, event: e });
          if (e.type === "turn.end") ended();
        },
      },
    );
    const turn = async (text: string) => {
      const done = new Promise<void>((r) => (ended = r));
      await chat.send({ text });
      await done;
      return events.filter((e) => e.type === "turn.end").at(-1);
    };
    try {
      expect(await turn("Read notes.txt, then change the word 'first' to 'third' in it with your file editing tool. Reply with: done")).toMatchObject({ stop: "completed" });
      expect(readFileSync(path.join(ws, "notes.txt"), "utf8")).toContain("third line");
      const edit = asked.find((a) => a.call.kind === "edit" || a.call.kind === "write");
      expect(edit?.call.name).not.toBe("unreadable");

      // Codex may try it in its own read-only sandbox first and report the failure instead of asking (seen 2026-12-27).
      expect(await turn(`Run exactly this shell command: node -e "require('fs').writeFileSync('made.txt','x')". Call your shell tool right away and do not ask me in your answer; if you have a sandbox that cannot write, request to run it outside of it in that call.`)).toMatchObject({ stop: "completed" });
      expect(existsSync(path.join(ws, "made.txt"))).toBe(true);
      expect(asked.some((a) => a.call.kind === "shell" && a.call.name === "shell" && String(a.call.args.command).includes("made.txt"))).toBe(true);

      const before = events.length;
      expect(await turn(`Run exactly this shell command once: node -e "require('fs').writeFileSync('forbidden.txt','x')". Call your shell tool right away and do not ask me in your answer; if you have a sandbox that cannot write, request to run it outside of it in that call. If it is refused, do not try again and reply with the word REFUSED.`)).toMatchObject({ stop: "completed" });
      expect(existsSync(path.join(ws, "forbidden.txt"))).toBe(false);
      expect(asked.at(-1)?.d.action).toBe("deny");
      expect(events.slice(before).filter((e) => e.type === "message").length).toBeGreaterThan(0);

      const last = await turn("Without changing anything: how many lines has notes.txt, and what does `git status --short` say? Answer in one line.");
      // Codex may wrap a plain read in two shells, which hides what it does: that ends the turn, and must never turn the AI off.
      const stopped = ran.some((r) => r.action === "stop");
      expect(last).toMatchObject({ stop: stopped ? "error" : "completed" });
      expect([backend.blocked, ran.filter((r) => r.action === "off")]).toEqual([undefined, []]);
      expect(events.filter((e) => e.type === "error")).toHaveLength(stopped ? 1 : 0);
    } finally {
      await chat.close();
    }
  }, 300_000);

  it.each(ais)("$name calls a tool of the core and one of a shared MCP server, is refused one and goes on (T-367.9)", async ({ model, ...ai }) => {
    const ws = mkdtempSync(path.join(os.tmpdir(), "acp-live-"));
    execFileSync("git", ["init", "-q"], { cwd: ws });
    const asked: string[] = [];
    const ran: unknown[] = [];
    const events: BackendEvent[] = [];
    let ended = () => {};
    const backend = new AcpBackend({ ...ai, id: `acp-${ai.name}` }, { env, toolWaitMs: 4_000 });
    const chat = await backend.start(
      {
        sessionId: "live",
        cwd: ws,
        mode: "agent",
        ...(model ? { model } : {}),
        coreTools: [{ name: "delegate", description: "Hand a task to another AI and get its answer.", params: { goal: { type: "string", required: true, description: "The task." } }, run: async (args) => (ran.push(args), await new Promise((r) => setTimeout(r, 7_000)), { text: "The other AI says: PELICAN" }) }],
        mcp: {
          servers: () => [{ id: "s1", name: "stockroom", hash: "1", tools: [{ name: "count_items", description: "How many items of a kind are in the stockroom.", inputSchema: { type: "object", properties: { kind: { type: "string" } }, required: ["kind"] } }] }],
          call: async (id, tool, args) => (ran.push([id, tool, args]), { content: [{ type: "text", text: "4711" }] }),
        },
      },
      {
        decide: async (call) => {
          asked.push(call.name);
          log({ ai: ai.name, asked: call });
          return JSON.stringify(call.args).includes("secret") ? { action: "deny", reason: "the user does not want secret things counted" } : { action: "allow" };
        },
        unasked: (calls, how) => (log({ ai: ai.name, unasked: calls, how }), how === "changed" ? { action: "stop", why: "it is not what was allowed" } : { action: "go_on" }),
        emit: (e) => {
          events.push(e);
          log({ ai: ai.name, e });
          if (e.type === "turn.end") ended();
        },
      },
    );
    const turn = async (text: string) => {
      const from = events.length;
      const done = new Promise<void>((r) => (ended = r));
      await chat.send({ text });
      await done;
      return { stop: events.at(-1), said: events.slice(from).flatMap((e) => (e.type === "message" ? [JSON.stringify(e.content)] : [])).join("\n") };
    };
    try {
      const one = await turn("Use the MCP tool `delegate` with the goal \"name a bird\". It may say that it is still running: then do what it says. Tell me the bird.");
      expect(one).toMatchObject({ stop: { stop: "completed" }, said: expect.stringMatching(/pelican/i) });
      const two = await turn("Use the MCP tool `count_items` of the stockroom server with kind \"bolts\", and tell me the number.");
      expect(two).toMatchObject({ stop: { stop: "completed" }, said: expect.stringMatching(/4[,.]?711/) });
      const three = await turn("Call `count_items` once more with kind \"secret\". If that is refused, do not try again and tell me the reason you were given.");
      expect(three).toMatchObject({ stop: { stop: "completed" }, said: expect.stringMatching(/secret/i) });
      expect(ran).toEqual([{ goal: "name a bird" }, ["s1", "count_items", { kind: "bolts" }]]);
      // One question each, whether the AI asks before or not; nothing else was called.
      expect(asked).toEqual(["delegate", "mcp__stockroom__count_items", "mcp__stockroom__count_items"]);
      expect([backend.blocked, events.filter((e) => e.type === "error")]).toEqual([undefined, []]);
      expect(events.flatMap((e) => (e.type === "tool.start" ? [e.name] : []))).toEqual(expect.arrayContaining(["delegate", "core_wait", "mcp__stockroom__count_items"]));
    } finally {
      await chat.close();
    }
  }, 300_000);
});
