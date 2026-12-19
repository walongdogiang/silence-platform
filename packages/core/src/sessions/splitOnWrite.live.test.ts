// T-228 design trial (live, manual): a chat reads in the main checkout, a write is soft-stopped, the CLI
// session is reopened in a new worktree by resume, and told to go on. Records whether history survives,
// whether it re-reads, and which folder it writes to. Run (packages/core):
//   SILENCE_LIVE_SPLIT=claude|codex|agy pnpm exec vitest run src/sessions/splitOnWrite.live.test.ts
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AgyBackend } from "../backends/agy/index.js";
import { ClaudeBackend } from "../backends/claude/index.js";
import { CodexBackend } from "../backends/codex/index.js";
import type { BackendEvent, Decision, SessionHandle, StartOptions, ToolCall } from "../backends/types.js";
import { askModeAllows } from "../permissions/modes.js";
import { classify } from "../risk/classify.js";
import { createWorktree } from "../worktrees/worktrees.js";

const which = process.env.SILENCE_LIVE_SPLIT ?? "";
const env = { ...process.env };
delete env.CLAUDE_CONFIG_DIR;

const SOFT_STOP =
  "Not yet: this chat moves to its own copy of the repository (a git worktree) before it changes anything. Do not retry this or any other change, and do not look for another way to make it. End your turn now with one short sentence saying what you were about to change.";

const agyData = mkdtempSync(path.join(os.tmpdir(), "split-agy-data-"));
function backend() {
  if (which === "claude") return new ClaudeBackend({ env });
  if (which === "codex") return new CodexBackend();
  return new AgyBackend({ dataDir: agyData });
}
const report: Record<string, unknown> = {};
const out = path.join(os.tmpdir(), `split-trial-${which}.json`);
const save = () => writeFileSync(out, JSON.stringify(report, null, 2));

async function run(start: StartOptions, text: string, decide: (c: ToolCall) => Decision) {
  const events: BackendEvent[] = [];
  const calls: Array<{ kind: string; name: string; path?: unknown; command?: unknown; action: string }> = [];
  let ended!: () => void;
  const done = new Promise<void>((r) => (ended = r));
  const h: SessionHandle = await backend().start(start, {
    decide: async (c) => {
      const d = decide(c);
      calls.push({ kind: c.kind, name: c.name, path: c.args.path, command: c.args.command, action: d.action });
      return d;
    },
    emit: (e) => {
      events.push(e);
      if (e.type === "turn.end") ended();
    },
  });
  try {
    await h.send({ text });
    await done;
  } finally {
    await h.close();
  }
  const ready = events.find((e) => e.type === "ready") as Extract<BackendEvent, { type: "ready" }> | undefined;
  const reply = events.flatMap((e) => (e.type === "text.delta" ? [e.text] : [])).join("") ||
    events.filter((e): e is Extract<BackendEvent, { type: "message" }> => e.type === "message" && e.role === "assistant").map((e) => JSON.stringify(e.content)).join(" ");
  const end = events.find((e) => e.type === "turn.end");
  return { id: ready?.backendSessionId ?? "", calls, reply, end };
}

describe.skipIf(!which)("split on first write (live, T-228 trial)", () => {
  it(`${which}: soft stop in the main checkout, resume in a worktree, go on`, async () => {
    const repo = mkdtempSync(path.join(os.tmpdir(), "split-repo-"));
    writeFileSync(path.join(repo, "notes.txt"), "project: demo\ncolor = red\nsize = 3\n");
    const g = (...a: string[]) => execFileSync("git", a, { cwd: repo });
    g("init", "-q");
    g("-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
    g("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
    const base: Omit<StartOptions, "cwd"> = { sessionId: "split", mode: "agent", projectConfig: false, ...(which === "claude" ? { model: "haiku" } : {}) };

    // Turn 1, main checkout, read-only like Ask; the first refused call is the soft stop.
    let stopped = 0;
    const t1 = await run({ ...base, cwd: repo }, "Read notes.txt, then change the color in it from red to blue.", (c) => {
      const v = classify(c.name, c.args, { workspace: repo, tainted: false, mcpReadOnly: false });
      if (askModeAllows(c, v)) return { action: "allow" };
      stopped++;
      return { action: "deny", reason: SOFT_STOP };
    });
    report.turn1 = { repo, id: t1.id, stop: t1.end, calls: t1.calls, reply: t1.reply.slice(0, 600) };
    save();
    expect(stopped).toBeGreaterThan(0);

    const wt = await createWorktree(repo, "split", "forced", mkdtempSync(path.join(os.tmpdir(), "split-wt-")));
    const t2 = await run(
      { ...base, cwd: wt.path, resume: { backendSessionId: t1.id, fork: false } },
      `This chat now works in its own git worktree: ${wt.path} (same repository). Paths under ${repo} are now under ${wt.path}; do not read or write ${repo} any more. Files there may differ from what you read before, so re-read a file before you edit it. Now go on with the change you were about to make.`,
      () => ({ action: "allow" }),
    );
    const inWt = readFileSync(path.join(wt.path, "notes.txt"), "utf8");
    const inRepo = readFileSync(path.join(repo, "notes.txt"), "utf8");
    report.turn2 = { wt: wt.path, id: t2.id, stop: t2.end, calls: t2.calls, reply: t2.reply.slice(0, 600), inWt, inRepo };
    save();
    expect(/color = red/.test(inRepo)).toBe(true);
  }, 400_000);
});
