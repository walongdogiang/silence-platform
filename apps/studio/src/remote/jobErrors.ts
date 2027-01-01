// What the core refused, in words for somebody who is not at the computer (T-280.7). The core sends a code; its own
// sentences name folders of the PC. The words: `no.…` of `text.ts`.
import { errorCopy } from "../renderer/errorCopy";
import type { TurnError } from "./chatState";
import { LOST, RpcError } from "./client";
import { type Key, studioT, t } from "./i18n";
import { TEXT } from "./text";

/** `ai`: the name of the AI the job would go to. */
export const problemText = (code: string, ai = t("no.ai")): string => (Object.hasOwn(TEXT, `no.${code}`) ? t(`no.${code}` as Key, { ai }) : t("no.other"));

export const isLost = (e: unknown): boolean => e instanceof RpcError && e.code === LOST;

export function errorText(e: unknown, ai?: string): string {
  if (isLost(e)) return t("conn.lost");
  if (!(e instanceof RpcError)) return e instanceof Error ? e.message : String(e);
  if (e.reason === "invalid") return t("no.invalid", { why: e.message });
  return e.reason ? problemText(e.reason, ai) : t("no.raw", { why: e.message });
}

/** Why a turn failed: Studio's words for the kinds it knows (`errorCopy.ts`), without what to press there; else the core's. */
export function turnError({ text, info }: TurnError): string {
  const { title, body } = errorCopy(info, studioT, text);
  if (title !== studioT("err.GENERIC.title")) return `${title}. ${body}`;
  // The phone's own turn was turned away while it waited for a slot (T-429).
  return info && Object.hasOwn(TEXT, `no.${info.code}`) ? problemText(info.code) : t("chat.error", { why: text });
}
