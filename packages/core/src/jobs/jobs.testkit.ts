// Shared by the away-job tests (T-280.3): the fake sandbox and throwaway repositories.
import type { Options, Query } from "@anthropic-ai/claude-agent-sdk";
import { execFileSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { QueryFn } from "../backends/claude/index.js";
import { Procs } from "./proc.js";
import { findGitDir, Sandbox } from "./sandbox.js";

export const FAKE = fileURLToPath(new URL("./fakeSandbox.testkit.mjs", import.meta.url));

export interface FakeCall {
  what: string;
  serve?: boolean;
  cwd?: string;
  command?: string[];
  env?: Record<string, string>;
  launcher?: string[];
  job?: boolean;
}

export function fakeSandbox(env?: NodeJS.ProcessEnv) {
  const base = mkdtempSync(path.join(os.tmpdir(), "job-"));
  const root = path.join(base, "sbx");
  const dataDir = path.join(base, "core");
  for (const d of [root, dataDir, path.join(root, "tmp"), path.join(root, "home"), path.join(root, "tools")]) mkdirSync(d, { recursive: true });
  const starts: Array<{ file: string; args: string[]; cwd: string }> = [];
  const gitDir = findGitDir(path.join(base, "none"))!;
  const command = [process.execPath, FAKE, "--root", root];
  const procs = new Procs({ sandbox: command, gitDir, dataDir, onStart: (file, args, cwd) => starts.push({ file, args, cwd }), ...(env ? { env } : {}) });
  return {
    base,
    root,
    dataDir,
    gitDir,
    command,
    starts,
    procs,
    sandbox: new Sandbox(procs, root, gitDir),
    behave: (b: Record<string, unknown>) => writeFileSync(path.join(root, "behave.json"), JSON.stringify(b)),
    calls: (): FakeCall[] => (existsSync(path.join(root, "calls.jsonl")) ? readFileSync(path.join(root, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as FakeCall) : []),
  };
}

export const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** A repository of the user with one commit. */
export function repoWith(files: Record<string, string>, base = mkdtempSync(path.join(os.tmpdir(), "job-repo-"))): string {
  mkdirSync(base, { recursive: true });
  git(base, "init", "-q", "-b", "main");
  git(base, "config", "user.name", "Owner");
  git(base, "config", "user.email", "owner@example.com");
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(base, name)), { recursive: true });
    writeFileSync(path.join(base, name), text);
  }
  git(base, "add", "--", ...Object.keys(files));
  git(base, "commit", "-q", "-m", "first");
  return base;
}

/** Everything of a repository a job must leave as it was. */
export function stateOf(repo: string): Record<string, unknown> {
  const gd = path.join(repo, ".git");
  return {
    refs: git(repo, "for-each-ref", "--format=%(refname) %(objectname)").split("\n").filter((l) => !l.startsWith("refs/silence/jobs/")),
    head: readFileSync(path.join(gd, "HEAD"), "utf8"),
    index: readFileSync(path.join(gd, "index")).toString("base64"),
    config: readFileSync(path.join(gd, "config"), "utf8"),
    fetchHead: existsSync(path.join(gd, "FETCH_HEAD")),
    status: git(repo, "--no-optional-locks", "status", "--porcelain", "--untracked-files=all"),
  };
}

// ---- a scripted Claude ---------------------------------------------------------------------

export interface AiTurn {
  /** What 5ilence sent. */
  text: string;
  /** The clone (the fake sandbox has no wall). */
  repo: string;
  /** Ask for a tool like Claude does; `null` = allowed, else the reason. */
  tool(name: string, input: Record<string, unknown>): Promise<string | null>;
  write(name: string, text: string): void;
}
export type AiScript = Array<(t: AiTurn) => string | Record<string, unknown> | Promise<string | Record<string, unknown>>>;

export const report = (o: Record<string, unknown>, words = "Did it.") => `${words}\n\`\`\`json\n${JSON.stringify(o)}\n\`\`\``;
export const done = (n = 1) => report({ state: "done", criteria: Array.from({ length: n }, (_, i) => ({ n: i + 1, met: true })) });

