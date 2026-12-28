import { useRef, useState } from "react";
import type { ChatDot } from "./attention";
import { chatGroups, chatKey, holdStatus, LIST_KEY, loadList, projectOrder, type GroupBy, type Held, type ListInput } from "./chatList";
import type { ChatThread } from "./models";

export type ChatListState = {
  by: GroupBy;
  folded: string[];
  /** Everything `chatGroups` needs for the active chats. */
  input: ListInput;
  save: (next: { by: GroupBy; folded: string[] }) => void;
  fold: (key: string) => void;
  toggleLong: (key: string) => void;
};

/**
 * How the chat list stands: grouping, folds, order. It belongs to App, not to the column: Ctrl+Tab goes through the same rows while
 * the column is hidden (T-372.5). `top`: folder of the project at the top.
 */
export function useChatList(o: { threads: ChatThread[]; workspace: string; activeId: string; top: string; dots: Record<string, ChatDot> }): ChatListState {
  const { threads, workspace, activeId, dots } = o;
  const [list, setList] = useState(() => loadList(typeof localStorage === "undefined" ? null : localStorage.getItem(LIST_KEY)));
  /** Groups shown in full. */
  const [long, setLong] = useState<ReadonlySet<string>>(new Set());
  const orderRef = useRef<string[]>([]);
  orderRef.current = projectOrder(orderRef.current, threads.filter((t) => t.started || t.lines.length > 0), o.top || workspace);
  const heldRef = useRef<Held>();
  const dotsBefore = useRef(dots);
  heldRef.current = holdStatus(heldRef.current, activeId, dotsBefore.current, dots);
  dotsBefore.current = dots;

  function save(next: typeof list) {
    // Folds of chats that are gone go too.
    const known = new Set(threads.map((t) => chatKey(t.id)));
    const kept = { ...next, folded: next.folded.filter((k) => !k.startsWith("c:") || known.has(k)) };
    setList(kept);
    localStorage.setItem(LIST_KEY, JSON.stringify(kept));
  }
  return {
    ...list,
    input: { threads, by: list.by, archived: false, dots, activeId, workspace, order: orderRef.current, folded: new Set(list.folded), long, held: heldRef.current },
    save,
    fold: (key) => save({ ...list, folded: list.folded.includes(key) ? list.folded.filter((k) => k !== key) : [...list.folded, key] }),
    toggleLong: (key) =>
      setLong((s) => {
        const next = new Set(s);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
  };
}

/** The chats the list shows, top to bottom, those in a folded group or under "Show n more" left out: what Ctrl+Tab goes through. */
export const listedIds = (input: ListInput): string[] => chatGroups(input).flatMap((g) => g.rows.map((r) => r.thread.id));
