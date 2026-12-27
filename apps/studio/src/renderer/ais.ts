// The AIs 5ilence can talk to, as the core lists them (`ai.list`, T-367.3). Studio and the phone app ask here what an AI is called and
// what it can do; `aiNames.test.ts` keeps names of AIs out of the rest of the code.
import { useSyncExternalStore } from "react";
import type { AiFeatures, AiInfo, BuiltInCli, CliId } from "./types";

/** What is shown until the core has answered, and the AIs of saved accounts and away jobs, which are only these. */
const BUILT_IN: Record<BuiltInCli, string> = { claude: "Claude", codex: "Codex", agy: "Antigravity" };
export const BUILT_IN_AIS = Object.keys(BUILT_IN) as BuiltInCli[];

/** The AI of chats, turns and jobs saved before 5ilence wrote down which one it was. Not the AI of a new chat: that is `usualPick`. */
export const OLD_CHAT_AI = "claude";

/** `known`: the core has answered since the app started. Until then no AI counts as gone. */
export type Ais = { ais: AiInfo[]; default: CliId; known: boolean };

let now: Ais = { ais: BUILT_IN_AIS.map((id) => ({ id, name: BUILT_IN[id], installed: true, features: { images: true, model: true } })), default: OLD_CHAT_AI, known: false };
const listeners = new Set<() => void>();

const NAMES_KEY = "silence.ai.names";
/** Names of the AIs there ever were: a chat of one that is gone still says whose it was. */
const names = new Map<string, string>(Object.entries(BUILT_IN));
for (const [id, name] of Object.entries(readNames())) if (typeof name === "string" && !names.has(id)) names.set(id, name);

function readNames(): Record<string, unknown> {
  try {
    const v = JSON.parse(localStorage.getItem(NAMES_KEY) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** An id as the core makes them. Read from disk it need not be in the list: the AI may be new, or gone. */
export function isAiId(v: unknown): v is CliId {
  return typeof v === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(v);
}

/** The answer of `ai.list`, or `ai.changed`. Anything else is ignored. */
export function setAis(raw: unknown): void {
  const r = raw as { ais?: AiInfo[]; default?: string; unavailable?: Array<{ id: string; name: string }> } | null;
  if (!Array.isArray(r?.ais) || !r.ais.length || typeof r.default !== "string") return;
  const next: Ais = { ais: r.ais, default: r.default, known: true };
  let fresh = false;
  // Also those that cannot be picked (T-367.6): this phone may never have seen them in the list.
  for (const { id, name } of [...next.ais, ...(Array.isArray(r.unavailable) ? r.unavailable : [])]) {
    if (names.get(id) === name) continue;
    names.set(id, name);
    fresh = true;
  }
  if (!fresh && JSON.stringify(next) === JSON.stringify(now)) return;
  now = next;
  if (fresh) {
    try {
      localStorage.setItem(NAMES_KEY, JSON.stringify(Object.fromEntries(names)));
    } catch {
      /* storage blocked: a name lasts for this run */
    }
  }
  for (const tell of [...listeners]) tell();
}

export const getAis = (): Ais => now;

/** The list, drawn again when it changes. */
export function useAis(): Ais {
  return useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    getAis,
    getAis,
  );
}

/** What the user reads for an AI: its name, also when it is gone. */
export function aiName(id: string | undefined): string {
  return id === undefined ? "" : (now.ais.find((a) => a.id === id)?.name ?? names.get(id) ?? id);
}

/** The AI is no longer in 5ilence: its chats can be read, and go on with another one. */
export function isGone(id: string): boolean {
  return now.known && !now.ais.some((a) => a.id === id);
}

export function aiCan(id: string, feature: keyof AiFeatures): boolean {
  const ai = now.ais.find((a) => a.id === id);
  return ai ? ai.features[feature] === true : !now.known;
}

/** Why a message cannot go to this AI, or null. Asked before anything is cut from the chat or taken out of the box. */
export function whyNotSend(cli: string, images: number): "gone" | "images" | null {
  if (isGone(cli)) return "gone";
  return images > 0 && !aiCan(cli, "images") ? "images" : null;
}
