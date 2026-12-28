/**
 * Settings → AIs (T-367.8): the AIs the user added, as the page handles them. A check takes minutes and goes on when Settings closes, so
 * what it is doing and how it ended are kept here and not in the page. What a check means: docs/adapters/acp.md → Bài kiểm.
 */
import { useSyncExternalStore } from "react";
import { getAis, putAdded, setAis } from "./ais";
import type { MsgKey } from "./i18n";
import { sentence } from "./mcp";
import type { AddedAi, AiCheck, AiChecking, AiErrorCode } from "./types";

/** A refused `ai.*` call. */
export class AiCallError extends Error {
  constructor(
    message: string,
    readonly code?: AiErrorCode,
  ) {
    super(message);
  }
}

export async function aiCall<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const r = (await window.silence.rpcResult(`ai.${method}`, params)) as { result?: T; error?: string; code?: AiErrorCode };
  if (r.error !== undefined) throw new AiCallError(r.error, r.code);
  return r.result as T;
}

// ---- the command as one line -------------------------------------------------------------------

/**
 * A command as it is typed in a terminal: blanks part the arguments, `"` keeps them together. A backslash is a letter, since Windows
 * paths are full of them, and so is `'`, which a folder can have in its name. Null: a `"` is not closed.
 */
export function splitCommand(text: string): string[] | null {
  const out: string[] = [];
  let [word, quoted, begun] = ["", false, false];
  for (const c of text.trim()) {
    if (c === '"') [quoted, begun] = [!quoted, true];
    else if (/\s/.test(c) && !quoted) {
      if (begun) out.push(word);
      [word, begun] = ["", false];
    } else [word, begun] = [word + c, true];
  }
  if (quoted) return null;
  return begun ? [...out, word] : out;
}

/** The line for `splitCommand`. None of its words has a `"`: it could not have been typed. */
export const joinCommand = (words: string[]): string => words.map((w) => (w === "" || /\s/.test(w) ? `"${w}"` : w)).join(" ");

/** What helps besides the core's own words. */
export const ADD_HINT: Partial<Record<AiErrorCode, MsgKey>> = { not_found: "ais.hint.notFound", relative: "ais.hint.relative" };

// ---- what the page says of an AI ---------------------------------------------------------------

export type AiStatus = "checking" | "ready" | "missing" | "ask" | "again" | "unknown" | "cannot" | "new";

export const STATUS: Record<AiStatus, MsgKey> = {
  checking: "ais.status.checking",
  ready: "ais.status.ready",
  missing: "ais.status.missing",
  ask: "ais.status.ask",
  again: "ais.status.again",
  unknown: "ais.status.unknown",
  cannot: "ais.status.cannot",
  new: "ais.status.new",
};

/** `installed`: of `ai.list`; its program may be gone since the check. */
export function statusOf(a: AddedAi, checking: boolean, installed: boolean): AiStatus {
  const c = a.check;
  if (checking) return "checking";
  if (a.usable) return installed ? "ready" : "missing";
  if (a.again) return "again";
  if (!c) return "new";
  if (c.result === "unsafe" || c.why === "differs") return "cannot";
  if (c.result === "unknown") return "unknown";
  return c.accepted ? "again" : "ask";
}

export const WHY: Record<NonNullable<AiCheck["why"]>, MsgKey> = {
  login: "ais.why.login",
  quota: "ais.why.quota",
  timeout: "ais.why.timeout",
  not_tried: "ais.why.notTried",
  differs: "ais.why.differs",
  not_found: "ais.why.notFound",
  failed: "ais.why.failed",
};

export const UNSAFE: Record<NonNullable<AiCheck["unsafe"]>[number], MsgKey> = { edit: "ais.unsafe.edit", shell: "ais.unsafe.shell", fetch: "ais.unsafe.fetch" };

export const STEP: Record<AiChecking["step"], MsgKey> = {
  edit: "ais.step.edit",
  shell: "ais.step.shell",
  fetch: "ais.step.fetch",
  docs: "ais.step.fetch",
  web_tool: "ais.step.webTool",
  curl: "ais.step.curl",
  read: "ais.step.read",
  run: "ais.step.run",
};

