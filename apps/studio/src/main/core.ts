// Start the TS harness core (packages/core, ADR 0004) in an Electron utility process and talk to it
// over a MessagePort. The only backend of the Studio since T-034 (the Rust Engine is gone).
import { MessageChannelMain, utilityProcess, type UtilityProcess } from "electron";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { PortLike, RpcClient } from "@silence/core";

export interface CoreHandle {
  client: RpcClient;
  stop(): void;
}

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

/** URL of the core's main module, from the same directory as `coreEntry()`. */
export function coreModuleUrl(): string {
  return pathToFileURL(join(coreDir(), "dist", "index.js")).href;
}

/**
 * Fork the core and connect one client port. Resolves once the core answered `core.ping`.
 * `onExit` fires if the core process ends on its own (not after `stop`).
 */
export async function startCore(onExit: (code: number) => void): Promise<CoreHandle> {
  const entry = coreEntry();
  console.log(`[core] ${entry}`);
  // Same core as the forked process, so the RPC framing on both ends always matches.
  const { RpcClient, portTransport } = (await import(/* @vite-ignore */ coreModuleUrl())) as typeof import("@silence/core");
  const proc: UtilityProcess = utilityProcess.fork(entry, [], { serviceName: "5ilence core", stdio: "inherit" });
  let stopping = false;
  proc.on("exit", (code) => {
    if (!stopping) onExit(code);
  });

  const { port1, port2 } = new MessageChannelMain();
  proc.postMessage({ type: "connect" }, [port2]);
  const client = new RpcClient(portTransport(port1 as unknown as PortLike));

  const pong = await Promise.race([
    client.call<string>("core.ping"),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("core did not answer core.ping within 10s")), 10_000)),
  ]);
  if (pong !== "pong") throw new Error(`unexpected core.ping answer: ${String(pong)}`);

  return {
    client,
    stop: () => {
      stopping = true;
      port1.close();
      proc.kill();
    },
  };
}
