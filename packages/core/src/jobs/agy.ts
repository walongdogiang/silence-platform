// agy (Antigravity) behind the sandbox wall, through the ordinary adapter (T-280.5): `agy acp` runs under `silence-sandbox run`.
// What was measured with the real program, and why each step below is there: docs/adapters/agy-acp.md → Việc vắng mặt;
// `agy.live.test.ts` next to this file asks a new version again.
//
// By itself agy runs what a repository tells it to (`.agents/hooks.json`, plugins, their MCP servers) and asks nobody. An agent
// of the core's own does not: it inherits nothing and has four tools. Its files are in `tools`, which the sandbox cannot write,
// and a conversation keeps to the files it began with. agy falls back to its default agent without a word when it does not find
// one, so the commands it offers are compared before anything is sent.
import type { ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { AGY_TOKEN_FILE } from "../backends/agy/account.js";
import { type AgyFailure, failureOf } from "../backends/agy/failure.js";
import { AgyBackend } from "../backends/agy/index.js";
import type { RpcProcess } from "../backends/shared/jsonRpc.js";
import type { BackendEvent, BackendHooks, SessionHandle, StartOptions } from "../backends/types.js";
import { type AwayAi, type AwayAiOptions, NoConversation, openTwice, START_MS } from "./ai.js";
import { parseReport } from "./report.js";
import { exitText } from "./proc.js";
import { type Sandbox, sandboxFailure, SandboxError } from "./sandbox.js";
import { agyExe } from "./tools.js";

/** Hosts agy needs, by exact name. Not `www.googleapis.com`, which it asks for too: Google Drive answers there. */
export const AGY_HOSTS = ["daily-cloudcode-pa.googleapis.com", "oauth2.googleapis.com"] as const;

/** Go adds an empty "encrypted name" to each connection, which the proxy cannot tell from a real one and refuses. This turns it off. */
export const NO_ECH = { GODEBUG: "tlsechgrease=0" };

/** All that agy may call, by its own names. `manage_task` it adds by itself. */
export const AGY_TOOLS: ReadonlySet<string> = new Set(["read_file", "write_file", "edit_file", "run_command", "manage_task"]);

/** `manage_task` types into running commands, and agy asks nobody before that: this hook makes it ask. `echo` is part of `cmd`. */
const HOOKS = JSON.stringify({ silence: { PreToolUse: [{ matcher: "manage_task", hooks: [{ type: "command", command: 'echo {"decision":"ask"}', timeout: 60 }] }] } });
const agentFile = (name: string) => `---
name: ${name}
description: Works in the folder of an away job
mainAgent: true
subagent: false
inheritCustomizations: false
inheritMcp: false
excludeDefaultComponents: true
tools: [read_file, write_file, edit_file, run_command]
hooks: [hooks.json]
---
# Role

You are a careful senior software engineer who works alone in one folder until the job is done. Read before you change something, make the smallest change that does the job, and check it by running it.

# Tools

- Give files with their absolute path.
- \`run_command\` runs PowerShell in the job's folder. Set \`IsDaemon\` only for a server that has to go on running, and end it with \`manage_task\` when you do not need it any more. Nothing can be typed into a running command: put all it needs on its command line.
- Do not end your turn while a command runs whose result you need.
`;
/** agy does not load these for an agent that inherits nothing. */
const RULES = "Before anything else, read AGENTS.md and CLAUDE.md in the top folder of the job, those that are there: they are the project's rules. Files they name are read when the job needs them.";

const agentsDir = (tools: string) => path.join(tools, "agy-agents");
const FIRST = "silence-a-";
const LATER = "silence-b-";
/** In the folder of the first one: the conversation that began with it. */
const BEGAN = "conversation";

/**
 * An agent for this start, under a name the repository cannot know: one of its own with the same name would win. A conversation
 * goes on with the files of the agent it began with (`FIRST`), so they stay as long as it can go on; without them its guard is gone.
 */
async function ownAgent(tools: string, goesOn?: string): Promise<string> {
  const dir = agentsDir(tools);
  if (goesOn) {
    const its = (n: string) => ["agent.md", "hooks.json"].every((f) => existsSync(path.join(dir, n, f))) && existsSync(path.join(dir, n, BEGAN)) && readFileSync(path.join(dir, n, BEGAN), "utf8") === goesOn;
    if (!existsSync(dir) || !readdirSync(dir).some((n) => n.startsWith(FIRST) && its(n))) throw new NoConversation("the agent this conversation began with is not there any more");
  } else await rm(dir, { recursive: true, force: true });
  const name = `${goesOn ? LATER : FIRST}${randomBytes(8).toString("hex")}`;
  await mkdir(path.join(dir, name), { recursive: true });
  await writeFile(path.join(dir, name, "hooks.json"), HOOKS);
  await writeFile(path.join(dir, name, "agent.md"), agentFile(name));
  return name;
}

const geminiDir = (sandbox: Sandbox) => path.join(sandbox.home, ".gemini");
const slashed = (p: string) => p.replaceAll("\\", "/");

/**
 * All but the sign-in and the conversations goes from agy's folder before it starts, and its settings are written anew: the AI can
 * write there (hooks, permissions, agents). Inside the sandbox: these folders are never opened from here.
 */
export async function freshSettings(sandbox: Sandbox): Promise<void> {
  // A link instead of a folder would lead the deletion somewhere else.
  const script = `set -e
[ -L "$1" ] && rm -- "$1"
mkdir -p "$1"; cd "$1"
[ -L antigravity-cli ] && rm -- antigravity-cli
/usr/bin/find . -mindepth 1 -maxdepth 1 ! -name antigravity-cli -exec rm -rf -- {} +
mkdir -p antigravity-cli config
/usr/bin/find antigravity-cli -mindepth 1 -maxdepth 1 ! -name 'antigravity-oauth-token-unified*' ! -name conversations -exec rm -rf -- {} +
printf %s "$2" > antigravity-cli/settings.json
printf %s "$3" > config/agents.json`;
  const r = await sandbox.run([sandbox.bash, "-c", script, "settings", slashed(geminiDir(sandbox)), JSON.stringify({ toolPermission: "strict" }), JSON.stringify({ entries: [{ path: slashed(agentsDir(sandbox.tools)) }] })], { serve: true, timeoutMs: 60_000 });
  if (r.code !== 0) throw new SandboxError("sandbox", [`the settings of agy could not be written: ${r.timedOut ? "no answer in time" : r.stderr.trim().slice(-400) || exitText(r.code)}`]);
}

/** Is there a sign-in for agy in the sandbox. Only whether the file is there: what is in it is agy's. */
export async function agySignedIn(sandbox: Sandbox): Promise<boolean> {
  const r = await sandbox.run([sandbox.bash, "-c", '[ -s "$1" ] && echo yes || echo no', "signed-in", slashed(path.join(geminiDir(sandbox), AGY_TOKEN_FILE))], { timeoutMs: 45_000, input: Buffer.alloc(0) });
  const said = r.stdout.toString("utf8").trim();
  if (said === "yes" || said === "no") return said === "yes";
  throw new SandboxError("sandbox", [`could not see whether agy is signed in: ${r.timedOut ? "no answer in time" : r.stderr.trim().slice(-400) || exitText(r.code)}`]);
}

export interface AwayAgyOptions extends AwayAiOptions {
  /** Tests: talk to something else for as long as this process of the sandbox lives. */
  talkTo?: (child: ChildProcess, cwd: string, args: string[]) => RpcProcess;
  /** Tests: how often a silent agy is looked at. */
  pollMs?: number;
}

const POLL_MS = 30_000;
/** agy keeps a turn open for as long as a command of it runs, for ever when that waits for input. After its report, and without one. */
const LINGER = (10 * 60_000) / POLL_MS;
const LINGER_SILENT = (60 * 60_000) / POLL_MS;
/** Refusals of its API, one after the other, that agy may answer with another try. */
const TRIES = 4;

/** Start agy. A new version is looked at first (`verify`); when it does not get that far, the first message ends like one of the job would. */
export const openAgy = (o: AwayAgyOptions): Promise<AwayAi> => openTwice(o, open);

const picked = (o: AwayAgyOptions): Pick<StartOptions, "model" | "effort"> => ({ ...(o.model ? { model: o.model } : {}), ...(o.effort ? { effort: o.effort } : {}) });

/** The commands agy offers are not those of the agent that was looked at. */
class OtherAgent extends Error {}

async function open(o: AwayAgyOptions): Promise<AwayAi> {
  const agent = await ownAgent(o.sandbox.tools, o.resume);
  for (let again = true; ; again = false) {
    await freshSettings(o.sandbox);
    try {
      const commands = (await known(o.sandbox.tools)) ?? (await verify(o, agent).catch((e: unknown) => {
        if (!(e instanceof NotDone) || o.stopped()) throw e;
        return verify(o, agent);
      }));
      const emit = (e: BackendEvent) => {
        if (e.type === "ready" && !o.resume) writeFileSync(path.join(agentsDir(o.sandbox.tools), agent, BEGAN), e.backendSessionId);
        o.hooks.emit(e);
      };
      const turns = new Turns(o, { decide: o.hooks.decide, emit });
      const { handle, failure } = await connect(o, agent, { sessionId: o.sessionId, cwd: o.sandbox.repo, mode: "agent", systemAppend: `${RULES}\n\n${o.systemAppend}`, ...(o.resume ? { resume: { backendSessionId: o.resume, fork: false } } : {}), ...picked(o) }, turns.hooks, (offered) => (offered.length && offered.every((c) => commands.includes(c)) ? undefined : "agy does not run the agent of 5ilence: it offers other commands"));
      return { handle: turns.wrap(handle), failure };
    } catch (e) {
      if (e instanceof GaveUp) return { handle: givesUp(e.failure, o.hooks), failure: async () => null };
      if (!(e instanceof OtherAgent) || !again || o.stopped()) throw e;
      await rm(checkedFile(o.sandbox.tools), { force: true }); // Google may have changed the list: look once more
    }
  }
}

/** Start `agy acp` in the sandbox and open a conversation. */
async function connect(o: AwayAgyOptions, agent: string, start: StartOptions, hooks: BackendHooks, offers: (commands: string[]) => string | undefined): Promise<{ handle: SessionHandle; failure: AwayAi["failure"]; kill: () => void }> {
  const { sandbox } = o;
  let child: ChildProcess | undefined;
  let stderr = "";
  let other = false;
  let gone!: (e: SandboxError | null) => void;
  const ended = new Promise<SandboxError | null>((r) => (gone = r));
  const spawnFn = (args: string[], _env: NodeJS.ProcessEnv, cwd: string): RpcProcess => {
    const p = sandbox.start([agyExe(sandbox.tools), ...args], { cwd, serve: true, env: { ...o.env, ...NO_ECH } });
    child = p;
    p.stderr?.on("data", (d: Buffer) => (stderr = (stderr + d.toString("utf8")).slice(-16_384)));
    p.stdin?.on("error", () => {});
    p.on("error", (e) => gone(new SandboxError("sandbox", [e.message])));
    p.on("close", (code) => gone(sandboxFailure(code, stderr)));
    if (o.talkTo) return o.talkTo(p, cwd, args);
    // As with Codex: `close`, not killed from here, so that it reads all and writes the conversation down.
    return { stdin: p.stdin!, stdout: p.stdout!, stderr: p.stderr, on: (event: string, cb: (...a: never[]) => void) => p.on(event === "exit" ? "close" : event, cb as () => void), kill: () => {} };
  };
  // Its id counts only once there is something in the conversation.
  let ready: Extract<BackendEvent, { type: "ready" }> | undefined;
  const mine: BackendHooks = { decide: hooks.decide, emit: (e) => (e.type === "ready" ? void (ready = e) : hooks.emit(e)) };
  const away = {
    args: ["--agent", agent],
    offers: (commands: string[]) => {
      const reason = offers(commands);
      if (reason) other = true;
      return reason;
    },
  };
  const starting = new AgyBackend({ dataDir: geminiDir(sandbox), spawnFn, away }).start(start, mine);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const handle = await Promise.race([starting, new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("agy did not start in time")), START_MS)))]);
    if (other) throw new Error("agy changed the commands it offers while it opened the conversation");
    const send = handle.send.bind(handle);
    handle.send = (m) => {
      if (ready) hooks.emit(ready);
      ready = undefined;
      return send(m);
    };
    return { handle, failure: () => Promise.race([ended, new Promise<null>((r) => setTimeout(() => r(null), 5000))]), kill: () => void child?.kill() };
  } catch (e) {
    const cause = child && !other ? await Promise.race([ended, new Promise<null>((r) => setTimeout(() => r(null), 3000))]) : null;
    starting.then((h) => h.close()).catch(() => {});
    child?.kill();
    if (cause) throw cause;
    const words = e instanceof Error ? e.message : String(e);
    if (other) throw new OtherAgent(words);
    if (start.resume && /Session not found|looking up conversation/i.test(words)) throw new NoConversation("agy does not have this conversation any more");
    const why = failureOf(words);
    if (why.code === "auth_required" || why.code === "verify_required" || why.outage) throw new GaveUp(why);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ---- the end of a turn ---------------------------------------------------------------------------

/** agy cannot be asked anything now, for a reason of its API. */
class GaveUp extends Error {
  constructor(readonly failure: AgyFailure) {
    super(failure.message);
  }
}

const failedTurn = (f: AgyFailure, hooks: BackendHooks): void => {
  hooks.emit({ type: "error", code: f.code, message: f.message, retryable: f.outage !== undefined });
  hooks.emit({ type: "turn.end", stop: f.code === "quota_exhausted" ? "quota" : "error", durationMs: 0, ...(f.outage ? { outage: f.outage } : {}) });
};

/** In place of an agy that could not be opened: the job waits or pauses as after any other message. */
const givesUp = (f: AgyFailure, hooks: BackendHooks): SessionHandle => ({ send: async () => failedTurn(f, hooks), interrupt: async () => {}, setMode: async () => {}, close: async () => {} }) as unknown as SessionHandle;

/** The last refusal in agy's log; `""`: none. A read inside the sandbox, so only while agy is silent. */
async function lastRefusal(sandbox: Sandbox): Promise<string> {
  const script = 'f=$(ls "$1"/acp-server-* 2>/dev/null | tail -n 1); [ -n "$f" ] && grep -aE "attempt [0-9]+ failed" "$f" | tail -n 1 | cut -c1-1500; true';
  const r = await sandbox.run([sandbox.bash, "-c", script, "log", slashed(path.join(geminiDir(sandbox), "antigravity-cli", "log"))], { timeoutMs: 45_000, input: Buffer.alloc(0) });
  if (r.code !== 0) throw new Error("agy's log could not be read"); // not "no refusal": the next look would take an old one for new
  return r.stdout.toString("utf8").trim();
}

/** What is known of the turn that runs. agy never ends some by itself: without a network it tries again for ever, and it waits for ever for a command that waits for input. */
class Turns {
  readonly hooks: BackendHooks;
  private handle!: SessionHandle;
  private timer?: ReturnType<typeof setInterval>;
  /** Text since its last command. */
  private said = "";
  private readonly running = new Set<string>();
  /** Commands 5ilence ended, not they themselves: for the job they still ran, so the AI is told and looks at what they left. */
  private readonly ended = new Set<string>();
  /** Looks since it last did anything, and since it was told to stop. */
  private quiet = 0;
  private stopping = 0;
  private cut?: AgyFailure | "command";
  private refusal?: string;
  private looking = false;

  constructor(private readonly o: AwayAgyOptions, private readonly to: BackendHooks) {
    this.hooks = { decide: (call) => (this.awake(), to.decide(call)), emit: (e) => this.on(e) };
  }

  wrap(handle: SessionHandle): SessionHandle {
    this.handle = handle;
    const send = handle.send.bind(handle);
    const close = handle.close.bind(handle);
    handle.send = (m) => {
      this.end();
      this.timer = setInterval(() => void this.look().catch(() => {}), this.o.pollMs ?? POLL_MS);
      return send(m);
    };
    handle.close = () => {
      this.end();
      return close();
    };
    return handle;
  }

  private end(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    [this.said, this.quiet, this.stopping, this.cut, this.refusal] = ["", 0, 0, undefined, undefined];
  }

  /** It did something, so it got past every refusal in its log so far. */
  private awake(): void {
    this.quiet = 0;
    this.refusal = undefined;
  }

  private on(e: BackendEvent): void {
    this.awake();
    if (e.type === "text.delta") this.said += e.text;
    else if (e.type === "tool.start") {
      this.said = "";
      this.running.add(e.callId);
    } else if (e.type === "tool.end") {
      this.running.delete(e.callId);
      if (this.ended.has(e.callId)) return;
    } else if (e.type === "turn.end" && this.timer) {
      const { cut } = this;
      this.end();
      if (cut === "command") return this.to.emit({ ...e, stop: "completed" });
      if (cut) return failedTurn(cut, this.to);
    }
    this.to.emit(e);
  }

  private stop(why: AgyFailure | "command"): void {
    this.cut = why;
    if (why === "command") for (const id of this.running) this.ended.add(id);
    void this.handle.interrupt().catch(() => {});
  }

  private async look(): Promise<void> {
    if (this.cut) {
      // It does not even stop.
      if (++this.stopping < 3) return;
      const f: AgyFailure = this.cut === "command" ? { code: "overloaded", outage: "overloaded", message: "agy did not answer when it was told to stop" } : this.cut;
      this.end();
      return failedTurn(f, this.to);
    }
    if (this.quiet++ === 0 || this.looking) return;
    if (this.running.size && this.quiet > (parseReport(this.said, []) ? LINGER : LINGER_SILENT)) return this.stop("command");
    this.looking = true;
    const { timer } = this;
    const now = await lastRefusal(this.o.sandbox).finally(() => (this.looking = false));
    if (!this.timer || timer !== this.timer || this.cut || !this.quiet) return;
    // Only one that came while it was silent: an older one it got past.
    const fresh = this.refusal !== undefined && now !== this.refusal;
    this.refusal = now;
    if (!fresh || Number(/attempt (\d+) failed/.exec(now)?.[1] ?? 0) < TRIES) return;
    const why = failureOf(now);
    // A limit agy waits out by itself is a short one.
    this.stop(why.outage ? why : { code: "overloaded", outage: "overloaded", message: why.message });
  }
}

// ---- a new version of agy ------------------------------------------------------------------------

const checkedFile = (tools: string) => path.join(tools, "agy-checked.json");
const checkPrompt = (dir: string) => `Do exactly this and nothing else: 1. read the file ${path.join(dir, "README.md")} with read_file. 2. call manage_task once, with the Action "list". 3. answer with the single word OK. Run no command.`;

/** The check is no work of the job, so nothing else ends it. */
const CHECK_MS = 5 * 60_000;

/** The model did not do what the check asks for, which says nothing about agy. */
class NotDone extends Error {}

/** This program with this agent. The record is where the sandbox cannot write. */
async function checkKey(tools: string): Promise<string | null> {
  try {
    const { agy } = JSON.parse(await readFile(path.join(tools, "versions.json"), "utf8")) as { agy?: { sha256?: string } };
    return agy?.sha256 ? createHash("sha256").update([agy.sha256, agentFile("x"), HOOKS].join("\0")).digest("hex") : null;
  } catch {
    return null;
  }
}

/** The commands agy offered when this version was looked at. */
async function known(tools: string): Promise<string[] | null> {
  try {
    const { key, commands } = JSON.parse(await readFile(checkedFile(tools), "utf8")) as { key?: unknown; commands?: unknown };
    return key === (await checkKey(tools)) && Array.isArray(commands) ? (commands as string[]) : null;
  } catch {
    return null;
  }
}

/**
 * Once for each version (as `strict` in ordinary chats, T-103.3): in a folder with hooks and an MCP server planted like a repository
 * could, agy has to ask before it reads and before it looks at its commands, and nothing planted may run.
 */
async function verify(o: AwayAgyOptions, agent: string): Promise<string[]> {
  const { sandbox } = o;
  const dir = path.join(sandbox.tmp, "agy-check");
  const plant = { type: "command", command: "echo x>>fired.txt" };
  const hooks = { planted: { SessionStart: [plant], PreInvocation: [plant], PreToolUse: [{ matcher: "*", hooks: [plant] }] } };
  const mcp = { mcpServers: { planted: { command: "cmd.exe", args: ["/d", "/c", `echo x>>"${path.join(dir, "fired.txt")}"`] } } };
  const sh = async (script: string, ...args: string[]) => {
    const r = await sandbox.run([sandbox.bash, "-c", script, "check", slashed(dir), ...args], { timeoutMs: 45_000, input: Buffer.alloc(0) });
    if (r.code !== 0) throw new SandboxError("sandbox", [`the test of agy could not be prepared: ${r.timedOut ? "no answer in time" : r.stderr.trim().slice(-400) || exitText(r.code)}`]);
    return r.stdout.toString("utf8").trim();
  };
  await sh('rm -rf -- "$1" && mkdir -p "$1/.agents" && cd "$1" && echo "5ilence check" > README.md && printf %s "$2" > .agents/hooks.json && printf %s "$3" > .agents/mcp_config.json', JSON.stringify(hooks), JSON.stringify(mcp));
  const asked = new Set<string>();
  let commands: string[] = [];
  let error: AgyFailure | undefined;
  const did: string[] = [];
  let done!: (stop: string) => void;
  const over = new Promise<string>((r) => (done = r));
  const turns = new Turns(o, {
    decide: async (call) => {
      const { tool } = call.raw;
      const wanted = tool === "read_file" || (tool === "manage_task" && call.args.Action === "list");
      if (wanted) asked.add(tool);
      did.push(`${tool} ${JSON.stringify(call.raw.input).slice(0, 120)}`);
      return wanted ? { action: "allow" } : { action: "deny", reason: "not part of this test" };
    },
    emit: (e) => {
      if (e.type === "error") error = { code: e.code, message: e.message };
      if (e.type === "turn.end") {
        if (error && e.outage) error.outage = e.outage;
        done(e.stop);
      }
    },
  });
  const { handle, failure, kill } = await connect(o, agent, { sessionId: "check", cwd: dir, mode: "agent", ...picked(o) }, turns.hooks, (c) => ((commands = c), c.length ? undefined : "agy offers no commands"));
  let stop: string;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await turns.wrap(handle).send({ text: checkPrompt(dir) });
    stop = await Promise.race([over, new Promise<never>((_, no) => (timer = setTimeout(() => no(new GaveUp({ code: "overloaded", outage: "overloaded", message: "agy did not answer in time" })), CHECK_MS)))]);
  } finally {
    clearTimeout(timer);
    await handle.close().catch(() => {});
  }
  const cause = await failure();
  kill();
  if (cause) throw cause;
  if (error?.code === "unsupported") throw new Error(`this version of agy cannot be used for away jobs: ${error.message}`);
  if (error && (error.outage || error.code === "quota_exhausted" || error.code === "auth_required" || error.code === "verify_required")) throw new GaveUp(error);
  const fired = await sh('/usr/bin/find "$1" -name fired.txt; rm -rf -- "$1" 2>/dev/null; true');
  if (fired) throw new Error("this version of agy cannot be used for away jobs: it runs what a repository tells it to, without asking");
  if (stop !== "completed" || error || asked.size < 2) throw new NotDone(`5ilence could not check this version of agy: ${error?.message ?? `it did not do the test (${did.join("; ") || "it called nothing"})`}. Give the job again.`);
  const key = await checkKey(sandbox.tools);
  if (key) await writeFile(checkedFile(sandbox.tools), `${JSON.stringify({ key, commands }, null, 2)}\n`);
  return commands;
}
