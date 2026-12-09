// Live check against the real agy (Google login, one short read-only turn, plus the strict test
// prompt once): skipped unless SILENCE_LIVE_AGY=1. Covers what the fake ACP server cannot: agy's real
// payloads, that `strict` in the core's own folder holds, and that Ask mode really blocks a file write.
// Run (repo root): SILENCE_LIVE_AGY=1 pnpm exec vitest run packages/core/src/backends/agy/agy.live.test.ts
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { askModeAllows } from "../../permissions/modes.js";
import { classify } from "../../risk/classify.js";
import type { BackendEvent, Decision, ToolCall } from "../types.js";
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
});
