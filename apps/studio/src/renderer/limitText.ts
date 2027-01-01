// What Studio and the phone say of a chat that stopped at a usage limit (T-415.1).
import { aiName } from "./ais";
import type { MsgKey, T } from "./i18n";
import { resetLabel } from "./quotaState";
import type { CliId, LimitWait } from "./types";

/** The AI is out, and until when. */
export const outText = (cli: CliId, resetsAt: number | undefined, now: number, t: T, locale?: string): string =>
  resetsAt !== undefined ? t("quota.outReset", { cli: aiName(cli), time: resetLabel(resetsAt, now, locale) }) : t("quota.out", { cli: aiName(cli) });

const WHY_NOT: Partial<Record<NonNullable<LimitWait["off"]>, MsgKey>> = { bypass: "limit.off.bypass", far: "limit.off.far", tries: "limit.off.tries", pictures: "limit.off.pictures" };

/** Trying again now has a chance: the limit has reset, or nobody knows when it does. */
export const worthTrying = (w: LimitWait, now: number): boolean => w.resets_at === undefined || w.resets_at <= now;

/** Why a chat stands still at a usage limit, and when it goes on by itself. */
export function waitText(w: LimitWait, now: number, t: T, locale?: string): string {
  const cli = aiName(w.cli);
  if (w.off === "failed") return t("limit.failed", { cli, why: w.why ?? "" });
  if (w.off === "account") return t("limit.account", { cli });
  if (w.at !== undefined) return t("limit.at", { cli, time: resetLabel(w.at, now, locale) });
  const why = w.off && WHY_NOT[w.off];
  const text = w.resets_at !== undefined && w.resets_at <= now ? t("limit.open", { cli }) : outText(w.cli, w.resets_at, now, t, locale);
  return why ? `${text} · ${t(why)}` : text;
}
