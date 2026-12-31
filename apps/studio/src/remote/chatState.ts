// What the phone shows for one chat (T-015.2). The history (`session.history`) is the source of truth: it is
// fetched when the phone attaches, after every `done`, and after a reconnect. Live events only draw the turn
// that runs now (`chat.jsonl` gets the answer when the turn ends).
import { formatAgo } from "../renderer/components/MessageTime";
import { aiName } from "../renderer/ais";
import { RETRY_LABEL, type Retry } from "../renderer/runStatus";
import type { CacheState, ErrorInfo, LimitWait, Question, ReplyOffer } from "../renderer/types";
import { type Key, studioT, t } from "./i18n";
import { TEXT } from "./text";

/** Row of `session.list` (`PhoneChat` of `packages/protocol`). `first_message`: only when it has no title. */
export type ChatItem = {
  session_id: string;
  title: string;
  first_message?: string;
  workspace: string;
  live: boolean;
  archived: boolean;
  updated_at: string;
  state?: "needs_you" | "running" | "queued" | "idle";
  ended?: { at: string; outcome: "done" | "stopped" | "failed"; cut?: true };
  /** Messages from here that did not go out, for another reason than Stop (T-327.6). */
  unsent?: number;
  /** It stopped at the usage limit of its AI (T-415.1). */
  limit_wait?: LimitWait;
  prs?: Array<{ url: string; number: number; state: "open" | "merged" | "closed"; draft: boolean; checks: "pass" | "fail" | "pending" | "none" }>;
};

/** What a chat goes by, or null: nothing in it tells it from another one. */
export const chatName = (c: ChatItem): string | null => c.title || c.first_message || null;

export const updatedAgo = (c: ChatItem, now: number): string => formatAgo(Date.parse(c.updated_at), now, t("locale"), studioT);

/** Studio's names of the permission modes, which are English. */
export const modeName = (mode: string): string => (Object.hasOwn(TEXT, `mode.${mode}`) ? t(`mode.${mode}` as Key) : mode);

/** What a message sent from here runs on: Studio's choice for the chat. No `model` = the default one of that AI. */
export interface NextTurn {
  cli: string;
  model?: string;
  effort?: string;
}

/** "Claude · Opus · High". Claude's short names get a capital; other ids stay as they are. */
export function nextLabel({ cli, model, effort }: NextTurn): string {
  const name = !model ? t("chat.defaultModel") : /^(opus|sonnet|haiku|fable)\b/.test(model) ? model[0]!.toUpperCase() + model.slice(1) : model;
  return [aiName(cli), name, ...(effort ? [t(`effort.${effort}` as Key)] : [])].join(" · ");
}

/** A message from here that has not gone out yet (`WaitingMessage` of `packages/protocol`). `held`: it does not by itself any more. */
export interface WaitingMsg {
  id: string;
  text: string;
  images?: number;
  held?: { why: "stopped" | "failed" | "plan" | "closed" | "off"; code?: string };
}

type Why = "runs" | "packages" | "tests" | "deleted";
/** What a turn changed (`PhoneTurnFiles` of `packages/protocol`). */
export interface TurnFiles {
  turn: number;
  total: number;
  added?: number;
  removed?: number;
  look?: Partial<Record<Why, number>>;
  files: Array<{ path: string; change: "added" | "modified" | "deleted"; added?: number; removed?: number; kind?: "symlink" | "mode"; why?: Why }>;
}

/** The steps the AI works through (T-348): the ones before `current` are done; `current` = their number: all are. */
export interface StepList {
  steps: string[];
  current: number;
  intro?: string;
  /** Time of each step, null: it was never in it. `since`: it runs on from there. */
  work?: Array<{ ms: number; since?: number } | null>;
}

/** `3/5 · Write the tests`. */
export const stepText = ({ current, total, text }: { current: number; total: number; text: string }): string => [`${Math.min(current + 1, total)}/${total}`, ...(text ? [text] : [])].join(" · ");

export type Line =
  | { kind: "user"; text: string; images?: number; auto?: true }
  | { kind: "assistant"; text: string; streaming?: boolean }
  | { kind: "tool"; id?: string; name: string; summary: string; ok?: boolean }
  | ({ kind: "edits" } & TurnFiles)
  | { kind: "error"; text: string; info?: ErrorInfo; /** The message of this phone that it ended. */ again?: string };

type Tool = Extract<Line, { kind: "tool" }>;
/** Lines as they are drawn: tools that ran one after another are one line that opens (T-327.2). */
export type Block = Exclude<Line, Tool> | { kind: "steps"; tools: Tool[] };