/**
 * `query` of the Agent SDK with a script instead of a model: turn `i` runs `script[i]` (the last one again after that).
 * A turn that returns an object ends with these fields in Claude's result. Its process is a real one, started the way the
 * options say, and the stream ends with it.
 */
export function fakeClaude(script: AiScript, o: { spawn?: boolean } = {}) {
  const sent: string[] = [];
  const seen: { options?: Options } = {};
  const queryFn: QueryFn = ({ prompt, options }) => {
    seen.options = options;
    let gone!: () => void;
    const over = new Promise<"over">((r) => (gone = () => r("over")));
    let up = Promise.resolve();
    if (o.spawn !== false) {
      const p = options.spawnClaudeCodeProcess!({ command: "claude", args: ["--from-the-sdk"], cwd: options.cwd, env: { CLAUDE_CODE_ENTRYPOINT: "sdk-ts", ANTHROPIC_API_KEY: "secret" }, signal: new AbortController().signal }) as unknown as ChildProcess;
      p.on("close", gone);
      up = new Promise((ok, no) => {
        p.stdout!.once("data", () => ok());
        p.on("close", () => no(new Error("the process ended")));
      });
      up.catch(() => {});
    }
    const input = prompt[Symbol.asyncIterator]();
    async function* run(): AsyncGenerator<Record<string, unknown>> {
      for (let n = 0; ; n++) {
        const next = await Promise.race([input.next(), over]);
        if (next === "over" || next.done) return;
        const text = ((next.value.message as { content: Array<{ text: string }> }).content[0]!).text;
        sent.push(text);
        yield { type: "system", subtype: "init", session_id: "s", model: "fake", tools: [], claude_code_version: "0", apiKeySource: "none" };
        const said = await Promise.race([
          Promise.resolve(
            script[Math.min(n, script.length - 1)]!({
              text,
              repo: options.cwd!,
              write: (name, body) => {
                mkdirSync(path.dirname(path.join(options.cwd!, name)), { recursive: true });
                writeFileSync(path.join(options.cwd!, name), body);
              },
              tool: async (tool_name, tool_input) => {
                const out = (await options.hooks!.PreToolUse![0]!.hooks[0]!({ hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id: `t${n}-${Math.random()}`, session_id: "s", transcript_path: "", cwd: "" } as never, "t", { signal: new AbortController().signal })) as {
                  hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string };
                };
                return out.hookSpecificOutput.permissionDecision === "deny" ? out.hookSpecificOutput.permissionDecisionReason : null;
              },
            }),
          ),
          over,
        ]);
        if (said === "over") return;
        const words = typeof said === "string" ? said : String(said.words ?? "");
        yield { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", delta: { type: "text_delta", text: words } } };
        yield { type: "assistant", parent_tool_use_id: null, message: { id: `m${n}`, content: [{ type: "text", text: words }] }, ...(typeof said === "object" && said.error ? { error: said.error } : {}) };
        if (typeof said === "object" && said.quota) yield { type: "rate_limit_event", rate_limit_info: { status: "rejected" } };
        yield { type: "result", subtype: "success", usage: { input_tokens: 10, output_tokens: 5 }, total_cost_usd: 0.01, duration_ms: 1, stop_reason: "end_turn", ...(typeof said === "object" && said.error ? { is_error: true } : {}) };
      }
    }
    return Object.assign(run(), { interrupt: async () => {}, close: () => {}, supportedModels: () => up.then(() => []), accountInfo: async () => ({ email: "me@example.com" }) }) as unknown as Query;
  };
  return { queryFn, sent, seen };
}

/** What the fake sandbox runs for `claude.exe`: says hello, then waits like the real one until its input closes. */
export const IDLE_CLAUDE = "process.stdout.write('up\\n'); process.stdin.resume(); process.stdin.on('end', () => process.exit(0));\n";
