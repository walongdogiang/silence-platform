// Live check that a CLI tells which MCP servers it is connected to (T-351.2). Sends no message, so it costs nothing.
// Prints states only: the names are the user's own.
// Run (packages/core): SILENCE_LIVE_CONNECTORS=claude,codex pnpm exec vitest run connectors.live
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ClaudeBackend } from "./claude/index.js";
import { CodexBackend } from "./codex/index.js";
import type { Backend } from "./types.js";

const wanted = (process.env.SILENCE_LIVE_CONNECTORS ?? "").split(",").map((s) => s.trim());
// vitest.config.ts points CLAUDE_CONFIG_DIR at an empty folder for unit tests; a live run needs the real login.
const claudeEnv = { ...process.env };
delete claudeEnv.CLAUDE_CONFIG_DIR;

describe.each<[string, () => Backend]>([
  ["claude", () => new ClaudeBackend({ env: claudeEnv })],
  ["codex", () => new CodexBackend()],
])("%s connectors (live)", (cli, make) => {
  it.skipIf(!wanted.includes(cli))("are reported without the core's own", async () => {
    const tool = { name: "ping", description: "Answers pong", params: {}, run: async () => ({ text: "pong" }) };
    const h = await make().start({ sessionId: "live", cwd: mkdtempSync(path.join(os.tmpdir(), "conn-live-")), mode: "ask", coreTools: [tool] }, { decide: async () => ({ action: "deny", reason: "no" }), emit: () => {} });
    try {
      for (let i = 0; i < 4; i++) {
        const t0 = Date.now();
        const list = await h.connectors!();
        console.log(`[live] ${cli} after ${i * 5} s: ${JSON.stringify(list.map((c) => (c.name.startsWith("codex") ? `${c.name}: ${c.status}` : c.status)))} in ${Date.now() - t0} ms`);
        expect(list.some((c) => c.name === "silence")).toBe(false);
        await new Promise((r) => setTimeout(r, 5000));
      }
    } finally {
      await h.close();
    }
  }, 60_000);
});
