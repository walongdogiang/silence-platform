// Images of a message (T-372.16): what a client may send, and their numbers. The numbers run on through the whole chat, are kept
// in its `user` records, and are the ones the user sees and the AI is told.
import { ErrorCodes, RpcFailure } from "../api/jsonrpc.js";

export type SentImage = { mediaType: string; data: string };

/** Of one message; Studio has the same in `pastedImages.ts`. */
export const MAX_IMAGES = 20;
/** The phone sends over a socket that takes 16 MB (`remote/images.ts`). */
export const PHONE_MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Base64 of all images of one message. Claude takes 32 MB a request, and that holds the images of earlier messages too. */
export const MAX_IMAGES_CHARS = 20 * 1024 * 1024;

const refuse = (message: string, code?: string) => new RpcFailure(ErrorCodes.InvalidParams, message, code ? { code } : undefined);

/** `data:image/<png|jpeg|gif|webp>;base64,...` URLs → backend images. Too many or too large is refused, never cut short. */
export function parseImages(v: unknown, max = MAX_IMAGES): SentImage[] {
  if (!Array.isArray(v)) return [];
  if (v.length > max) throw refuse(`${v.length} images in one message, at most ${max} go with it`, "too_many_images");
  let chars = 0;
  return v.map((u) => {
    const m = typeof u === "string" ? u.match(/^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/) : null;
    if (!m) throw refuse("images must be base64 data URLs (png, jpeg, gif, webp)");
    if (m[2]!.length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3)) throw refuse("image larger than 5 MB", "images_too_large");
    chars += m[2]!.length;
    if (chars > MAX_IMAGES_CHARS) throw refuse(`the images of this message are larger than ${MAX_IMAGES_CHARS / 1024 / 1024} MB together`, "images_too_large");
    return { mediaType: m[1]!, data: m[2]! };
  });
}

/** Number of the chat's next image. Also after a message no AI got: the client shows its images. A chat from before T-372.16 has no `image_from`. */
export function nextImage(records: ReadonlyArray<{ type: string; images?: number; image_from?: number }>): number {
  let next = 1;
  for (const r of records) if (r.type === "user" && r.images) next = Math.max(next, (r.image_from ?? next) + r.images);
  return next;
}

/** `text` with the numbers of its own `count` images, which began at `from`, moved to begin at `to`. Those of earlier images stay. */
export function renumber(text: string, from: number, count: number, to: number): string {
  if (from === to) return text;
  return text.replace(/\[Image #(\d+)\]/g, (all, n: string) => (Number(n) >= from && Number(n) < from + count ? `[Image #${Number(n) - from + to}]` : all));
}

/**
 * The number of a message's first image: what its client shows (`asked`), unless the chat has given that number to another one
 * meanwhile; `text` then says the new numbers.
 */
export function numberImages(text: string, count: number, asked: unknown, records: Parameters<typeof nextImage>[0]): { from: number; text: string } {
  const next = nextImage(records);
  if (typeof asked !== "number" || !Number.isSafeInteger(asked) || asked < 1) return { from: next, text };
  const from = Math.max(asked, next);
  return { from, text: renumber(text, asked, count, from) };
}

const labels = (from: number, count: number) => Array.from({ length: count }, (_, i) => `[Image #${from + i}]`);

/** "[Image #4]", "[Image #4]–[Image #6]". */
export const imageRange = (from: number, count: number): string => [labels(from, 1)[0]!, ...(count > 1 ? [labels(from + count - 1, 1)[0]!] : [])].join("–");

/**
 * What the CLI gets as the user's text. The numbers of the images come after it: a rewind finds the message by how it begins
 * (`cutPoint`). A message of images only gets the placeholders a pasted image has in the terminal CLIs (T-342): the API refuses a
 * blank text block, and a prompt with no text at all is not counted as one the user typed (`typedPrompt`), so a later rewind would
 * cut in the wrong place. `chat.jsonl` keeps the text as typed: "". Without `from` only that placeholder is added.
 */
export function promptText(text: string, images: number, from?: number): string {
  if (!images) return text;
  if (!text.trim()) return labels(from ?? 1, images).join(" ");
  return from === undefined ? text : `${text}\n\nAttached to this message, in this order: ${labels(from, images).join(", ")}`;
}

/** How a message of the chat begins for its CLI and for a client that names it: its text, or the placeholders of its images. */
export const saidIn = (r: { text: string; images?: number; image_from?: number }): string => (r.text.trim() ? r.text : promptText("", r.images ?? 0, r.image_from));
