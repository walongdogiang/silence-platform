// T-145 live check: one Codex shell command through the whole core (session manager → Risk Engine →
// Codex adapter → real `codex app-server`), as Studio runs it. Skipped unless SILENCE_LIVE_CODEX=1.
// The hang seen in Studio (2026-12-07) was inside Codex's Windows sandbox: the core allowed the call in
// under 0.5 s and the sandboxed PowerShell never exited (`~/.codex/.sandbox/sandbox.*.log` has START with
// no SUCCESS). If this test times out, check that log first: START without an end = Codex, not the core.
// Run (packages/core): SILENCE_LIVE_CODEX=1 pnpm exec vitest run shellHang.live
// Options: WS=<folder with README.md> (default: a temp repo), MODEL=<codex model>.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../../api/jsonrpc.js";
import { memoryPair } from "../../api/transport.js";
import { createCoreWithSessions } from "../../core.js";
import { CodexBackend } from "./index.js";

const live = process.env.SILENCE_LIVE_CODEX === "1";
const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

describe.skipIf(!live)("Codex shell command through the core (live, T-145)", () => {
  it("allows Get-Content README.md, the command ends and so does the turn", async () => {
    let ws = process.env.WS;
    if (!ws) {
      ws = tmp("codex-shell-");
      writeFileSync(path.join(ws, "README.md"), "# Hello\nA test readme.\n");
      execFileSync("git", ["init", "-q"], { cwd: ws });
    }
    const core = createCoreWithSessions({
      host: "test",
      dataDir: tmp("codex-shell-data-"),
      home: tmp("codex-shell-home-"),
      sessions: { backends: { codex: new CodexBackend() }, listExternal: async () => [] },
    });
    const [a, b] = memoryPair();
    core.server.attach(a);
    const client = new RpcClient(b);
    const t0 = Date.now();
    const events: Array<Record<string, unknown>> = [];
    let done!: () => void;
    const finished = new Promise<void>((r) => (done = r));
    client.onNotification((_m, p) => {
      const { event } = p as { event: Record<string, unknown> };
      if (event.type === "token" || event.type === "thinking") return;
      events.push(event);
      console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s`, JSON.stringify(event).slice(0, 240));
      if (event.type === "done") done();
    });
    const { session_id } = await client.call<{ session_id: string }>("session.create", {
      workspace: ws,
      backend: "codex",
      permission: "auto",
      worktree: "off",
      ...(process.env.MODEL ? { model: process.env.MODEL } : {}),
    });
    try {
      await client.call("session.prompt", { session_id, text: "Run exactly this shell command once: Get-Content README.md . Then tell me its first line. Nothing else." });
      await Promise.race([finished, new Promise((r) => setTimeout(r, 120_000))]);
    } finally {
      await client.call("session.close", { session_id }).catch(() => {});
    }
    const start = events.find((e) => e.type === "tool_start" && /Get-Content/.test(JSON.stringify(e.input)));
    expect(start, "Codex ran Get-Content").toBeTruthy();
    expect(events.find((e) => e.type === "tool_end" && e.call_id === start?.call_id)).toMatchObject({ ok: true });
    expect(events.at(-1)).toMatchObject({ type: "done", stop: "completed" });
  }, 180_000);
});
