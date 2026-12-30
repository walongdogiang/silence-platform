// The AI, model and effort of one chat (T-132). Each chat keeps its own pick on its `ChatThread`;
// a new chat starts on Settings → AI roles → "Writes the code"; switching the AI of a chat starts that AI on
// its default (user choice 2026-12-06: no per-AI memory inside a chat).
import { getAis, isAiId, isGone, OLD_CHAT_AI } from "./ais";
import { isEffort, type Effort } from "./effort";
import type { CliId } from "./types";

export type ChatPick = { cli: CliId; model: string; effort: Effort };

/** Settings default before the user changes it: Claude · Opus · Medium (user choice, T-132). `usualPick` takes another AI when Claude is not there. */
export const DEFAULT_CHAT_PICK: ChatPick = { cli: "claude", model: "claude-opus@cli", effort: "medium" };

/**
 * What a new chat starts on: the pick of Settings, or the AI the core offers when that one is gone (T-367.3). Worked out where it is used
 * and never saved, so the pick is back when its AI is.
 */
export function usualPick(saved: ChatPick): ChatPick {
  return isGone(saved.cli) ? { cli: getAis().default, model: "auto", effort: "auto" } : saved;
}

/** A stored pick with bad fields replaced: the CLI (any AI, also one that is gone) from `fallback`, model `auto`, effort `auto`. */
export function normalizePick(raw: unknown, fallback: ChatPick = DEFAULT_CHAT_PICK): ChatPick {
  const p = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!p) return { ...fallback };
  const cli = isAiId(p.cli) ? p.cli : fallback.cli;
  return {
    cli,
    model: typeof p.model === "string" && p.model ? p.model : "auto",
    effort: isEffort(p.effort) ? p.effort : "auto",
  };
}

/** What `cli` starts on in a chat: the Settings default when it names that AI, else the AI's own default. */
export function startPick(cli: CliId, def: ChatPick): ChatPick {
  return cli === def.cli ? { ...def } : { cli, model: "auto", effort: "auto" };
}

/**
 * The pick of a chat. A chat saved before T-132 has at most `cli`: it gets what that AI starts on.
 * No chat (nothing open yet) → the Settings default.
 */
export function threadPick(t: { cli?: CliId; model?: string; effort?: Effort } | undefined, def: ChatPick): ChatPick {
  if (!t) return { ...def };
  const cli = t.cli ?? OLD_CHAT_AI;
  if (t.model === undefined && t.effort === undefined) return startPick(cli, def);
  return { cli, model: t.model || "auto", effort: t.effort && isEffort(t.effort) ? t.effort : "auto" };
}

/** A fork starts on its parent's AI, model and effort (T-137); parent not found → the Settings default. */
export function forkPick(parent: { cli?: CliId; model?: string; effort?: Effort } | undefined, def: ChatPick): ChatPick {
  return threadPick(parent, def);
}

/** Switch the chat's AI: the same AI keeps its pick, another one starts on its default. */
export function withCli(pick: ChatPick, cli: CliId, def: ChatPick): ChatPick {
  return cli === pick.cli ? pick : startPick(cli, def);
}

/** `session.prompt` fields: `""` model / `auto` effort = the CLI's default (main maps Claude ids). */
export function promptPick(pick: ChatPick): { model: string; effort: Effort } {
  return { model: pick.model === "auto" ? "" : pick.model, effort: pick.effort };
}

/**
 * Should the picker ask the core for this AI's models (T-140)? Yes when nothing usable is known and
 * no ask is in flight: never asked yet, or the last answer was empty (CLI slow to start, not logged
 * in, or failed; the core retries a failed CLI after a minute).
 */
export function needsModelList(list: readonly unknown[] | undefined, loading: boolean | undefined): boolean {
  return !loading && !list?.length;
}
