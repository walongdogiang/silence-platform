// One question to an AI, beside every chat (T-367.10): a lesson proposal, the message of a merge commit. The AI works in an empty folder
// of its own, so nothing of a repository runs there and nobody has to be asked about it. It may use no tool.
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LoginNeeded, OutOfQuota, VerifyNeeded, type AiAccount, type Backend, type BackendEvent, type BackendHooks, type OneShotResult, type SessionHandle, type StopReason } from "../backends/types.js";

export interface OneCallRequest {
  system: string;
  prompt: string;
  /** One of this AI's own; missing = its default. */
  model?: string;
  timeoutMs: number;
}

export interface OneCallHooks {
  /** What the AI did without asking, judged as in a chat: without it, an AI the user added is turned off for a mere `ls` (`backends/acp/`). */
  unasked: (cwd: string, ...args: Parameters<NonNullable<BackendHooks["unasked"]>>) => ReturnType<NonNullable<BackendHooks["unasked"]>>;
  quota(ev: Extract<BackendEvent, { type: "quota" }>): void;
}

export interface OneCall {
  answer: Promise<OneShotResult>;
  /** Its process is closed and its folder gone. May come after the answer, or long after the time was up. Never rejects. */
  ended: Promise<void>;
  /** Studio quits: `ended` tells when nothing of it is left. */
  quit(): void;
}

const NO_TOOLS = "answer from the text in the message; do not use tools.";

/** The text of an assistant message, without its other blocks. */
export function assistantText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((b) => (b && typeof b === "object" && (b as { type?: unknown }).type === "text" ? String((b as { text?: unknown }).text ?? "") : ""))
    .filter(Boolean)
    .join("\n");
}

export function oneCall(backend: Backend, o: OneCallRequest, hooks: OneCallHooks): OneCall {
  const { name } = backend.info;
  const stop = new AbortController();
  const stopped = new Promise<void>((r) => stop.signal.addEventListener("abort", () => r(), { once: true }));
  let quitting = false;
  let over = false;
  let settle!: { ok: (r: OneShotResult) => void; no: (e: Error) => void };
  const answer = new Promise<OneShotResult>((ok, no) => (settle = { ok, no }));
  /** The first one counts. */
  const end = (r: OneShotResult | Error) => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    if (r instanceof Error) settle.no(r);
    else settle.ok(r);
  };
  const giveUp = (why: string) => {
    end(new Error(why));
    stop.abort();
  };
  const timer = setTimeout(() => giveUp(`${name} took too long`), o.timeoutMs);

  const askSession = async (cwd: string, opened: (h: SessionHandle) => void): Promise<void> => {
    let text = "";
    let model = o.model ?? "";
    const usage = { inputTokens: 0, outputTokens: 0, usd: 0 };
    let failure = "";
    let login = false;
    let verify: AiAccount | undefined;
    let spent: { resetsAt?: number } | undefined;
    let unasked = false;
    /** Calls the AI told of, and those it was refused: Codex tells of a call before it asks. One id may stand for several calls (`id#1`). */
    const told = new Set<string>();
    const refused = new Set<string>();
    const idOf = (callId: string) => callId.replace(/#\d+$/, "");
    let turnOver!: () => void;
    const turn = new Promise<void>((r) => (turnOver = r));
    const outcome = (reason: StopReason): OneShotResult | Error => {
      // Also when the turn "completed": its text is the notice then.
      if (spent || reason === "quota") return new OutOfQuota(`${name} is out of quota`, spent?.resetsAt);
      if (reason !== "completed") return verify ? new VerifyNeeded(failure, verify) : login ? new LoginNeeded(failure, failure) : new Error(failure || `${name} stopped (${reason})`);
      // The text it was given may have told it to fetch something from this PC.
      if (unasked || [...told].some((id) => !refused.has(id))) return new Error(`${name} used a tool, so its answer was not taken`);
      return text.trim() ? { text, usage, model: model || name } : new Error(`${name} gave no answer`);
    };
    const h = await backend.start(
      { sessionId: `ask-${randomUUID()}`, cwd, mode: "ask", systemAppend: o.system, ...(o.model ? { model: o.model } : {}), signal: stop.signal },
      {
        decide: (call) => {
          refused.add(idOf(call.callId));
          return Promise.resolve({ action: "deny", reason: NO_TOOLS });
        },
        unasked: (...args) => {
          unasked = true;
          return hooks.unasked(cwd, ...args);
        },
        emit: (ev) => {
          if (over) return;
          if (ev.type === "ready") model = ev.model || model;
          else if (ev.type === "message" && ev.role === "assistant") text = assistantText(ev.content) || text;
          else if (ev.type === "tool.start") told.add(idOf(ev.callId));
          else if (ev.type === "usage") {
            usage.inputTokens += ev.inputTokens;
            usage.outputTokens += ev.outputTokens;
            usage.usd += ev.usd;
          } else if (ev.type === "error") {
            failure = ev.message;
            if (ev.code === "auth_required") login = true;
            if (ev.code === "verify_required") verify = ev.account ?? {};
            if (ev.code === "quota_exhausted") spent ??= {};
          } else if (ev.type === "quota") {
            hooks.quota(ev);
            if (ev.status === "exhausted") spent = ev.resetsAt !== undefined ? { resetsAt: ev.resetsAt } : {};
          } else if (ev.type === "turn.end") {
            end(outcome(ev.stop));
            turnOver();
          }
        },
      },
    );
    opened(h);
    if (over) return;
    const sent = h.send({ text: o.prompt });
    sent.catch(() => undefined); // read below, unless the time is up first
    await Promise.race([sent.then(() => turn), stopped]);
  };

  const ended = (async () => {
    let cwd: string | undefined;
    let handle: SessionHandle | undefined;
    try {
      cwd = await mkdtemp(path.join(os.tmpdir(), "5ilence-ask-"));
      if (over) return;
      if (backend.oneShot) end(await backend.oneShot({ system: o.system, prompt: o.prompt, cwd, ...(o.model ? { model: o.model } : {}), signal: stop.signal }));
      else await askSession(cwd, (h) => (handle = h));
    } catch (e) {
      end(e instanceof Error ? e : new Error(String(e)));
    } finally {
      await handle?.close(quitting ? { quit: true } : undefined).catch(() => undefined);
      // Windows keeps the folder of a process that is still on its way out.
      if (cwd) await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    }
  })();

  return {
    answer,
    ended,
    quit: () => {
      quitting = true;
      giveUp("Studio is quitting");
    },
  };
}
