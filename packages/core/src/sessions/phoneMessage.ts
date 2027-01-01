// Messages of the phone before they go into a chat (T-327.5, T-327.6): what is read from them, and why one is refused.
import { createHash, randomUUID } from "node:crypto";
import { ErrorCodes, RpcFailure } from "../api/jsonrpc.js";
import { PERM_MODES, type PermMode } from "../permissions/modes.js";
import type { ChatRecord } from "../store/chatLog.js";
import { PHONE_MAX_IMAGES, parseImages } from "./images.js";
import { REQUEST_ID } from "./waiting.js";

export const chatGone = () => new RpcFailure(ErrorCodes.InvalidRequest, "this chat, or its folder, is not there any more", { code: "chat_gone" });
/** The mode the phone reopens a chat in: never Bypass, and the strictest when nobody wrote it down (`normalizeMode` would say Auto). */
export const phoneMode = (kept: string | undefined): PermMode => PERM_MODES.find((m) => m === kept && m !== "bypass") ?? "manual";

/** A chat's id from the phone's `request_id`, in the form of the others. */
export function idOf(request: string): string {
  const h = createHash("sha256").update(`phone chat ${request}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const inBypass = () => new RpcFailure(ErrorCodes.NotAllowedRemotely, "this chat is in Bypass permissions mode: remote clients cannot send it prompts", { code: "chat_bypass" });

/** `request_id`s of the messages an AI surely got, with their turns: it answered, or the turn came to an end that is no error. */
export function takenRequests(chat: ChatRecord[]): Map<string, number> {
  const took = new Set(chat.flatMap((r) => (r.type === "assistant" || r.type === "tool" || (r.type === "turn_end" && r.stop !== "error" && !r.backfilled) ? [r.turn] : [])));
  return new Map(chat.flatMap((r) => (r.type === "user" && r.request && !r.undelivered && took.has(r.turn) ? [[r.request, r.turn] as const] : [])));
}

/** A message of the phone; `replyTo`: a button under an answer, not typed (T-390). */
export type PhoneMessage = { id: string; text: string; images: string[]; replyTo?: string };

/** The button stood under an answer that is no longer the last one. The code is in the message too: Studio's page gets nothing else. */
export const replyOver = (why = "this answer is no longer the last one of the chat") => new RpcFailure(ErrorCodes.InvalidRequest, `reply_over: ${why}`, { code: "reply_over" });

/** What the phone sent, checked before anything is opened for it. */
export function phoneMessage(p: { text: unknown; images?: unknown; request_id?: unknown; reply_to?: unknown }): PhoneMessage {
  const text = typeof p.text === "string" ? p.text : "";
  const images = parseImages(p.images, PHONE_MAX_IMAGES).length ? (p.images as string[]) : []; // throws when one is none
  if (!text.trim() && !images.length) throw new RpcFailure(ErrorCodes.InvalidParams, "text is required");
  return { id: typeof p.request_id === "string" && REQUEST_ID.test(p.request_id) ? p.request_id : randomUUID(), text, images, ...(typeof p.reply_to === "string" && p.reply_to ? { replyTo: p.reply_to } : {}) };
}

const refuse = (message: string, code: string) => new RpcFailure(ErrorCodes.InvalidRequest, message, { code });
export const chatBusy = (): RpcFailure => refuse("a turn is already running", "chat_busy");
/** For `session.go_on_with` (T-415.5): the chat does not wait at a usage limit any more. */
export const limitOver = (): RpcFailure => refuse("this chat does not wait for a usage limit any more", "limit_over");
/** It is not there, or cannot answer now. */
export const aiUnusable = (): RpcFailure => refuse("this AI cannot be used right now", "ai_unusable");
