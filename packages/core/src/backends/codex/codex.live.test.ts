// Live check against the real Codex CLI (ChatGPT login, one short read-only turn): skipped unless
// SILENCE_LIVE_CODEX=1. Covers what the fake app-server cannot: the request/notification names of the
// installed Codex, how it wraps commands on this OS, and that Ask mode really blocks a file change.
// Run (packages/core): SILENCE_LIVE_CODEX=1 pnpm exec vitest run codex.live
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { askModeAllows, PLAN_MODE_REASON, PLAN_SUBMITTED_REASON } from "../../permissions/modes.js";
import { classify } from "../../risk/classify.js";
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
});
