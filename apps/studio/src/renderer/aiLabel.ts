import type { CliId } from "./types";
import { aiName, OLD_CHAT_AI } from "./ais";

/**
 * Name of the AI to show under each reply (T-124). Only a chat that has used more than one AI shows
 * names, so single-AI chats stay as they are. A turn saved before Studio recorded the AI has no
 * `cli`: it counts as `OLD_CHAT_AI` when deciding whether the chat is mixed, but gets no name itself,
 * because chats from the first days of AI switching may hold Codex turns without a record.
 */
export function replyAiNames(turnClis: Array<CliId | undefined>): Array<string | null> {
  const mixed = new Set(turnClis.map((c) => c ?? OLD_CHAT_AI)).size >= 2;
  return turnClis.map((c) => (mixed && c ? aiName(c) : null));
}
