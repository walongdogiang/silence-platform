// An AI may end a turn like any other and say only in its answer that its quota is used up (T-386). agy's words are the only ones known.
import { splitFailure } from "../agy/failure.js";

/** The report of a used-up quota that an answer ends with. One line, and nothing behind it: else the AI may be telling of one. */
export function quotaNotice(answer: string): string | undefined {
  const { text, failure } = splitFailure(answer);
  if (failure?.code !== "quota_exhausted") return undefined;
  // `failure.message` is cut off: the lines are counted in the answer itself.
  return answer.slice(text.length).trim().includes("\n") ? undefined : failure.message;
}
