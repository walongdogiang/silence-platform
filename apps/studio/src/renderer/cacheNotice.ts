// Will the next message make the AI read the whole chat again at full price (T-387)? Shared by Studio and the phone.
import { useEffect, useState } from "react";
import type { CacheState } from "./types";

/** From how many tokens on it is said: when the user just changed something, and when the chat only got old. */
export const CHANGED_FROM = 50_000;
export const EXPIRED_FROM = 150_000;

export type CacheNotice = { why: "expired" | "account" | "model"; tokens: number };

/** A model of the picker as the core knows it (`toCoreModel` in main): "" = the default one. */
export const plainModel = (id?: string): string => (!id || id === "auto" || id === "default" ? "" : id.replace(/^claude-(opus|sonnet|haiku|fable)(@(cli|api))?$/, "$1"));

/** ms until it is gone; undefined when the AI does not say how long it keeps it. */
export const cacheLeft = (c: CacheState, now: number): number | undefined => (c.ttl_ms ? (c.lost ? 0 : Math.max(0, c.at + c.ttl_ms - now)) : undefined);

/** `usual`: the default model, when it is known. A name like `opus` is part of the full one that answered. */
function sameModel(c: CacheState, next: string, usual: string): boolean {
  if (next === c.model) return true;
  const to = next || usual;
  return Boolean(to) && (to === c.model || (Boolean(c.ran) && (!next || !c.model) && c.ran!.includes(to)));
}

/** null: nothing to say. Only for an AI that says how long its cache lives (Claude): of the others nobody knows whether it is still there. */
export function cacheNotice(c: CacheState | undefined, model: string | undefined, now: number, usual?: string): CacheNotice | null {
  if (!c?.ttl_ms) return null;
  const say = (why: CacheNotice["why"], from: number) => (c.total >= from ? { why, tokens: c.total } : null);
  if (now >= c.at + c.ttl_ms) return say("expired", EXPIRED_FROM);
  if (c.lost) return say("account", CHANGED_FROM);
  return sameModel(c, plainModel(model), plainModel(usual)) ? null : say("model", CHANGED_FROM);
}

/** The time to show next, or the same one when nothing changes by it: past `until` a newer time would only draw again, for ever. */
export const nextNow = (now: number, until: number, at: number): number => (now < until && until <= at ? at : now);

/** The time, told again when the cache runs out, and each `every` ms until then. */
export function useCacheNow(c: CacheState | undefined, every = Infinity): number {
  const [now, setNow] = useState(() => Date.now());
  const until = c?.ttl_ms ? c.at + c.ttl_ms : 0;
  useEffect(() => {
    const at = Date.now();
    if (until <= at) return setNow((was) => nextNow(was, until, at));
    const id = setTimeout(() => setNow(Date.now()), Math.min(until - at + 50, every));
    return () => clearTimeout(id);
  }, [until, every, now]);
  // The clock of the last render may be older than a call that came since.
  return Math.max(now, c?.at ?? 0);
}
