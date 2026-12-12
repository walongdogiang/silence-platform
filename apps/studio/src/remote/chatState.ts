// What the phone shows for one chat (T-015.2). The history (`session.history`) is the source of truth: it is
// fetched when the phone attaches, after every `done`, and after a reconnect. Live events only draw the turn
// that runs now (`chat.jsonl` gets the answer when the turn ends).
import type { Question } from "../renderer/types";

export type Line =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string; streaming?: boolean }
  | { kind: "tool"; id?: string; name: string; summary: string; ok?: boolean }
  | { kind: "error"; text: string };

export interface QuestionReq {
  request_id: string;
  questions: Question[];
}

export interface ChatView {
  lines: Line[];
  running: boolean;
  /** Waiting `question` cards, oldest first. */
  questions: QuestionReq[];
  /** Tool waiting for a permission answer on the computer (the phone cannot answer it, T-016). */
  permission: string | null;
  /** The turn waits for a free slot (Settings → turns at once). */
  queued: boolean;
}

export const EMPTY_VIEW: ChatView = { lines: [], running: false, questions: [], permission: null, queued: false };

/** `session.history` answer (core `SessionManager.history`). */
export interface History {
  records: Array<{ type: string; text?: string; name?: string; summary?: string; ok?: boolean }>;
  running: boolean;
  questions: QuestionReq[];
}

export function fromHistory(h: History, prev: ChatView = EMPTY_VIEW): ChatView {
  const lines: Line[] = [];
  for (const r of h.records) {
    if (r.type === "user" && typeof r.text === "string") lines.push({ kind: "user", text: r.text });
    else if (r.type === "assistant" && typeof r.text === "string") lines.push({ kind: "assistant", text: r.text });
    else if (r.type === "tool" && typeof r.name === "string") lines.push({ kind: "tool", name: r.name, summary: r.summary ?? "", ok: r.ok !== false });
  }
  return {
    lines,
    running: h.running,
    questions: h.questions,
    // A permission card is only known from its live event: keep it while the turn still runs.
    permission: h.running ? prev.permission : null,
    queued: h.running ? prev.queued : false,
  };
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

export function applyEvent(prev: ChatView, ev: Ev): ChatView {
  // The AI moved on (text or a tool): a permission card it waited on was answered on the computer.
  const view = prev.permission && (ev.type === "token" || ev.type === "tool_start" || ev.type === "tool_end") ? { ...prev, permission: null } : prev;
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
      return { ...view, questions: [...view.questions, { request_id: id, questions: (ev.questions as Question[]) ?? [] }] };
    }
    case "question_resolved":
      return { ...view, questions: view.questions.filter((q) => q.request_id !== ev.request_id) };
    case "permission_expired":
      return { ...view, permission: null };
    case "permission":
      return { ...view, permission: String(ev.name ?? "") || "tool" };
    case "user_prompt":
      return { ...view, running: true, lines: [...view.lines, { kind: "user", text: String(ev.text ?? "") }] };
    case "trace":
      if (ev.event === "queued") return { ...view, queued: true };
      if (ev.event === "dequeued") return { ...view, queued: false };
      return view;
    case "error":
      return { ...view, lines: [...view.lines, { kind: "error", text: String(ev.message ?? "") }] };
    case "done":
      return {
        ...view,
        running: false,
        queued: false,
        permission: null,
        questions: [],
        lines: view.lines.map((l) => (l.kind === "assistant" && l.streaming ? { kind: "assistant", text: l.text } : l)),
      };
    default:
      return view;
  }
}
