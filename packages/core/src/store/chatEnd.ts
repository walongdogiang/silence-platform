/** How a chat's last turn ended, for the phone's list (T-327.1). `stopped`: by the user, or the core went away in the middle of it. */
export type ChatOutcome = "done" | "stopped" | "failed";
export type ChatEnded = { at: string; outcome: ChatOutcome };

const OUTCOME: Record<string, ChatOutcome> = { completed: "done", end_turn: "done", interrupted: "stopped", lost: "stopped" };

/** `stop` of a `turn_end` record or a `done` event (`end_turn`, `lost`: backfilled records). */
export const outcomeOf = (stop: string, checksFailed?: boolean): ChatOutcome => {
  const outcome = OUTCOME[stop] ?? "failed";
  return outcome === "done" && checksFailed ? "failed" : outcome;
};