export function blocks(lines: Line[]): Block[] {
  const out: Block[] = [];
  for (const l of lines) {
    const last = out[out.length - 1];
    if (l.kind !== "tool") out.push(l);
    else if (last?.kind === "steps") last.tools.push(l);
    else out.push({ kind: "steps", tools: [l] });
  }
  return out;
}

/** The tool that runs now, or null. */
export function toolNow(v: ChatView): string | null {
  const last = v.lines[v.lines.length - 1];
  return v.running && last?.kind === "tool" && last.id !== undefined && last.ok === undefined ? [last.name, last.summary].filter(Boolean).join(" ") : null;
}

export interface QuestionReq {
  request_id: string;
  questions: Question[];
  /** What looks like a secret is masked in it: it can only be answered on the computer. */
  locked?: boolean;
}

/** A permission card (`PhonePermission` of `packages/protocol`): it is answered on the computer (T-327.4). */
export interface PermissionReq {
  request_id: string;
  name: string;
  reason?: string;
  input?: Record<string, string | undefined>;
  edit_path?: string;
  /** The folder inside the chat's it runs in. */
  folder?: string;
  /** Why only the computer may allow it (`PhonePermission` of `packages/protocol`). */
  computer?: "blocked" | "edit" | "tool" | "folder" | "text" | "runs" | "secret" | "long" | "hidden";
  /** What a write or an edit does to its file (T-327.7). No `patch`: it is not for the phone. */
  change?: { kind: "added" | "modified" | "deleted"; added: number; removed: number; patch?: string };
  risk?: { code?: string };
}

/** All it does, in the core's words: the command, the file, or what is searched and where. */
export const permissionText = (p: PermissionReq): string => p.input?.command ?? p.edit_path ?? (["url", "query", "pattern", "path", "glob"].flatMap((k) => p.input?.[k] ?? []).join("\n") || toolSummary(p.input) || "");

/** `text`: the core's words; `info`: what kind it is, when the core knows. */
export type TurnError = Omit<Extract<Line, { kind: "error" }>, "kind">;

export interface ChatView {
  lines: Line[];
  running: boolean;
  /** Waiting `question` cards, oldest first. */
  questions: QuestionReq[];
  /** Steps that wait for a yes or no (T-327.4). */
  permissions: PermissionReq[];
  /** Messages from here that wait for this turn, or were held, in the order they go out. */
  waiting: WaitingMsg[];
  /** The message of the turn that runs, when it was seen live. `gap`: the connection was lost since, so the history knows more. */
  asked?: { request: string; line: Line; gap?: true };
  /** The turn waits for a free slot (Settings → turns at once). */
  queued: boolean;
  /** Claude has no connection or is overloaded, and tries again (T-312). */
  retry?: Retry;
  /** null until the history came. */
  next: NextTurn | null;
  cache?: CacheState;
  opensAs?: string;
  /** What the AI works through in the turn that runs. */
  steps?: StepList;
  /** The last turn was cut off when 5ilence went away (T-359). */
  cut?: true;
  /** It stopped at the usage limit of its AI (T-415.1). */
  limit?: LimitWait;
  /** Buttons under the last answer (T-390): from the history only, which is read again when a turn ends. */
  offer?: ReplyOffer;
  /** Errors of the last turn: the history does not keep them (T-307). `turn`: its number, once a history named it. */
  errors?: { list: TurnError[]; turn?: number };
}

export const EMPTY_VIEW: ChatView = { lines: [], running: false, questions: [], permissions: [], waiting: [], queued: false, next: null };

/** The line under a running turn. As in Studio, a wait for the user wins over a retry. */
export function runLine(v: ChatView): string {
  if (v.queued) return t("chat.queued");
  if (v.retry && !v.permissions.length && !v.questions.length) return studioT(RETRY_LABEL[v.retry.why], { n: v.retry.attempt });
  return t("run.workingDots");
}

/** `session.history` answer (core `SessionManager.history`). */
export interface History {
  records: Array<{ type: string; turn?: number; text?: string; name?: string; summary?: string; ok?: boolean; images?: number; request?: string; auto?: true; replies?: ReplyOffer } & Partial<TurnFiles>>;
  running: boolean;
  questions: QuestionReq[];
  /** Permission cards that wait on the computer. */
  permissions?: PermissionReq[];
  next?: NextTurn;
  /** What the AI of `next` still has cached of the chat (T-387). */
  cache?: CacheState;
  waiting?: WaitingMsg[];
  /** The chat is not open on the computer: the permission mode a message from here opens it in (T-327.5). */
  opens_as?: string;
  steps?: StepList;
  cut?: true;
  limit_wait?: LimitWait;
}

