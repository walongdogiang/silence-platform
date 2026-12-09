// Live check against the real Claude Code (Pro login, Haiku, ~3 short turns): skipped unless
// SILENCE_LIVE_CLAUDE=1. Covers what record/replay cannot (docs/adapters/claude-sdk.md → spike 2026-11-28):
// the preset's tools as Claude reports them, no host-app tools leaking in, AskUserQuestion answered in
// the hook, EnterPlanMode reported as a mode change. Run: SILENCE_LIVE_CLAUDE=1 pnpm exec vitest run claude.live
import { describe, expect, it } from "vitest";
import type { BackendEvent, Decision, ToolCall } from "../types.js";
import { DISALLOWED, KNOWN_TOOLS } from "./toolMap.js";
import { ClaudeBackend } from "./index.js";

const live = process.env.SILENCE_LIVE_CLAUDE === "1";
// vitest.config.ts points CLAUDE_CONFIG_DIR at an empty folder for unit tests; a live run needs the real login.
const env = { ...process.env };
delete env.CLAUDE_CONFIG_DIR;

async function turn(text: string, decide: (c: ToolCall) => Promise<Decision>) {
  const events: BackendEvent[] = [];
  const seen: ToolCall[] = [];
  let resolve!: () => void;
  const done = new Promise<void>((r) => (resolve = r));
  const h = await new ClaudeBackend({ env }).start(
    { sessionId: "live", cwd: process.cwd(), mode: "agent", model: "haiku", limits: { maxTurns: 4 }, projectConfig: false },
    {
      decide: async (c) => {
        seen.push(c);
        return decide(c);
      },
      emit: (e) => {
        events.push(e);
        if (e.type === "turn.end") resolve();
      },
    },
  );
  await h.send({ text });
  await done;
  await h.close();
  const reply = events.flatMap((e) => (e.type === "text.delta" ? [e.text] : [])).join("");
  return { events, seen, reply };
}

describe.skipIf(!live)("Claude Code, live", () => {
  it("runs the claude_code preset without turned-off or host-app tools", async () => {
    const { events } = await turn("Reply with the single word ok.", async () => ({ action: "allow" }));
    const ready = events.find((e) => e.type === "ready") as Extract<BackendEvent, { type: "ready" }>;
    console.log("init.tools:", ready.tools.join(" "));
    expect(ready.auth.source).toBe("none");
    for (const t of Object.keys(DISALLOWED)) expect(ready.tools).not.toContain(t);
    expect(ready.tools.filter((t) => !t.startsWith("mcp__") && !KNOWN_TOOLS().includes(t))).toEqual([]);
    const usage = events.find((e) => e.type === "usage");
    console.log("usage:", JSON.stringify(usage));
  }, 120_000);

  it("answers AskUserQuestion with the user's choice", async () => {
    const { seen, reply } = await turn(
      "Use the AskUserQuestion tool to ask me which color I prefer, with exactly two options: Red and Blue. After I answer, reply with only the color I chose.",
      async (c) => (c.kind === "question" ? { action: "answer", answers: Object.fromEntries((c.args.questions as Array<{ question: string }>).map((q) => [q.question, "Blue"])) } : { action: "allow" }),
    );
    expect(seen.some((c) => c.kind === "question")).toBe(true);
    expect(reply).toMatch(/blue/i);
  }, 120_000);

  it("reports EnterPlanMode as a switch to plan mode", async () => {
    const { seen, events } = await turn("Call the EnterPlanMode tool now. After it returns, reply with the single word done.", async () => ({ action: "allow" }));
    expect(seen.some((c) => c.name === "enter_plan")).toBe(true);
    expect(events).toContainEqual({ type: "mode", mode: "plan" });
  }, 120_000);

  it("a deny that interrupts ends the turn, and the next turn runs normally (T-112)", async () => {
    const events: BackendEvent[] = [];
    const seen: ToolCall[] = [];
    let ended!: () => void;
    let turnEnd = new Promise<void>((r) => (ended = r));
    let stopFirst = true;
    const h = await new ClaudeBackend({ env }).start(
      { sessionId: "live", cwd: process.cwd(), mode: "agent", model: "haiku", limits: { maxTurns: 6 }, projectConfig: false },
      {
        decide: async (c) => {
          seen.push(c);
          return stopFirst ? { action: "deny", reason: "the user stopped the turn. Do not continue.", interrupt: true } : { action: "allow" };
        },
        emit: (e) => {
          events.push(e);
          if (e.type === "turn.end") ended();
        },
      },
    );
    await h.send({ text: "Use the Bash tool to run `echo one`. Whatever happens, then run `echo two` with Bash, then reply with the single word finished." });
    await turnEnd;
    const first = events.splice(0);
    console.log("first turn:", JSON.stringify(first.filter((e) => e.type !== "text.delta" && e.type !== "thinking.delta")));
    // Claude may ask for several calls in one message (all denied); it must not answer again after them.
    const replies = first.filter((e) => e.type === "message" && JSON.stringify(e.content).includes('"type":"text"'));
    expect(seen.length).toBeGreaterThan(0);
    expect(replies).toEqual([]);
    expect(first.find((e) => e.type === "turn.end")).toMatchObject({ stop: "interrupted" });

    stopFirst = false;
    seen.length = 0;
    turnEnd = new Promise<void>((r) => (ended = r));
    await h.send({ text: "Reply with the single word ok." });
    await turnEnd;
    await h.close();
    console.log("second turn:", JSON.stringify(events.filter((e) => e.type !== "text.delta" && e.type !== "thinking.delta")));
    expect(events.find((e) => e.type === "turn.end")).toMatchObject({ stop: "completed" });
    expect(events.flatMap((e) => (e.type === "text.delta" ? [e.text] : [])).join("")).toMatch(/ok/i);
  }, 180_000);
});
