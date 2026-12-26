// Claude behind the sandbox wall, through the ordinary adapter (T-280.3). The only thing changed is how its process
// starts: `spawnClaudeCodeProcess` runs `silence-sandbox run`. Nothing is sent to Claude before that start was seen, so
// an SDK that one day starts it another way gets no job. `resume` and `claudeDir` are never given to the adapter: with them
// it would look for the transcript as the real user. The conversation of before (T-280.4) is only an argument for Claude,
// which finds it in the sandbox home by itself.
import { query as sdkQuery, type Options, type Query } from "@anthropic-ai/claude-agent-sdk";
import type { ChildProcess } from "node:child_process";
import path from "node:path";
import { ClaudeBackend, type QueryFn } from "../backends/claude/index.js";
import { type AwayAi, type AwayAiOptions, NoConversation, openTwice, START_MS } from "./ai.js";
import { exitText } from "./proc.js";
import { type Sandbox, sandboxFailure, SandboxError } from "./sandbox.js";

/** Hosts Claude Code needs, by exact name (T-280.1: found by running it and reading the proxy's log). */
export const CLAUDE_HOSTS = ["api.anthropic.com", "claude.ai", "claude.com", "platform.claude.com", "console.anthropic.com"] as const;
export const claudeExe = (tools: string): string => path.join(tools, "claude", "claude.exe");
/** Variables of the SDK its process needs; the rest of the environment is the sandbox's. */
const SDK_VARS = /^CLAUDE_(CODE_ENTRYPOINT$|AGENT_SDK_)/;

export interface AwayClaudeOptions extends AwayAiOptions {
  /** Tests; default the SDK's `query`. */
  queryFn?: QueryFn;
}

/** Start Claude. That it does not have a conversation (seen with 2.1.327) it says on stderr and ends, before any message. */
export const openClaude = (o: AwayClaudeOptions): Promise<AwayAi> => openTwice(o, open);

async function open(o: AwayClaudeOptions): Promise<AwayAi> {
  const { sandbox } = o;
  const exe = claudeExe(sandbox.tools);
  let child: ChildProcess | undefined;
  let stderr = "";
  let gone!: (e: SandboxError | null) => void;
  const ended = new Promise<SandboxError | null>((r) => (gone = r));
  let q: Query | undefined;

  const queryFn: QueryFn = ({ prompt, options }) => {
    const mine: Options = {
      ...options,
      env: {},
      pathToClaudeCodeExecutable: exe,
      // MCP servers of the repository would only be started to be refused.
      extraArgs: { ...options.extraArgs, "strict-mcp-config": null, ...(o.resume ? { resume: o.resume } : {}) },
      spawnClaudeCodeProcess: (s) => {
        const vars = Object.fromEntries(Object.entries(s.env).filter((e): e is [string, string] => SDK_VARS.test(e[0]) && typeof e[1] === "string"));
        const p = sandbox.start([exe, ...s.args], { cwd: sandbox.repo, serve: true, env: { ...o.env, DISABLE_AUTOUPDATER: "1", ...vars } });
        child = p;
        p.stderr?.on("data", (d: Buffer) => (stderr = (stderr + d.toString("utf8")).slice(-16_384)));
        p.stdin?.on("error", () => {});
        p.on("error", (e) => gone(new SandboxError("sandbox", [e.message])));
        p.on("close", (code) => gone(sandboxFailure(code, stderr)));
        s.signal?.addEventListener("abort", () => p.kill());
        return p as unknown as ReturnType<NonNullable<Options["spawnClaudeCodeProcess"]>>;
      },
    };
    q = (o.queryFn ?? (sdkQuery as unknown as QueryFn))({ prompt, options: mine });
    return q;
  };

  const handle = await new ClaudeBackend({ queryFn }).start(
    { sessionId: o.sessionId, cwd: sandbox.repo, mode: "agent", systemAppend: o.systemAppend, ...(o.model ? { model: o.model } : {}), ...(o.effort ? { effort: o.effort } : {}) },
    o.hooks,
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("Claude did not start in time")), START_MS)));
    // Its first answer; no prompt was sent yet.
    const up = handle.models!().then(() => "up" as const);
    const first = await Promise.race([up, ended, late]);
    if (first !== "up") throw first ?? new Error(`Claude ended right after its start: ${stderr.trim().slice(-400) || "it said nothing"}`);
    if (!child) throw new Error("Claude was not started through the sandbox");
  } catch (e) {
    // The stream can break a moment before the process is seen to end: its exit code says more.
    const cause = child ? await Promise.race([ended, new Promise<null>((r) => setTimeout(() => r(null), 3000))]) : null;
    void handle.close().catch(() => {});
    child?.kill();
    if (!cause && o.resume && /No conversation found/i.test(stderr)) throw new NoConversation("Claude does not have this conversation any more");
    throw cause ?? e;
  } finally {
    clearTimeout(timer);
  }
  const account = await Promise.race([q!.accountInfo().then((a) => a?.email).catch(() => undefined), new Promise<undefined>((r) => setTimeout(() => r(undefined), 5000))]).catch(() => undefined);
  return { handle, ...(account ? { account } : {}), failure: () => Promise.race([ended, new Promise<null>((r) => setTimeout(() => r(null), 5000))]) };
}

/** Is Claude signed in inside the sandbox. It says so itself; that the sign-in was taken back in the meantime shows only when a job runs. */
export async function claudeSignedIn(sandbox: Sandbox): Promise<boolean> {
  const r = await sandbox.run([claudeExe(sandbox.tools), "auth", "status"], { timeoutMs: 45_000, input: Buffer.alloc(0) });
  const said = r.stdout.toString("utf8");
  try {
    const { loggedIn } = JSON.parse(said) as { loggedIn?: unknown };
    if (typeof loggedIn === "boolean") return loggedIn;
  } catch {
    /* said below */
  }
  throw new SandboxError("sandbox", [`Claude did not say whether it is signed in: ${r.timedOut ? "no answer in time" : (r.stderr.trim() || said.trim()).slice(-400) || exitText(r.code)}`]);
}