/** The core's summary has the tool's name first (`toolSummary` in its `chatLog.ts`); the line shows the name itself (T-308). */
const withoutName = (name: string, summary: string): string => (`${summary} `.startsWith(`${name} `) ? summary.slice(name.length + 1) : summary);

/**
 * How many records are older than the turn that runs, when all of it was seen live: then what stands on the screen is newer than any
 * history. Else null.
 */
function seenLive(h: History, { asked, lines }: ChatView): { before: number; at: number } | null {
  const at = asked && h.running && !asked.gap ? lines.indexOf(asked.line) : -1;
  if (at < 0) return null;
  const mine = h.records.findIndex((r) => r.request === asked!.request);
  // Not there: not written yet, or, in a long turn, older than what the history still holds.
  return { at, before: mine >= 0 ? mine : h.records.map((r) => r.type).lastIndexOf("turn_end") + 1 };
}

export function fromHistory(h: History, prev: ChatView = EMPTY_VIEW): ChatView {
  const live = seenLive(h, prev);
  const lines: Line[] = [];
  for (const r of live ? h.records.slice(0, live.before) : h.records) {
    if (r.type === "user" && typeof r.text === "string") lines.push({ kind: "user", text: r.text, ...(r.images ? { images: r.images } : {}), ...(r.auto ? { auto: true } : {}) });
    else if (r.type === "assistant" && typeof r.text === "string") lines.push({ kind: "assistant", text: r.text });
    else if (r.type === "tool" && typeof r.name === "string") lines.push({ kind: "tool", name: r.name, summary: withoutName(r.name, r.summary ?? ""), ok: r.ok !== false });
    else if (r.type === "turn_files" && r.turn !== undefined && r.files?.length) lines.push({ kind: "edits", turn: r.turn, total: r.total ?? r.files.length, files: r.files, ...(r.added !== undefined ? { added: r.added, removed: r.removed } : {}), ...(r.look ? { look: r.look } : {}) });
  }
  if (live) lines.push(...prev.lines.slice(live.at).filter((l) => l.kind !== "error")); // the errors come below
  const turn = h.records.filter((r) => r.type === "user").at(-1)?.turn;
  const errors = prev.errors && (prev.errors.turn ?? turn) === turn ? { ...prev.errors, turn } : undefined;
  // Its message may not be written yet.
  const last = h.records.at(-1);
  if (!live && h.running && prev.asked && (!last || last.type === "turn_end")) lines.push(prev.asked.line);
  // No `retry`: its end may have been missed while the phone was away. The next attempt says it again.
  return {
    lines: [...lines, ...(errors?.list ?? []).map((e) => ({ kind: "error" as const, ...e }))],
    errors,
    running: h.running,
    questions: h.questions,
    permissions: h.permissions ?? [],
    waiting: h.waiting ?? [],
    asked: h.running ? prev.asked : undefined,
    queued: h.running ? prev.queued : false,
    next: h.next ?? prev.next,
    cache: h.cache,
    opensAs: h.opens_as,
    steps: h.running ? h.steps : undefined,
    cut: h.running ? undefined : h.cut,
    limit: h.running ? undefined : h.limit_wait,
    offer: h.running ? undefined : h.records.filter((r) => r.type === "user" || r.type === "assistant" || r.type === "turn_end").at(-1)?.replies,
  };
}

/**
 * The message to send again once the account is verified (T-417), when the chat ended for that. Kept with the error as it came in: one that was
 * refused before its turn began is not in the history, so the last one on screen may be an older one that was answered.
 */
export function verifyAgain({ lines, waiting }: Pick<ChatView, "lines" | "waiting">): string | undefined {
  const last = lines.at(-1);
  if (last?.kind !== "error" || last.info?.code !== "verify_required") return undefined;
  // One that waited for its turn is held with a Send of its own: from both it would go out twice.
  return waiting.some((m) => m.text === last.again) ? undefined : last.again;
}

/** What this phone asked for, if it has it whole: no pictures, no masked secret. After a gap it may be another turn that runs. */
function askedWhole({ asked }: ChatView): string | undefined {
  if (!asked || asked.gap || asked.line.kind !== "user") return undefined;
  const { text, images } = asked.line;
  return text.trim() && !images && !text.includes("[REDACTED]") ? text : undefined;
}

/** The input box without `sent`, which stands at its top when it came back (`back` in `Chat.tsx`). */
export function withoutSent(box: string, sent: string): string {
  if (box.trim() === sent.trim()) return "";
  return box.startsWith(`${sent}\n`) ? box.slice(sent.length + 1) : box;
}

const MAX_SUMMARY = 120;

