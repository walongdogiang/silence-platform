// Start the TS harness core (packages/core, ADR 0004) in an Electron utility process and talk to it
// over a MessagePort. The only backend of the Studio since T-034 (the Rust Engine is gone).
import { MessageChannelMain, safeStorage, utilityProcess, type UtilityProcess } from "electron";
import { accountsKey, resetKey as newKey } from "./accountsKey";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { PortLike, RpcClient } from "@silence/core";

export interface CoreHandle {
  /** For notifications; make calls with `call`. */
  client: RpcClient;
  /** `client.call`, rejected with `CORE_STOPPED (exit code N)` if the process ends before it answers. */
  call<T = unknown>(method: string, params?: unknown): Promise<T>;
  /** Ask the core to stop the running chats and exit (T-279); resolves when the process is gone. */
  quit(): Promise<void>;
  /** Give the core a new key for the saved accounts (`accountsKey.ts` → `resetKey`); resolves once it has it. */
  resetKey(): Promise<void>;
  stop(): void;
}

/** Error of a call that was waiting when the core process ended. */
export const CORE_STOPPED = "the core stopped";

const UTILITY = join("dist", "host", "utility.js");

/**
 * Root of the checkout this file runs from: `apps/studio/out/main/index.js` (built) and
 * `apps/studio/src/main/core.ts` (tests) both sit four levels below it.
 */
function ownCheckoutRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
}

/** `packages/core` of the given checkout if it has a built core, else `null`. */
export function pickCoreDir(root: string, exists: (path: string) => boolean = existsSync): string | null {
  const dir = join(root, "packages", "core");
  return exists(join(dir, UTILITY)) ? dir : null;
}

let cachedDir: string | undefined;

/**
 * Directory of the core to run (T-100). Prefers the core of the Studio's own checkout: a worktree
 * has no `node_modules`, so package resolution would walk up to the main checkout and load its
 * (older) core. Falls back to normal package resolution, with a warning.
 */
export function coreDir(): string {
  if (cachedDir) return cachedDir;
  const own = pickCoreDir(ownCheckoutRoot());
  if (own) return (cachedDir = own);
  const viaPackage = resolve(createRequire(import.meta.url).resolve("@silence/core/host/utility"), "../../..");
  console.warn(`[core] no built core in this checkout; using ${viaPackage}`);
  return (cachedDir = viaPackage);
}

/** Path of the built utility entry (`packages/core/dist/host/utility.js`). */
export function coreEntry(): string {
  return join(coreDir(), UTILITY);
}

/**
 * The core data dir this Studio's core will use, and the default one (T-212). Read from the built
 * core's `sessions/personal.js` (Node built-ins only, so cheap before the window exists): one source
 * for the path. The core gets `process.env` (plus `SILENCE_REMOTE_WEB`), so it sees the same dir.
 */
export async function loadCoreDataDirs(): Promise<{ dataDir: string; defaultDir: string }> {
  const url = pathToFileURL(join(coreDir(), "dist", "sessions", "personal.js")).href;
  const { coreDataDir } = (await import(/* @vite-ignore */ url)) as { coreDataDir: (env?: NodeJS.ProcessEnv) => string };
  const { SILENCE_CORE_DATA: _, ...withoutOverride } = process.env;
  return { dataDir: coreDataDir(process.env), defaultDir: coreDataDir(withoutOverride) };
}

/** `apps/studio/out/remote`: the phone web app (`pnpm --filter @silence/studio build:remote`). */
export function remoteWebDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../remote");
}

/** URL of the core's main module, from the same directory as `coreEntry()`. */
export function coreModuleUrl(): string {
  return pathToFileURL(join(coreDir(), "dist", "index.js")).href;
}

/**
 * Fork the core and connect one client port. Resolves once the core answered `core.ping`.
 * `onExit` fires if the core process ends on its own (not after `stop`). A failed start kills the process.
 */
export async function startCore(onExit: (code: number) => void): Promise<CoreHandle> {
  const entry = coreEntry();
  console.log(`[core] ${entry}`);
  // Same core as the forked process, so the RPC framing on both ends always matches.
  const { RpcClient, portTransport } = (await import(/* @vite-ignore */ coreModuleUrl())) as typeof import("@silence/core");
  // The phone web app the core serves on its remote port (T-015.2): built next to this bundle (`out/remote`).
  const env = { ...process.env, SILENCE_REMOTE_WEB: remoteWebDir() };
  const proc: UtilityProcess = utilityProcess.fork(entry, [], { serviceName: "5ilence core", stdio: "inherit", env });
  let stopping = false;
  /** Quitting: the core said it is done. Its `exit` can come seconds later on a busy Windows (T-335). */
  let onStopped = () => {};
  // What the core waits for when Studio quits, so the log of a slow quit names the slow part.
  proc.on("message", (m: { type?: string; done?: boolean; ms?: number; parts?: string }) => {
    if (m?.type !== "stopping") return;
    console.log(`[core] ${m.done ? "shutdown took" : "still shutting down after"} ${m.ms} ms: ${m.parts}`);
    if (m.done) onStopped();
  });
  /** Calls still waiting for an answer: rejected the moment the process ends (T-155), whatever the port does. */
  const pending = new Set<(err: Error) => void>();
  proc.on("exit", (code) => {
    const err = new Error(`${CORE_STOPPED} (exit code ${code})`);
    for (const reject of pending) reject(err);
    pending.clear();
    if (!stopping) onExit(code);
  });

  // Saved accounts' key (T-227): before `connect`, so it is set before the first call. A failure only
  // leaves saved accounts unavailable.
  const key = await loadCoreDataDirs()
    .then(({ dataDir }) => accountsKey(dataDir, safeStorage))
    .catch((e: unknown) => {
      console.error("[core] accounts key:", e instanceof Error ? e.message : String(e));
      return null;
    });
  if (key) proc.postMessage({ type: "vault-key", key });
  const { port1, port2 } = new MessageChannelMain();
  proc.postMessage({ type: "connect" }, [port2]);
  const client = new RpcClient(portTransport(port1 as unknown as PortLike));
  const call = <T>(method: string, params?: unknown) =>
    new Promise<T>((resolve, reject) => {
      pending.add(reject);
      client.call<T>(method, params).then(resolve, reject).finally(() => pending.delete(reject));
    });
  const resetKey = async () => {
    const { dataDir } = await loadCoreDataDirs();
    proc.postMessage({ type: "vault-key", key: await newKey(dataDir, safeStorage) });
    // Not on the port of the calls, so one sent now could be there first.
    for (let i = 0; i < 50; i++) {
      if ((await call<{ available?: boolean }>("accounts.list")).available) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("the core did not take the new key: restart Studio");
  };
  const quit = () =>
    new Promise<void>((resolve) => {
      stopping = true;
      proc.once("exit", () => resolve());
      onStopped = resolve;
      proc.postMessage({ type: "shutdown" });
    });
  const stop = () => {
    stopping = true;
    port1.close();
    proc.kill();
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const pong = await Promise.race([
      call<string>("core.ping"),
      new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("core did not answer core.ping within 10s")), 10_000))),
    ]);
    if (pong !== "pong") throw new Error(`unexpected core.ping answer: ${String(pong)}`);
  } catch (err) {
    // A core that did not come up must not linger: a restart would start a second one (T-155).
    stop();
    throw err;
  } finally {
    clearTimeout(timer);
  }

  return { client, call, quit, resetKey, stop };
}
