// Live check of the per-chat model pick (T-132) against the real CLIs: each lists its models, takes a
// model + effort change mid-session and still answers one short turn. Skipped unless SILENCE_LIVE_MODELS=1
// (one tiny turn per CLI, two for Claude: Haiku and Sonnet). Run (packages/core): SILENCE_LIVE_MODELS=1 pnpm exec vitest run models.live
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AgyBackend } from "./agy/index.js";
import { ClaudeBackend } from "./claude/index.js";
import { CodexBackend } from "./codex/index.js";
import type { Backend, BackendEvent, Effort } from "./types.js";

const live = process.env.SILENCE_LIVE_MODELS === "1";
// vitest.config.ts points CLAUDE_CONFIG_DIR at an empty folder for unit tests; a live run needs the real login.
const env = { ...process.env };
delete env.CLAUDE_CONFIG_DIR;

/** Start a session, change model + effort, send one short turn; tool calls are refused. */
async function pickThenTurn(backend: Backend, model: string | undefined, effort: Effort) {
  const events: BackendEvent[] = [];
  let resolve!: () => void;
  const done = new Promise<void>((r) => (resolve = r));
  const h = await backend.start(
    { sessionId: "live-models", cwd: mkdtempSync(path.join(os.tmpdir(), "models-live-")), mode: "ask", projectConfig: false },
    {
      decide: async () => ({ action: "deny", reason: "no tools in this test" }),
      emit: (e) => {
        events.push(e);
        if (e.type === "turn.end") resolve();
      },
    },
  );
  try {
    await h.setModel!(model, effort);
    await h.send({ text: "Reply with the single word OK. Do not use any tools." });
    await done;
  } finally {
    await h.close();
  }
  const end = events.find((e) => e.type === "turn.end");
  const errors = events.filter((e) => e.type === "error");
  return { end, errors, events };
}

describe.skipIf(!live)("model + effort per chat (live, T-132)", () => {
  it("Claude: the picked model is the one that answers (two different picks)", async () => {
    for (const [pick, re] of [["haiku", /haiku/i], ["sonnet", /sonnet/i]] as const) {
      const r = await pickThenTurn(new ClaudeBackend({ env }), pick, "low");
      expect(r.errors).toEqual([]);
      expect(r.end).toMatchObject({ stop: "completed" });
      // Claude reports the model of the turn in `ready` (system init), after setModel.
      const ready = r.events.find((e) => e.type === "ready");
      expect(ready && ready.type === "ready" ? ready.model : "").toMatch(re);
    }
  }, 300_000);

  it("Codex: lists models, a listed model at its lowest effort answers", async () => {
    const backend = new CodexBackend();
    const list = await backend.listModels();
    expect(list.length).toBeGreaterThan(0);
    expect(list.some((m) => m.isDefault)).toBe(true);
    const m = list.find((x) => !x.isDefault) ?? list[0]!;
    const r = await pickThenTurn(backend, m.id, m.efforts?.[0] ?? "low");
    expect(r.errors).toEqual([]);
    expect(r.end).toMatchObject({ stop: "completed" });
  }, 240_000);

  it("agy: lists models with thinking levels, low thinking answers", async () => {
    const backend = new AgyBackend();
    const list = await backend.listModels();
    expect(list.length).toBeGreaterThan(0);
    expect(list[0]!.efforts).toContain("low");
    const r = await pickThenTurn(backend, list[0]!.id, "low");
    expect(r.errors).toEqual([]);
    expect(r.end).toMatchObject({ stop: "completed" });
  }, 300_000);
});
