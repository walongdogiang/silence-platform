/**
 * Joining the text blocks of one AI reply (T-126). Spec: docs/frontend/chat.md → "Câu trả lời AI".
 *
 * While a turn streams, `App.tsx` appends each text delta to the last `token` line, so a run of deltas
 * stays one line. A new `token` line therefore means something came between (a tool call, thinking, a
 * check or review round), even when that line was dropped later (a finished turn drops Thinking steps):
 * every `token` line is its own paragraph.
 */
export function addReplyBlock(reply: string, block: string): string {
  if (!block.trim()) return reply;
  if (!reply.trim()) return block;
  return `${reply.trimEnd()}\n\n${block.replace(/^(?:[ \t]*\r?\n)+/, "")}`;
}
