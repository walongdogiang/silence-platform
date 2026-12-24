// Claude behind the sandbox wall, through the ordinary adapter (T-280.3). The only thing changed is how its process
// starts: `spawnClaudeCodeProcess` runs `silence-sandbox run`. Nothing is sent to Claude before that start was seen, so
// an SDK that one day starts it another way gets no job. `resume` and `claudeDir` are never given to the adapter: with them
// it would look for the transcript as the real user. The conversation of before (T-280.4) is only an argument for Claude,
// which finds it in the sandbox home by itself.
import { query as sdkQuery, type Options, type Query } from "@anthropic-ai/claude-agent-sdk";
import type { ChildProcess } from "node:child_process";
import path from "node:path";
import { ClaudeBackend, type QueryFn } from "../backends/claude/index.js";
import type { BackendHooks, Effort, SessionHandle } from "../backends/types.js";
import { sandboxFailure, SandboxError, type Sandbox } from "./sandbox.js";

/** Hosts Claude Code needs, by exact name (T-280.1: found by running it and reading the proxy's log). */
export const CLAUDE_HOSTS = ["api.anthropic.com", "claude.ai", "claude.com", "platform.claude.com", "console.anthropic.com"] as const;
/** The self-test (up to 30 s) and Claude's own start. */
const START_MS = 90_000;
/** Variables of the SDK its process needs; the rest of the environment is the sandbox's. */
const SDK_VARS = /^CLAUDE_(CODE_ENTRYPOINT$|AGENT_SDK_)/;
/** Claude's id of a conversation. It comes out of the sandbox and becomes an argument, so nothing else is taken for one. */
export const isConversation = (id: string): boolean => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);

/** Claude does not have the conversation it should go on in (seen with 2.1.327: it says so and ends, before any message). */
export class NoConversation extends Error {}

export interface AwayClaude {
  handle: SessionHandle;
  /** Account it is signed in with, as Claude says. */
  account?: string;
  /** Why the process ended, when the sandbox was the cause. */
  failure(): Promise<SandboxError | null>;
}

export interface AwayClaudeOptions {
  sandbox: Sandbox;
  sessionId: string;
  /** The job's proxy. */
  env: Record<string, string>;
  hooks: BackendHooks;
  systemAppend: string;
  model?: string;
  effort?: Effort;
  /** Go on in this conversation; it is in the sandbox home. */
  resume?: string;
  /** The job was stopped: no second try. */
  stopped: () => boolean;
  /** Tests; default the SDK's `query`. */
  queryFn?: QueryFn;
}

/** Start Claude and wait until it answers. The sandbox's own failure is tried once more, then thrown (`SandboxError`). */
export async function openClaude(o: AwayClaudeOptions): Promise<AwayClaude> {
  try {
    return await open(o);
  } catch (e) {
    if (!(e instanceof SandboxError) || o.stopped()) throw e;
    return open(o);
  }
}

async function open(o: AwayClaudeOptions): Promise<AwayClaude> {
  const { sandbox } = o;
  if (o.resume && !isConversation(o.resume)) throw new Error("not a conversation of Claude");
  const exe = path.join(sandbox.tools, "claude", "claude.exe");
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
