// What the phone gets of a chat (T-327.1), like `jobs/phone.ts` for away jobs: chosen fields only, so that a new kind of event
// or a new field does not go out by itself, and every text masked. Studio gets the events as they are.
import { ErrorCodes, RpcFailure } from "../api/jsonrpc.js";
import { phoneText } from "../jobs/phone.js";
import { PHONE_FILES } from "../jobs/publish.js";
import { watchReason } from "../jobs/watch.js";
import type { PrInfo } from "../github/prs.js";
import { STEPS_TOOL } from "../steps/steps.js";
import type { StepsView } from "../steps/track.js";
import type { ChatRecord, TurnFile } from "../store/chatLog.js";
import type { ShownLimitWait } from "./limitWaits.js";
import { REPO_CONFIG_REVIEW, type ClientEvent, type SessionManager } from "./manager.js";

type Permission = Extract<ClientEvent, { type: "permission" }>;
type Question = Extract<ClientEvent, { type: "question" }>;

/** What a tool is about, in the words of any CLI; the rest of its input (file contents, patches) stays here. */
const INPUT = ["command", "file_path", "path", "pattern", "url", "query", "description"] as const;

function phoneInput(input: unknown): Record<string, string> {
  if (!input || typeof input !== "object") return {};
  const from = input as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const k of INPUT) {
    const v = from[k];
    // Codex gives a command as its words.
    const text = typeof v === "string" ? v : k === "command" && Array.isArray(v) ? v.join(" ") : "";
    if (text) out[k] = phoneText(text);
  }
  return out;
}

function phoneCard(ev: Permission): PhoneEvent {
  const risk = ev.risk as { level?: string; impact?: object; codes?: string[] } | undefined; // the manager adds more than the type says
  return {
    type: "permission",
    request_id: ev.request_id,
    name: ev.name,
    // The core's own words for what the call does: every CLI names its input another way.
    input: ev.phone ? Object.fromEntries(Object.entries(ev.phone.input).map(([k, v]) => [k, phoneText(v)])) : phoneInput(ev.input),
    ...(ev.phone?.folder ? { folder: phoneText(ev.phone.folder) } : {}),
    computer: ev.phone ? ev.phone.computer : "tool",
    reason: phoneText(ev.reason),
    ...(risk ? { risk: { ...(risk.level ? { level: risk.level } : {}), ...(risk.impact ? { impact: risk.impact } : {}), ...(risk.codes?.[0] ? { code: risk.codes[0] } : {}) } } : {}),
    ...(ev.edit_path ? { edit_path: phoneText(ev.edit_path) } : {}),
    // Masked where it is made, with the whole file at hand (`permissions/phoneChange.ts`).
    ...(ev.phone?.change ? { change: ev.phone.change } : {}),
  };
}

/**
 * An answer names the question and the option by their text, so a masked one cannot be answered from the phone: `locked`.
 */
function phoneQuestion(ev: Question): PhoneEvent {
  let locked = false;
  const kept = (text: string) => {
    const out = phoneText(text);
    if (out !== text) locked = true;
    return out;
  };
  const questions = ev.questions.map((q) => ({
    ...q,
    question: kept(q.question),
    header: phoneText(q.header),
    options: q.options.map((o) => ({ ...o, label: kept(o.label), description: phoneText(o.description) })),
  }));
  return { type: "question", request_id: ev.request_id, questions, ...(locked ? { locked } : {}) };
}

/** An event as the phone gets it: a plain object, `packages/protocol` has the kinds. */
export type PhoneEvent = { type: string; [k: string]: unknown };

/** The list masked, with the time of each step; what was done in it stays on the computer. */
function phoneSteps({ steps, current, intro, work }: StepsView): Pick<StepsView, "steps" | "current" | "intro"> & { work: Array<{ ms: number; since?: number } | null> } {
  return {
    steps: steps.map(phoneText),
    current,
    ...(intro ? { intro: phoneText(intro) } : {}),
    work: work.map((w) => w && { ms: w.ms, ...(w.since === undefined ? {} : { since: w.since }) }),
  };
}

const phoneWait = (w: ShownLimitWait): ShownLimitWait => ({ ...w, ...(w.why ? { why: phoneText(w.why) } : {}) });

/** One event for the phone, or null: it has no use for it. Text that streams goes through `PhoneStream`. */
export function phoneEvent(ev: ClientEvent): PhoneEvent | null {
  switch (ev.type) {
    case "permission":
      return phoneCard(ev);
    case "question":
      return phoneQuestion(ev);
    case "tool_start":
      return { type: ev.type, call_id: ev.call_id, name: ev.name, input: phoneInput(ev.input) };
    case "tool_end":
      return { type: ev.type, call_id: ev.call_id, name: ev.name, ok: ev.ok, output: "" };
    case "user_prompt":
      return { ...ev, text: phoneText(ev.text) };
    case "waiting":
      return { type: ev.type, messages: ev.messages.map((m) => ({ ...m, text: phoneText(m.text) })) };
    case "limit_wait":
      return { type: ev.type, wait: ev.wait && phoneWait(ev.wait) };
    case "error": {
      const { code, retryable, detail, cli, account } = ev.error ?? {};
      return { type: ev.type, message: phoneText(ev.message), ...(ev.error ? { error: { code, retryable, detail: phoneText(detail ?? ""), ...(cli ? { cli } : {}), ...(account ? { account } : {}) } } : {}) };
    }
    case "steps":
      return { type: ev.type, ...phoneSteps(ev) };
    case "trace":
      return ev.event === "queued" || ev.event === "dequeued" ? { type: ev.type, event: ev.event, detail: {} } : null;
    case "permission_expired":
    case "question_resolved":
    case "next_turn":
    case "retrying":
    case "done":
      return ev;
    default:
      return null;
  }
}