/** One line for a tool call: its command or path when it has one. */
export function toolSummary(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const o = input as Record<string, unknown>;
  const v = [o.command, o.file_path, o.path, o.pattern, o.url, o.description].find((x) => typeof x === "string" && x.trim());
  const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return s.length > MAX_SUMMARY ? `${s.slice(0, MAX_SUMMARY - 1)}…` : s;
}

type Ev = { type: string; [k: string]: unknown };

/** A turn sent from Studio has no `user_prompt`: its first event says that it runs. */
const RUNS = new Set(["token", "thinking", "tool_start", "permission", "question", "steps"]);
const runs = (ev: Ev) => RUNS.has(ev.type) || (ev.type === "retrying" && ev.retry !== null) || (ev.type === "trace" && (ev.event === "queued" || ev.event === "dequeued"));

export function applyEvent(before: ChatView, ev: Ev): ChatView {
  const view = runs(ev) && !before.running ? { ...before, running: true, errors: undefined, cut: undefined, limit: undefined, offer: undefined } : before;
  switch (ev.type) {
    case "token": {
      const text = String(ev.text ?? "");
      const last = view.lines[view.lines.length - 1];
      if (last?.kind === "assistant" && last.streaming) return { ...view, lines: [...view.lines.slice(0, -1), { ...last, text: last.text + text }] };
      return { ...view, lines: [...view.lines, { kind: "assistant", text, streaming: true }] };
    }
    case "tool_start":
      return { ...view, lines: [...view.lines, { kind: "tool", id: String(ev.call_id ?? ""), name: String(ev.name ?? ""), summary: toolSummary(ev.input) }] };
    case "tool_end":
      return { ...view, lines: view.lines.map((l) => (l.kind === "tool" && l.id && l.id === ev.call_id ? { ...l, ok: ev.ok !== false } : l)) };
    case "question": {
      const id = String(ev.request_id ?? "");
      if (view.questions.some((q) => q.request_id === id)) return view;
      return { ...view, questions: [...view.questions, { request_id: id, questions: (ev.questions as Question[]) ?? [], ...(ev.locked ? { locked: true } : {}) }] };
    }
    case "question_resolved":
      return { ...view, questions: view.questions.filter((q) => q.request_id !== ev.request_id) };
    case "permission_expired":
      return { ...view, permissions: view.permissions.filter((p) => p.request_id !== ev.request_id) };
    case "permission":
      return { ...view, permissions: [...view.permissions, { ...(ev as unknown as PermissionReq), request_id: String(ev.request_id ?? ""), name: String(ev.name ?? "") || "tool" }] };
    case "steps":
      return { ...view, steps: { steps: ev.steps as string[], current: Number(ev.current), ...(ev.intro ? { intro: String(ev.intro) } : {}), ...(Array.isArray(ev.work) ? { work: ev.work as StepList["work"] } : {}) } };
    case "next_turn":
      return { ...view, ...(ev.cli === view.next?.cli ? {} : { cache: undefined }), next: { cli: String(ev.cli), ...(ev.model ? { model: String(ev.model) } : {}), ...(ev.effort ? { effort: String(ev.effort) } : {}) } };
    case "retrying":
      return { ...view, retry: (ev.retry as Retry | null) ?? undefined };
    case "user_prompt": {
      const line: Line = { kind: "user", text: String(ev.text ?? ""), ...(ev.images ? { images: Number(ev.images) } : {}), ...(ev.auto ? { auto: true } : {}) };
      return { ...view, running: true, steps: undefined, errors: undefined, cut: undefined, limit: undefined, offer: undefined, lines: [...view.lines, line], asked: typeof ev.request === "string" ? { request: ev.request, line } : undefined };
    }
    case "limit_wait":
      return { ...view, limit: (ev.wait as LimitWait | null) ?? undefined };
    case "waiting":
      return { ...view, waiting: (ev.messages as WaitingMsg[]) ?? [] };
    case "trace":
      if (ev.event === "queued") return { ...view, queued: true };
      if (ev.event === "dequeued") return { ...view, queued: false };
      return view;
    case "error": {
      const again = askedWhole(view);
      const e: TurnError = { text: String(ev.message ?? ""), ...(ev.error ? { info: ev.error as ErrorInfo } : {}), ...(again !== undefined ? { again } : {}) };
      const errors = view.running && view.errors ? { ...view.errors, list: [...view.errors.list, e] } : { list: [e] };
      return { ...view, errors, lines: [...view.lines, { kind: "error", ...e }] };
    }
    case "done":
      return {
        ...view,
        running: false,
        steps: undefined,
        asked: undefined,
        queued: false,
        retry: undefined,
        permissions: [],
        questions: [],
        lines: view.lines.map((l) => (l.kind === "assistant" && l.streaming ? { kind: "assistant", text: l.text } : l)),
      };
    default:
      return view;
  }
}
