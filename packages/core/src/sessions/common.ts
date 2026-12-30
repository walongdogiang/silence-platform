// Small helpers that both the session manager and the parts moved out of it need at run time.
import { ErrorCodes, RpcFailure } from "../api/jsonrpc.js";

/** What `p` gives, or undefined when it fails or takes longer than `ms`. */
export async function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), ms)));
  try {
    return await Promise.race([p, late]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** Why a tool call after Stop is refused (the agent reads it, T-110). */
export const STOPPED_REASON = "the user stopped the turn. Do not continue.";

/** For a CLI that is to end. */
export const CLOSE_MS = 5_000;

export function str(v: unknown): string | undefined {
  return typeof v === "string" && v ? v : undefined;
}

/** An error's message only (no stack, no env), one line, cut to 300 characters: safe to put in a log (T-141). */
export function whyFailed(e: unknown): string {
  const msg = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").trim();
  return msg.length > 300 ? `${msg.slice(0, 300)}…` : msg;
}

export function obj(params: unknown): Record<string, unknown> {
  if (typeof params !== "object" || params === null) throw new RpcFailure(ErrorCodes.InvalidParams, "params must be an object");
  return params as Record<string, unknown>;
}