/** Events that end the text before them. Others, also the cards of a side AI, may come while a word is still being written. */
const ENDS_TEXT: ReadonlySet<ClientEvent["type"]> = new Set(["tool_start", "user_prompt", "error", "done"]);
/** A line whose value may stand on the next one: `token:`, `"password" =`, `Authorization: Bearer`. */
const HANGS = /(?:[:=]|\b(?:bearer|basic)|(?:pass(?:word|wd|phrase)?|pwd|secret|token|key|credentials?|authorization))["'`*)\]>\\]*\s*$/i;
const PEM_BEGIN = "-----BEGIN";
const PEM_END = /-----END[^\n]*\n/g;

/** Length of the start of `text` that can be masked by itself: whole lines, but not a name without its value or half a key. */
export function maskableLength(text: string): number {
  let end = text.lastIndexOf("\n") + 1;
  const begin = text.lastIndexOf(PEM_BEGIN);
  if (begin >= 0) {
    PEM_END.lastIndex = begin;
    if (!PEM_END.test(text)) end = text.lastIndexOf("\n", begin) + 1;
  }
  while (end > 0) {
    const done = text.slice(0, end).trimEnd();
    const line = done.lastIndexOf("\n") + 1;
    if (!HANGS.test(done.slice(line))) return end;
    end = line;
  }
  return 0;
}

/**
 * The events of one chat for the phone. An AI's answer comes in pieces of a few letters, and a secret cut in two fits no
 * pattern: the pieces are gathered and go out in whole lines.
 */
export class PhoneStream {
  private text = "";
  private thinking = false;
  /** Text went by since the last event that ends it; `gap`: the AI changed its list of steps after it (T-348). */
  private said = false;
  private gap = false;

  /** What goes to the phone for `ev`, in order. Not `wanted` (no phone there): nothing is masked, only the place kept. */
  push(ev: ClientEvent, wanted = true): PhoneEvent[] {
    if (ev.type === "token") {
      this.thinking = false;
      this.text += this.gap ? `\n\n${ev.text}` : ev.text;
      this.said = true;
      this.gap = false;
      return ev.text.includes("\n") ? this.take(maskableLength(this.text), wanted) : [];
    }
    if (ev.type === "thinking") {
      // Only that it thinks, and once.
      const first = !this.thinking;
      this.thinking = true;
      return first && wanted ? [{ type: "thinking", text: "" }] : [];
    }
    // New times only (`clock`) come with a card, so also in the middle of a line: they go on below, like the card.
    if ((ev.type === "steps" && !ev.clock) || (ev.type === "tool_end" && ev.name === STEPS_TOOL)) {
      this.thinking = false;
      this.gap = this.said;
      return [...this.end(wanted), ...(ev.type === "steps" && wanted ? [phoneEvent(ev)!] : [])];
    }
    const out: PhoneEvent[] = [];
    if (ENDS_TEXT.has(ev.type)) {
      this.thinking = this.said = this.gap = false;
      out.push(...this.end(wanted));
    }
    const one = wanted ? phoneEvent(ev) : null;
    if (one) out.push(one);
    return out;
  }

  /** The AI's message is complete: what is left of it. */
  end(wanted = true): PhoneEvent[] {
    return this.take(this.text.length, wanted);
  }

  private take(n: number, wanted: boolean): PhoneEvent[] {
    if (!n) return [];
    const ready = this.text.slice(0, n);
    this.text = this.text.slice(n);
    return wanted ? [{ type: "token", text: phoneText(ready) }] : [];
  }
}

/** A refused call, for the phone: the words masked, and of the details the code only (they may hold the repo's config). */
export function phoneFailure(e: unknown): RpcFailure {
  const text = phoneText(e instanceof Error ? e.message : String(e));
  if (!(e instanceof RpcFailure)) return new RpcFailure(ErrorCodes.Internal, text);
  const code = e.code === REPO_CONFIG_REVIEW ? "config_unapproved" : (e.data as { code?: unknown } | undefined)?.code;
  return new RpcFailure(e.code, text, typeof code === "string" ? { code } : undefined);
}

/**
 * Why a file of a turn is worth a look, told by its name and what became of it (T-327.7): it runs by itself or leads elsewhere, it says
 * what is installed, a test was changed or taken away, the file is gone.
 */
export type LookWhy = "runs" | "packages" | "tests" | "deleted";
export function lookWhy(f: Pick<TurnFile, "path" | "change" | "kind">): LookWhy | undefined {
  const why = watchReason(f);
  if (why === "runs" || why === "link") return "runs";
  if (why === "packages") return why;
  if (why === "tests" && f.change !== "added") return why;
  return f.change === "deleted" ? "deleted" : undefined;
}

/** What a turn changed: the first files (their place is the `index` of `session.turn_diff`), and the sums of all. */
function phoneFiles(files: TurnFile[]): Record<string, unknown> {
  const look: Partial<Record<LookWhy, number>> = {};
  for (const f of files) {
    const why = lookWhy(f);
    if (why) look[why] = (look[why] ?? 0) + 1;
  }
  const sum = (k: "added" | "removed") => files.reduce((n, f) => n + (f[k] ?? 0), 0);
  return {
    files: files.slice(0, PHONE_FILES).map((f) => {
      const why = lookWhy(f);
      return { path: phoneText(f.path), change: f.change, ...(f.added !== undefined ? { added: f.added, removed: f.removed ?? 0 } : {}), ...(f.kind ? { kind: f.kind } : {}), ...(why ? { why } : {}) };
    }),
    total: files.length,
    ...(files.every((f) => f.added !== undefined) ? { added: sum("added"), removed: sum("removed") } : {}),
    ...(Object.keys(look).length ? { look } : {}),
  };
}

/** Records of `session.history`: the texts were masked for the log, which keeps what may be code. */
export function phoneRecord(r: ChatRecord): Record<string, unknown> | null {
  const at = { v: r.v, seq: r.seq, ts: r.ts };
  switch (r.type) {
    case "user":
      return { ...at, type: r.type, turn: r.turn, text: phoneText(r.text), ...(r.cli ? { cli: r.cli } : {}), ...(r.model ? { model: r.model } : {}), ...(r.effort ? { effort: r.effort } : {}), ...(r.images ? { images: r.images } : {}), ...(r.request ? { request: r.request } : {}) };
    case "assistant":
      return { ...at, type: r.type, turn: r.turn, cli: r.cli, text: phoneText(r.text) };
    case "tool":
      return { ...at, type: r.type, turn: r.turn, cli: r.cli, name: r.name, summary: phoneText(r.summary), ok: r.ok };
    case "turn_files":
      return r.files.length ? { ...at, type: r.type, turn: r.turn, ...phoneFiles(r.files) } : null;
    case "turn_end":
      // The words of `replies` hold nothing that would be masked (`checkReplies`).
      return { ...at, type: r.type, turn: r.turn, stop: r.stop, ...(r.replies ? { replies: r.replies } : {}) };
    default:
      return null;
  }
}

/** `session.history` for the phone. */
export function phoneHistory({ records, running, questions, permissions, next, cache, opens_as, waiting, limit_wait, steps, cut }: Awaited<ReturnType<SessionManager["history"]>>) {
  return {
    records: records.map(phoneRecord).filter((r) => r !== null),
    running,
    questions: questions.map((q) => phoneQuestion({ type: "question", ...q })),
    permissions: permissions.map(phoneCard),
    next,
    waiting: waiting.map((m) => ({ ...m, text: phoneText(m.text) })),
    ...(limit_wait ? { limit_wait: phoneWait(limit_wait) } : {}),
    ...(cache ? { cache } : {}),
    ...(opens_as ? { opens_as } : {}),
    ...(cut ? { cut } : {}),
    ...(steps ? { steps: phoneSteps(steps) } : {}),
  };
}

/** `session.states` for the phone. */
export function phoneStates({ chats, cards }: ReturnType<SessionManager["states"]>) {
  return { chats: chats.map((c) => (c.steps ? { ...c, steps: { ...c.steps, text: phoneText(c.steps.text) } } : c)), cards: cards.map(({ session_id, event }) => ({ session_id, event: phoneEvent(event) })) };
}

/** `needs_you`: a permission card, a question or a plan waits for an answer. */
export type ChatNow = "needs_you" | "running" | "queued" | "idle";

/** A row of `session.list` for the phone. The folder's name only: its path names the user. */
export function phoneChat(row: Record<string, unknown>, now: ChatNow, prs: PrInfo[], unsent = 0): Record<string, unknown> {
  const text = (k: string) => phoneText(typeof row[k] === "string" ? (row[k] as string) : "");
  return {
    session_id: row.session_id,
    title: text("title"),
    ...(row.first_message !== undefined ? { first_message: row.first_message } : {}),
    workspace: text("project").split(/[\\/]/).filter(Boolean).at(-1) ?? "",
    backend: row.backend,
    updated_at: row.updated_at,
    archived: row.archived,
    live: row.live,
    state: now,
    ...(row.ended ? { ended: row.ended } : {}),
    ...(unsent ? { unsent } : {}),
    ...(row.limit_wait ? { limit_wait: row.limit_wait } : {}),
    // Names GitHub gave, and the link must work: not masked, like the link of an away job's pull request.
    prs: prs.filter((p) => p.sessions.includes(String(row.session_id))).map(({ url, number, state, draft, checks }) => ({ url, number, state, draft, checks })),
  };
}
