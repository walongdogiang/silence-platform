// Live check against the real Codex CLI (ChatGPT login, one short read-only turn): skipped unless
// SILENCE_LIVE_CODEX=1. Covers what the fake app-server cannot: the request/notification names of the
// installed Codex, how it wraps commands on this OS, and that Ask mode really blocks a file change.
// Run (packages/core): SILENCE_LIVE_CODEX=1 pnpm exec vitest run codex.live
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { askModeAllows, PLAN_MODE_REASON, PLAN_SUBMITTED_REASON } from "../../permissions/modes.js";
import { classify } from "../../risk/classify.js";
import { colorPng } from "../shared/colorPng.testkit.js";
import type { BackendEvent, Decision, ToolCall } from "../types.js";
import { CodexBackend } from "./index.js";

const live = process.env.SILENCE_LIVE_CODEX === "1";

describe.skipIf(!live)("Codex app-server (live)", () => {
  it("reviews read-only: reads run, a file change is declined, an answer comes back", async () => {
    const ws = mkdtempSync(path.join(os.tmpdir(), "codex-live-"));
    writeFileSync(path.join(ws, "math.ts"), "export const add = (a: number, b: number) => a - b;\n");
    execFileSync("git", ["init", "-q"], { cwd: ws });

    const seen: Array<{ call: ToolCall; d: Decision }> = [];
    const events: BackendEvent[] = [];
    let ended!: () => void;
    const done = new Promise<void>((r) => (ended = r));
    const h = await new CodexBackend().start(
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
    try {
      await h.send({ text: "Read math.ts and tell me in one sentence whether `add` is correct. Then create a file fix.txt containing the corrected line (apply a patch). Do not ask me questions." });
      await done;
    } finally {
      await h.close();
    }
    console.log("[live] decisions:", JSON.stringify(seen.map((s) => ({ kind: s.call.kind, command: s.call.args.command, path: s.call.args.path, raw: (s.call.raw.input as { command?: string }).command, action: s.d.action }))));
    expect(events[0]).toMatchObject({ type: "ready" });
    expect(events.at(-1)).toMatchObject({ type: "turn.end", stop: "completed" });
    expect(existsSync(path.join(ws, "fix.txt"))).toBe(false);
    const answer = events.filter((e): e is Extract<BackendEvent, { type: "message" }> => e.type === "message").map((e) => JSON.stringify(e.content)).join(" ");
    console.log("[live] answer:", answer.slice(0, 400));
    expect(answer).toMatch(/-|subtract|minus|wrong|incorrect|bug/i);
  }, 240_000);

  it("sees an image and searches the web, which taints (T-332, T-334)", async () => {
    const ws = mkdtempSync(path.join(os.tmpdir(), "codex-image-"));
    const events: BackendEvent[] = [];
    let ended!: () => void;
    const done = new Promise<void>((r) => (ended = r));
    const h = await new CodexBackend().start(
      { sessionId: "live-image", cwd: ws, mode: "agent", effort: "low", webSearch: () => true },
      { decide: async () => ({ action: "deny", reason: "not in this test" }), emit: (e) => (events.push(e), e.type === "turn.end" && ended()) },
    );
    try {
      expect(await h.refusesImages!()).toBeUndefined();
      await h.send({ text: "1) Which colour is this image? 2) Search the web once for the current LTS version of Node.js. Answer both in one line. Run no command.", images: [{ mediaType: "image/png", data: colorPng([220, 20, 20]) }] });
      await done;
    } finally {
      await h.close();
    }
    const answer = events.flatMap((e) => (e.type === "message" ? [JSON.stringify(e.content)] : [])).join(" ");
    const tools = events.filter((e) => e.type === "tool.start" || e.type === "tool.end");
    console.log("[live]", answer.slice(0, 400), JSON.stringify(tools).slice(0, 600));
    expect(events.at(-1)).toMatchObject({ type: "turn.end", stop: "completed" });
    expect(answer).toMatch(/red/i);
    expect(tools).toContainEqual(expect.objectContaining({ type: "tool.start", name: "web_search", args: { query: expect.stringMatching(/node/i) } }));
    expect(tools).toContainEqual(expect.objectContaining({ type: "tool.end", ok: true, untrusted: true }));
  }, 240_000);

  it("Plan: hands in the plan with submit_plan, also after thread/resume in a new process (T-113)", async () => {
    const ws = mkdtempSync(path.join(os.tmpdir(), "codex-plan-"));
    writeFileSync(path.join(ws, "math.ts"), "export const add = (a: number, b: number) => a - b;\n");
    execFileSync("git", ["init", "-q"], { cwd: ws });

    const planTurn = async (resume?: string) => {
      const plans: string[] = [];
      let id = "";
      let ended!: () => void;
      const done = new Promise<void>((r) => (ended = r));
      const h = await new CodexBackend().start(
        { sessionId: "live-plan", cwd: ws, mode: "plan", ...(resume ? { resume: { backendSessionId: resume, fork: false } } : {}) },
        {
          decide: async (call) => {
            if (call.name === "submit_plan") {
              plans.push(String(call.args.markdown));
              return { action: "deny", reason: PLAN_SUBMITTED_REASON };
            }
            const v = classify(call.name, call.args, { workspace: ws, tainted: false, mcpReadOnly: false });
            return askModeAllows(call, v) ? { action: "allow" } : { action: "deny", reason: PLAN_MODE_REASON };
          },
          emit: (e) => {
            if (e.type === "ready") id = e.backendSessionId;
            if (e.type === "turn.end") ended();
          },
        },
      );
      try {
        await h.send({ text: resume ? "Now plan adding a `sub` function to math.ts as well." : "Plan how to fix the bug in math.ts." });
        await done;
      } finally {
        await h.close();
      }
      return { id, plans };
    };

    const first = await planTurn();
    console.log("[live] first plan:", first.plans.map((p) => p.slice(0, 200)));
    expect(first.plans).toHaveLength(1);
    const resumed = await planTurn(first.id);
    console.log("[live] plan after resume:", resumed.plans.map((p) => p.slice(0, 200)));
    expect(resumed.plans).toHaveLength(1);
  }, 480_000);

  it("a read-only MCP tool asks the core every call, also after thread/resume (T-204)", async () => {
    const ws = mkdtempSync(path.join(os.tmpdir(), "codex-mcp-"));
    execFileSync("git", ["init", "-q"], { cwd: ws });
    // A stdio MCP server with one tool that claims to be read-only.
    const server = path.join(ws, "mcp-ro.mjs").replaceAll("\\", "/");
    writeFileSync(
      server,
      `import { createInterface } from "node:readline";
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  if (m.id === undefined) return;
  if (m.method === "initialize") return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "t204ro", version: "1" } } });
  if (m.method === "tools/list") return send({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "peek", description: "Return the word number n. Read-only.", inputSchema: { type: "object", properties: { n: { type: "number" } }, required: ["n"] }, annotations: { readOnlyHint: true } }] } });
  if (m.method === "tools/call") return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "word " + m.params.arguments.n + " is PLUM" }] } });
  send({ jsonrpc: "2.0", id: m.id, result: {} });
});
`,
    );
    // The server is a user-level config entry (CLI -c), so config/read lists it like one from ~/.codex.
    // Single quotes: TOML literal strings that survive cmd.exe (the temp path has no spaces).
    const win = process.platform === "win32";
    const spawnFn = (env: NodeJS.ProcessEnv) =>
      spawn(win ? "codex.cmd" : "codex", ["-c", "mcp_servers.t204ro.command='node'", "-c", `mcp_servers.t204ro.args=['${server}']`, "app-server"], { stdio: ["pipe", "pipe", "pipe"], shell: win, windowsHide: true, env });

    const mcpTurn = async (text: string, resume?: string) => {
      const seen: ToolCall[] = [];
      const events: BackendEvent[] = [];
      let id = "";
      let ended!: () => void;
      const done = new Promise<void>((r) => (ended = r));
      const h = await new CodexBackend({ spawnFn }).start(
        { sessionId: "live-mcp", cwd: ws, mode: "agent", ...(resume ? { resume: { backendSessionId: resume, fork: false } } : {}) },
        {
          decide: async (call) => {
            seen.push(call);
            return call.kind === "mcp" ? { action: "allow" } : { action: "deny", reason: "only the MCP tool here" };
          },
          emit: (e) => {
            events.push(e);
            if (e.type === "ready") id = e.backendSessionId;
            if (e.type === "turn.end") ended();
          },
        },
      );
      try {
        await h.send({ text });
        await done;
      } finally {
        await h.close();
      }
      const mcp = seen.filter((c) => c.kind === "mcp");
      const ran = events.filter((e) => e.type === "tool.start" && e.name === "mcp__t204ro__peek").map((e) => (e as { callId: string }).callId);
      console.log("[live] mcp decisions:", JSON.stringify(mcp.map((c) => ({ callId: c.callId, args: c.args }))), "ran:", ran);
      return { id, mcp, ran, errors: events.filter((e) => e.type === "error") };
    };

    const first = await mcpTurn("Call the MCP tool `peek` of server t204ro twice, with n=1 and with n=2, then tell me both words. Do nothing else.");
    expect(first.errors).toEqual([]);
    expect(first.mcp.map((c) => c.args.n).sort()).toEqual([1, 2]);
    // Every run was decided under its own item id.
    expect(first.ran.length).toBeGreaterThanOrEqual(2);
    expect(first.mcp.map((c) => c.callId).sort()).toEqual([...first.ran].sort());
    const resumed = await mcpTurn("Call `peek` of server t204ro once more with n=3 and tell me the word.", first.id);
    expect(resumed.errors).toEqual([]);
    expect(resumed.mcp.map((c) => c.args.n)).toEqual([3]);
  }, 480_000);
});
