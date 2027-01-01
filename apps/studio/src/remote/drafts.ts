// What the user typed for away jobs (T-280.7), kept on this phone until it was sent: iPhone ends an app in the background.
import type { JobCli } from "../renderer/types";

const PREFIX = "silence.remote.draft.";
/** An order whose answer never came is sent again without asking only for this long, and only while the page lives. */
export const RESEND_MS = 2 * 60_000;

export interface JobDraft {
  goal: string;
  criteria: string[];
  /** Not there: Claude. */
  cli?: Exclude<JobCli, "claude">;
  /** Not the model of the last job in this project. */
  defaultModel?: boolean;
  /** Sent with this id, and no answer came: sent again as it is, the core starts it once. Any change makes it another order. */
  sent?: { id: string; at: number };
}
export const EMPTY_DRAFT: JobDraft = { goal: "", criteria: [""] };

/** The project used last, for a job or a chat. */
export const LAST_PROJECT = "silence.remote.project";

/** What stands in the box of the home screen (T-327.5). `sent`: as for a job; any change of the text makes it another chat. */
export interface ChatDraft {
  text: string;
  sent?: { id: string; at: number };
  /** Pictures that stood beside it: they are not kept, and the user has to know. */
  images?: number;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function read(store: Store, key: string): unknown {
  try {
    return JSON.parse(store.getItem(PREFIX + key) ?? "null");
  } catch {
    return null;
  }
}
function write(store: Store, key: string, value: unknown): void {
  try {
    store.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* full: the text is still on the screen */
  }
}

export function loadDraft(store: Store, project: string): JobDraft {
  const d = read(store, `job.${project}`) as Partial<JobDraft> | null;
  if (typeof d?.goal !== "string" || !Array.isArray(d.criteria) || !d.criteria.every((c) => typeof c === "string") || !d.criteria.length) return EMPTY_DRAFT;
  const sent = typeof d.sent?.id === "string" && typeof d.sent.at === "number" ? { sent: { id: d.sent.id, at: d.sent.at } } : {};
  return { goal: d.goal, criteria: d.criteria, ...(d.cli === "codex" || d.cli === "agy" ? { cli: d.cli } : {}), ...(d.defaultModel === true ? { defaultModel: true } : {}), ...sent };
}
/** Goes on with what was typed on the home screen. A goal begun earlier stays in front of it; an order nobody knows the end of stays as it is. */
export function withGoal(d: JobDraft, typed: string): JobDraft {
  if (!typed || d.sent || d.goal.includes(typed)) return d;
  return { ...d, goal: d.goal.trim() ? `${d.goal.trimEnd()}\n\n${typed}` : typed };
}
export const saveDraft = (store: Store, project: string, d: JobDraft): void => write(store, `job.${project}`, d);
export const dropDraft = (store: Store, project: string): void => store.removeItem(`${PREFIX}job.${project}`);

export function loadChatDraft(store: Store): ChatDraft {
  const d = read(store, "chat") as Partial<ChatDraft> | null;
  if (typeof d?.text !== "string") return { text: "" };
  return { text: d.text, ...(typeof d.images === "number" && d.images > 0 ? { images: d.images } : {}), ...(typeof d.sent?.id === "string" && typeof d.sent.at === "number" ? { sent: { id: d.sent.id, at: d.sent.at } } : {}) };
}
export const saveChatDraft = (store: Store, d: ChatDraft): void => (d.text || d.sent || d.images ? write(store, "chat", d) : dropChatDraft(store));
export const dropChatDraft = (store: Store): void => store.removeItem(`${PREFIX}chat`);

/**
 * What stands in the box of one chat (T-327.6). `sent`: a message whose answer never came, sent again only when the user says so.
 * Of pictures only the number is kept.
 */
export interface SayDraft {
  text: string;
  images?: number;
  /** `replyTo`: it was a button under that answer (T-390). `goOn`: the button that goes on with this AI (T-415.5). */
  sent?: { id: string; text: string; images: number; replyTo?: string; goOn?: string };
}
export function loadSay(store: Store, chat: string): SayDraft {
  const d = read(store, `say.${chat}`) as Partial<SayDraft> | null;
  if (typeof d?.text !== "string") return { text: "" };
  const { sent } = d;
  return {
    text: d.text,
    ...(typeof d.images === "number" && d.images > 0 ? { images: d.images } : {}),
    ...(typeof sent?.id === "string" && typeof sent.text === "string" ? { sent: { id: sent.id, text: sent.text, images: Number(sent.images) || 0, ...(typeof sent.replyTo === "string" ? { replyTo: sent.replyTo } : {}), ...(typeof sent.goOn === "string" ? { goOn: sent.goOn } : {}) } } : {}),
  };
}
export const saveSay = (store: Store, chat: string, d: SayDraft): void => (d.text || d.images || d.sent ? write(store, `say.${chat}`, d) : store.removeItem(`${PREFIX}say.${chat}`));

/** The answer to one question: the next one of the same job begins empty. `asked`: when the job paused. */
export function loadAnswer(store: Store, job: string, asked: string): string {
  const a = read(store, `answer.${job}`) as { asked?: unknown; text?: unknown } | null;
  return a?.asked === asked && typeof a.text === "string" ? a.text : "";
}
export const saveAnswer = (store: Store, job: string, asked: string, text: string): void => write(store, `answer.${job}`, { asked, text });
export const dropAnswer = (store: Store, job: string): void => store.removeItem(`${PREFIX}answer.${job}`);

/** The user unpairs the phone. */
export function clearDrafts(store: Storage): void {
  for (const key of Object.keys(store)) if (key.startsWith(PREFIX)) store.removeItem(key);
}

/** Not `crypto.randomUUID`: that needs https, and the app also runs on a plain address. */
export const newRequestId = (): string => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
