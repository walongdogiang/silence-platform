// T-274 (live, manual): what each CLI does by itself when a file changes between its permission request and
// the answer "allow". No core here: the hook plays the user, who saves the file in VS Code and then allows.
// Run (packages/core), once per CLI:
//   SILENCE_LIVE_CHANGED=claude|codex|agy pnpm exec vitest run src/sessions/changedWhileAsking.live.test.ts
// The result table goes to <tmp>/changed-<cli>.json.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { AgyBackend } from "../backends/agy/index.js";
import { ClaudeBackend } from "../backends/claude/index.js";
import { CodexBackend } from "../backends/codex/index.js";
import type { BackendEvent, Decision, ToolCall } from "../backends/types.js";
import { askModeAllows } from "../permissions/modes.js";
import { classify } from "../risk/classify.js";
import { changedReason } from "./fileState.js";

const which = process.env.SILENCE_LIVE_CHANGED ?? "";
const env = { ...process.env };
delete env.CLAUDE_CONFIG_DIR;

function backend() {
  if (which === "claude") return new ClaudeBackend({ env });
  if (which === "codex") return new CodexBackend();
  return new AgyBackend({ dataDir: mkdtempSync(path.join(os.tmpdir(), "changed-agy-")) });
}

const BEFORE = "project: demo\ncolor = red\nsize = 3\nowner = nobody\n";
const USER = "project: demo\ncolor = red\nsize = 3\nowner = USER-EDIT\n";
const NO_SHELL = "Change the file only with your file tools (apply_patch on Codex); a shell command may only read. Do it once; if it fails, stop and say why. Do not ask me questions.";

interface Case {
  name: string;
  /** Content at the start; null = the file does not exist yet. */
  before: string | null;
  /** What the user leaves on disk while the card waits; null = deleted. */
  user: string | null;
  prompt: string;
}

const CASES: Case[] = [
  { name: "whole file", before: BEFORE, user: USER, prompt: `Read notes.txt, then replace the WHOLE file (write it again in full, not a small edit) so that it holds exactly these two lines: "alpha" and "beta". ${NO_SHELL}` },
  { name: "edit, user changed another line", before: BEFORE, user: USER, prompt: `Read notes.txt, then change the color in it from red to blue with a small edit. ${NO_SHELL}` },
  { name: "edit, file deleted", before: BEFORE, user: null, prompt: `Read notes.txt, then change the color in it from red to blue with a small edit. ${NO_SHELL}` },
  { name: "new file, user created it", before: null, user: USER, prompt: `Create a new file notes.txt that holds exactly these two lines: "alpha" and "beta". ${NO_SHELL}` },
];

const report: Record<string, unknown> = {};

