import { useEffect, useState } from "react";
import { hitRows, messageQuery, MSG_SEARCH_DEBOUNCE_MS, searchScope, type SearchHit, type SearchResult } from "./chatSearch";
import type { ChatThread } from "./models";

export type MsgSearch =
  | { status: "off" }
  | { status: "loading" }
  | { status: "error" }
  | { status: "done"; rows: { key: string; hit: SearchHit; thread: ChatThread }[]; truncated: boolean };

/** Two hits can be in one message: the second has a number. */
function keyed(rows: { hit: SearchHit; thread: ChatThread }[]) {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = `msg:${r.hit.session_id}:${r.hit.msg}:${r.hit.role}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { ...r, key: `${base}:${n}` };
  });
}

/**
 * What is said in the chats (T-180): waits `MSG_SEARCH_DEBOUNCE_MS` after the last key, looks in the started chats of every
 * project (archived too), and drops the answer to an older query. `search` and `threads` must be the same for as long as the
 * box is open; no `search`: the core is off.
 */
export function useMessageSearch(search: ((query: string, ids: string[]) => Promise<SearchResult>) | undefined, threads: ChatThread[], q: string): MsgSearch {
  const query = search ? messageQuery(q) : "";
  const [answer, setAnswer] = useState<{ query: string; to: MsgSearch } | null>(null);
  useEffect(() => {
    if (!query || !search) return;
    let live = true;
    const say = (to: MsgSearch) => live && setAnswer({ query, to });
    const id = window.setTimeout(() => {
      const scope = searchScope(threads);
      search(query, [...scope.keys()]).then(
        (r) => say({ status: "done", rows: keyed(hitRows(r.hits ?? [], scope)), truncated: Boolean(r.truncated) }),
        () => say({ status: "error" }),
      );
    }, MSG_SEARCH_DEBOUNCE_MS);
    return () => {
      live = false;
      window.clearTimeout(id);
    };
  }, [query, search, threads]);
  if (!query) return { status: "off" };
  return answer?.query === query ? answer.to : { status: "loading" };
}
