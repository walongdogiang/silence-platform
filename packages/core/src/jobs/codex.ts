// Codex behind the sandbox wall, through the ordinary adapter (T-280.5): `codex app-server` runs under `silence-sandbox run`,
// and the sandbox gives it a CODEX_HOME of its own. What was measured with the real program, and why each setting below is
// there: docs/adapters/codex-app-server.md → Việc vắng mặt; `away.live.test.ts` next to the adapter asks a new version again.
import type { ChildProcess } from "node:child_process";
import path from "node:path";
import { CodexBackend } from "../backends/codex/index.js";
import type { RpcProcess } from "../backends/shared/jsonRpc.js";
import type { BackendEvent, SessionHandle } from "../backends/types.js";
import { type AwayAi, type AwayAiOptions, NoConversation, openTwice, START_MS } from "./ai.js";
import { exitText } from "./proc.js";
import { type Sandbox, sandboxFailure, SandboxError } from "./sandbox.js";
import { codexExe } from "./tools.js";

/** Hosts Codex needs, by exact name (T-280.1: found by running it and reading the proxy's log). The last one: signed in with an API key. */
export const CODEX_HOSTS = ["chatgpt.com", "auth.openai.com", "api.openai.com"] as const;

/** Settings of Codex for a job. A version that does not know one of them passes over it. */
export const CODEX_AWAY_CONFIG = [
  // Without a network it would try again for ever, and the job would never know that it has to wait.
  "features.unbounded_connection_retries=false",
  // What is typed into a running command is not asked about: `bash`, and then `git push`. Without a terminal its input is closed.
  "features.unified_exec_tty=false",
  // Reads a file without asking.
  "features.view_image=false",
  // Other agents, programs and turns that begin by themselves.
  "agents.enabled=false",
  "features.hooks=false",
  "features.plugins=false",
  "features.apps=false",
  "features.goals=false",
  "features.image_generation=false",
];

export interface AwayCodexOptions extends AwayAiOptions {
  /** Tests: talk to something else for as long as this process of the sandbox lives. */
  talkTo?: (child: ChildProcess) => RpcProcess;
}

export const openCodex = (o: AwayCodexOptions): Promise<AwayAi> => openTwice(o, open);

/**
 * All but the sign-in and the conversations goes from CODEX_HOME before Codex starts. The AI can write there, and Codex would
 * read it at the next start: rules that let commands run without asking, trust in the repository's own `.codex`, hooks.
 */
export async function forgetSettings(sandbox: Sandbox): Promise<void> {
  const home = path.join(sandbox.home, ".codex").replaceAll("\\", "/");
  // A link instead of the folder would lead the deletion somewhere else.
  const script = `[ -L "$1" ] && rm -- "$1"; cd "$1" 2>/dev/null || exit 0; /usr/bin/find . -mindepth 1 -maxdepth 1 ! -name auth.json ! -name sessions ! -name '*.sqlite*' -exec rm -rf -- {} +`;
  const r = await sandbox.run([sandbox.bash, "-c", script, "forget", home], { serve: true, timeoutMs: 60_000 });
  if (r.code !== 0) throw new SandboxError("sandbox", [`the settings of the last Codex could not be removed: ${r.timedOut ? "no answer in time" : r.stderr.trim().slice(-400) || exitText(r.code)}`]);
}

async function open(o: AwayCodexOptions): Promise<AwayAi> {
  const { sandbox } = o;
  await forgetSettings(sandbox);
  let child: ChildProcess | undefined;
  let stderr = "";
  let gone!: (e: SandboxError | null) => void;
  const ended = new Promise<SandboxError | null>((r) => (gone = r));
  const spawnFn = (): RpcProcess => {
    const p = sandbox.start([codexExe(sandbox.tools), "app-server", ...CODEX_AWAY_CONFIG.flatMap((c) => ["-c", c])], { cwd: sandbox.repo, serve: true, env: o.env });
    child = p;
    p.stderr?.on("data", (d: Buffer) => (stderr = (stderr + d.toString("utf8")).slice(-16_384)));
    p.stdin?.on("error", () => {});
    p.on("error", (e) => gone(new SandboxError("sandbox", [e.message])));
    p.on("close", (code) => gone(sandboxFailure(code, stderr)));
    if (o.talkTo) return o.talkTo(p);
    // `close`: all it said was read by then. Not killed from here: with its input closed it ends by itself and writes the conversation down.
    return { stdin: p.stdin!, stdout: p.stdout!, stderr: p.stderr, on: (event: string, cb: (...a: never[]) => void) => p.on(event === "exit" ? "close" : event, cb as () => void), kill: () => {} };
  };

  // Its id counts only once there is something in the conversation: Codex cannot go on in an empty one.
  let ready: Extract<BackendEvent, { type: "ready" }> | undefined;
  const hooks = { decide: o.hooks.decide, emit: (e: BackendEvent) => (e.type === "ready" ? void (ready = e) : o.hooks.emit(e)) };
  const starting = new CodexBackend({ spawnFn, away: true }).start(
    { sessionId: o.sessionId, cwd: sandbox.repo, mode: "agent", systemAppend: o.systemAppend, ...(o.resume ? { resume: { backendSessionId: o.resume, fork: false } } : {}), ...(o.model ? { model: o.model } : {}), ...(o.effort ? { effort: o.effort } : {}) },
    hooks,
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  let handle: SessionHandle;
  try {
    handle = await Promise.race([starting, new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("Codex did not start in time")), START_MS)))]);
  } catch (e) {
    const cause = child ? await Promise.race([ended, new Promise<null>((r) => setTimeout(() => r(null), 3000))]) : null;
    starting.then((h) => h.close()).catch(() => {});
    child?.kill();
    if (!cause && o.resume && /no rollout found/i.test(String(e))) throw new NoConversation("Codex does not have this conversation any more");
    throw cause ?? e;
  } finally {
    clearTimeout(timer);
  }
  const account = ready?.auth.account;
  const send = handle.send.bind(handle);
  handle.send = (m) => {
    if (ready) o.hooks.emit(ready);
    ready = undefined;
    return send(m);
  };
  return { handle, ...(account ? { account } : {}), failure: () => Promise.race([ended, new Promise<null>((r) => setTimeout(() => r(null), 5000))]) };
}

/** Is Codex signed in inside the sandbox. It says so itself: this process never looks at the file. */
export async function codexSignedIn(sandbox: Sandbox): Promise<boolean> {
  const r = await sandbox.run([codexExe(sandbox.tools), "login", "status"], { timeoutMs: 45_000, input: Buffer.alloc(0) });
  const said = `${r.stdout.toString("utf8")}\n${r.stderr}`;
  if (/\bnot logged in\b/i.test(said)) return false;
  if (r.code === 0 && /\blogged in\b/i.test(said)) return true;
  throw new SandboxError("sandbox", [`Codex did not say whether it is signed in: ${r.timedOut ? "no answer in time" : said.trim().slice(-400) || exitText(r.code)}`]);
}