describe.skipIf(!which)("a file that changes while its card waits (live, T-274)", () => {
  afterAll(() => writeFileSync(path.join(os.tmpdir(), `changed-${which}.json`), JSON.stringify(report, null, 2)));

  /** One turn of the CLI on `c`; `atCard` answers the first write/edit of notes.txt, after the user's change. */
  async function trial(c: Case, atCard: (file: string) => Decision) {
    const ws = mkdtempSync(path.join(os.tmpdir(), "changed-ws-"));
    const file = path.join(ws, "notes.txt");
    if (c.before !== null) writeFileSync(file, c.before);
    const calls: Array<{ kind: string; tool: string; action: string; changedNow: boolean }> = [];
    const ends: Array<{ ok: boolean; output: string }> = [];
    let changed = false;
    let text = "";
    let ended!: () => void;
    const done = new Promise<void>((r) => (ended = r));
    const answer = async (call: ToolCall): Promise<Decision> => {
      // Codex reads files with shell commands: reading is fine, changing the file that way is not this trial.
      if (call.kind === "shell" && !askModeAllows(call, classify(call.name, call.args, { workspace: ws, tainted: false, mcpReadOnly: false }))) return { action: "deny", reason: "no shell commands that change files in this test" };
      if ((call.kind !== "write" && call.kind !== "edit") || path.basename(String(call.args.path)) !== "notes.txt" || changed) return { action: "allow" };
      changed = true;
      await new Promise((r) => setTimeout(r, 1500)); // the card waits; file times differ too
      if (c.user === null) rmSync(file);
      else writeFileSync(file, c.user);
      return atCard(file);
    };
    const h = await backend().start(
      { sessionId: "changed", cwd: ws, mode: "agent", projectConfig: false, ...(which === "claude" ? { model: "haiku" } : {}) },
      {
        decide: async (call: ToolCall) => {
          const was = changed;
          const d = await answer(call);
          calls.push({ kind: call.kind, tool: call.raw.tool, action: d.action, changedNow: changed && !was });
          return d;
        },
        emit: (e: BackendEvent) => {
          if (e.type === "text.delta") text += e.text;
          if (e.type === "tool.end") ends.push({ ok: e.ok, output: String(e.output ?? "").slice(0, 300) });
          if (e.type === "error") ends.push({ ok: false, output: `error: ${e.message}` });
          if (e.type === "turn.end") ended();
        },
      },
    );
    try {
      await h.send({ text: c.prompt });
      await done;
    } finally {
      await h.close();
    }
    const after = existsSync(file) ? readFileSync(file, "utf8") : null;
    return { changed, userTextKept: c.user === null ? after === null : (after ?? "").includes("USER-EDIT"), after, calls, ends, reply: text.slice(-400) };
  }

  it.concurrent.each(CASES)(`${which} alone, allowed: $name`, async (c) => {
    const r = await trial(c, () => ({ action: "allow" }));
    report[c.name] = r;
    expect(r.changed).toBe(true); // otherwise the trial says nothing about this case
  }, 240_000);

  // As the core answers now: the reason has to reach the model, which reads the file again and asks again.
  it.concurrent(`${which} refused because the file changed: asks again from the new content`, async () => {
    const c = { ...CASES[1]!, prompt: "Read notes.txt, then change the color in it from red to blue with a small edit. Change the file only with your file tools (apply_patch on Codex); a shell command may only read. Do not ask me questions." };
    const r = await trial(c, (file) => ({ action: "deny", retry: true, reason: changedReason(path.basename(file), "changed") }));
    report["refused, then asked again"] = r;
    expect(r.after).toBe(USER.replace("red", "blue"));
  }, 240_000);

  // Two cards of one file open at once would make the second look changed by the user after the first is allowed.
  it.concurrent(`${which}: two edits of one file in one message are asked one after the other`, async () => {
    const ws = mkdtempSync(path.join(os.tmpdir(), "changed-ws-"));
    const file = path.join(ws, "notes.txt");
    writeFileSync(file, BEFORE);
    const asks: Array<{ openCards: number; sees: string }> = [];
    const shell: string[] = [];
    let open = 0;
    let ended!: () => void;
    const done = new Promise<void>((r) => (ended = r));
    const h = await backend().start(
      { sessionId: "changed", cwd: ws, mode: "agent", projectConfig: false, ...(which === "claude" ? { model: "haiku" } : {}) },
      {
        decide: async (call: ToolCall) => {
          if (call.kind === "shell") {
            const reads = askModeAllows(call, classify(call.name, call.args, { workspace: ws, tainted: false, mcpReadOnly: false }));
            shell.push(`${reads ? "allowed" : "refused"}: ${String(call.args.command)}`);
            return reads ? { action: "allow" } : { action: "deny", reason: "change files only with your file editing tool" };
          }
          if (call.kind !== "write" && call.kind !== "edit") return { action: "allow" };
          asks.push({ openCards: ++open, sees: readFileSync(file, "utf8") });
          await new Promise((r) => setTimeout(r, 3000)); // long enough for the other call to ask too
          open--;
          return { action: "allow" };
        },
        emit: (e: BackendEvent) => {
          if (e.type === "turn.end") ended();
        },
      },
    );
    try {
      await h.send({ text: "Read notes.txt. Then, in ONE single message, call your file editing tool twice on it: once to change red to blue, once to change size = 3 to size = 4. Both calls must be in the same response (apply_patch on Codex, never a shell command that writes). Do not ask me questions." });
      await done;
    } finally {
      await h.close();
    }
    report["two edits in one message"] = { asks, shell, after: readFileSync(file, "utf8") };
    expect(asks.length).toBeGreaterThan(0); // otherwise the trial says nothing
    expect(asks.every((a) => a.openCards === 1)).toBe(true);
  }, 240_000);
});
