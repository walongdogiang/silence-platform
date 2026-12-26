/** How a chat's last turn ended, for the phone's list (T-327.1). `stopped`: by the user, or the core went away in the middle of it. */
export type ChatOutcome = "done" | "stopped" | "failed";
/** `cut` (T-359): it was not the user, 5ilence went away in the middle of it; the user can let the AI go on. */
export type ChatEnded = { at: string; outcome: ChatOutcome; cut?: true };

/** A turn cut off longer ago than this is not told of any more. Chats from before `turn_end` have no end of any turn. */
export const CUT_OFF_MS = 14 * 24 * 60 * 60_000;

const OUTCOME: Record<string, ChatOutcome> = { completed: "done", end_turn: "done", interrupted: "stopped", lost: "stopped" };

/** `stop` of a `turn_end` record or a `done` event (`end_turn`, `lost`: backfilled records). */
export const outcomeOf = (stop: string, checksFailed?: boolean): ChatOutcome => {
  const outcome = OUTCOME[stop] ?? "failed";
  return outcome === "done" && checksFailed ? "failed" : outcome;
};