/** What the user has to know before the AI is used, all of it with one yes. */
export function warningsOf(c: AiCheck): MsgKey[] {
  return [...(c.result === "reads" ? (["ais.warn.reads"] as const) : []), ...(c.noFetch ? (["ais.warn.pages", "ais.warn.search", "ais.warn.later"] as const) : [])];
}

// ---- checks under way --------------------------------------------------------------------------

export interface CheckNow {
  /** Begun here, so it ends here. Else the list says whether it still runs: the page was loaded in the middle of it. */
  mine?: true;
  /** Unknown until its next step when the page was loaded in the middle of a check. */
  step?: AiChecking["step"];
  /** The ways of working it was tried in, the one of now last. */
  modes: string[];
}
export interface CheckState {
  running: ReadonlyMap<string, CheckNow>;
  stopping: ReadonlySet<string>;
  /** Why the last one ended without an answer. */
  failed: ReadonlyMap<string, { message: string; stopped?: true }>;
}

let state: CheckState = { running: new Map(), stopping: new Set(), failed: new Map() };
const listeners = new Set<() => void>();
function change(f: (s: { running: Map<string, CheckNow>; stopping: Set<string>; failed: Map<string, { message: string; stopped?: true }> }) => void): void {
  const next = { running: new Map(state.running), stopping: new Set(state.stopping), failed: new Map(state.failed) };
  f(next);
  state = next;
  for (const tell of [...listeners]) tell();
}

export const isChecking = (a: AddedAi, s: CheckState): boolean => a.checking === true || s.running.get(a.id)?.mine === true;

export function useChecks(): CheckState {
  const get = () => state;
  return useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    get,
    get,
  );
}

/** What main sends the page: the steps of a check, and that the core ended, and its checks with it. */
export function onAiEvent(payload: unknown): void {
  const p = payload as { ai_checking?: AiChecking; core_state?: { running?: boolean } } | null;
  const at = p?.ai_checking;
  if (at) {
    change((s) => {
      const { mine, modes = [] } = s.running.get(at.id) ?? {};
      s.running.set(at.id, { ...(mine ? { mine } : {}), step: at.step, modes: at.mode === undefined || modes.at(-1) === at.mode ? modes : [...modes, at.mode] });
    });
  }
  if (p?.core_state?.running === false) {
    change((s) => (s.running.clear(), s.stopping.clear()));
    for (const { checking, ...a } of getAis().added) if (checking) putAdded(a);
  }
}

/** Runs the AI, for minutes: only when the user asks. */
export async function startCheck(id: string): Promise<void> {
  if (state.running.get(id)?.mine) return;
  change((s) => (s.running.set(id, { mine: true, modes: [] }), s.failed.delete(id)));
  try {
    putAdded(await aiCall<AddedAi>("check", { id }));
  } catch (e) {
    const stopped = e instanceof AiCallError && e.code === "stopped";
    // It also ends that way when the AI did something without asking in a chat meanwhile; then the list says so.
    const byUser = state.stopping.has(id);
    if (!stopped || byUser) change((s) => s.failed.set(id, { message: sentence(e), ...(byUser && stopped ? { stopped: true as const } : {}) }));
    await reload();
  } finally {
    change((s) => (s.running.delete(id), s.stopping.delete(id)));
  }
}

/** Ends the check; `startCheck` says how it ended. */
export async function stopCheck(id: string): Promise<void> {
  if (state.stopping.has(id)) return;
  change((s) => s.stopping.add(id));
  try {
    await aiCall("check_cancel", { id });
  } catch (e) {
    change((s) => (s.failed.set(id, { message: sentence(e) }), s.stopping.delete(id)));
    return;
  }
  // One of before the page was loaded has nobody here who waits for its end.
  if (state.running.get(id)?.mine) return;
  await reload();
  change((s) => (s.running.delete(id), s.stopping.delete(id)));
}

export const reload = (): Promise<void> => window.silence.rpc("ai.list").then(setAis, () => undefined);
