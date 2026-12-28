import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { MessageSquare, Search, TerminalSquare } from "lucide-react";
import { useT } from "../i18n";
import { shortcutLabel, type MenuCmd } from "../appMenu";
import { folderName } from "../chatList";
import type { SearchHit, SearchResult } from "../chatSearch";
import { quickChats, quickCommands, quickExternal, rowOf } from "../quickOpen";
import { useMessageSearch } from "../useMessageSearch";
import { shownTitle } from "./ChatHistoryPanel";
import type { ExternalItem } from "./ExternalSessionView";
import type { ChatThread } from "../models";

/** What was typed last and the row that was highlighted. */
export type QuickLast = { query: string; key: string | null };

type Row = { key: string; run: () => void; body: ReactNode };

/**
 * Search (Ctrl+K and the row of the chat list; T-224, T-372.15): one list of chats, commands, what is said in the chats, and
 * sessions from elsewhere, with a single highlighted row; Enter runs it, arrows wrap, Esc / click outside / Ctrl+K close.
 */
export function QuickOpen(props: {
  threads: ChatThread[];
  activeId: string;
  onOpenChat: (id: string) => void;
  /** Commands that do something now. */
  commands: MenuCmd[];
  onCommand: (cmd: MenuCmd) => void;
  /** Look in the messages (core `session.search`); missing = the core is off. */
  searchMessages?: (query: string, sessionIds: string[]) => Promise<SearchResult>;
  onOpenHit: (threadId: string, hit: SearchHit, query: string) => void;
  /** Sessions of Claude desktop / terminal. */
  external?: { items: ExternalItem[]; onOpen: (item: ExternalItem) => void };
  /** Kept while the app runs: opened again, the box is as it was left. */
  last: MutableRefObject<QuickLast>;
  onClose: () => void;
}) {
  const tr = useT();
  const { activeId, onOpenChat, onCommand, onOpenHit, onClose, last } = props;
  /** As they were when the box opened: a row must not change under the highlight, nor the search start again with each token of an answer. */
  const [can] = useState(props.commands);
  const [threads] = useState(props.threads);
  const [search] = useState(() => props.searchMessages);
  const [query, setQuery] = useState(last.current.query);
  /** Null: the first row. */
  const [key, setKey] = useState(last.current.key);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const chats = useMemo(() => quickChats(threads, activeId, query, (t) => shownTitle(t.title, tr)), [threads, activeId, query, tr]);
  const commands = useMemo(() => quickCommands(query, can, tr), [query, can, tr]);
  const msgs = useMessageSearch(search, threads, query);
  const late = msgs.status === "loading";
  // Below the messages, so not before those are there: nothing on screen moves away under the pointer.
  const external = useMemo(() => (late ? [] : quickExternal(props.external?.items ?? [], query)), [late, props.external?.items, query]);

  const groups: { name: string; rows: Row[]; note?: string }[] = [
    {
      name: tr("quick.chats"),
      rows: chats.map((c) => ({
        key: "chat:" + c.id,
        run: () => onOpenChat(c.id),
        body: (
          <>
            <MessageSquare size={14} aria-hidden />
            <span className="quick-label">{c.title}</span>
            {c.archived ? <small className="quick-tag">{tr("quick.archived")}</small> : null}
            <small className="quick-keys">{c.project}</small>
          </>
        ),
      })),
    },
    {
      name: tr("quick.commands"),
      rows: commands.map((c) => ({
        key: "cmd:" + c.cmd,
        run: () => onCommand(c.cmd),
        body: (
          <>
            <span className="quick-label">{c.label}</span>
            {shortcutLabel(c.cmd) ? <small className="quick-keys">{shortcutLabel(c.cmd)}</small> : null}
          </>
        ),
      })),
    },
    {
      name: tr("quick.messages"),
      rows:
        msgs.status !== "done"
          ? []
          : msgs.rows.map(({ key, hit, thread }) => ({
              key,
              run: () => onOpenHit(thread.id, hit, query),
              body: (
                <span className="quick-hit">
                  <span className="quick-hit-head">
                    <strong>{shownTitle(thread.title, tr)}</strong>
                    {thread.archived ? <small className="quick-tag">{tr("quick.archived")}</small> : null}
                    <small>{tr(hit.role === "user" ? "history.hitYou" : "history.hitAi")}</small>
                    <small>{folderName(thread.workspace)}</small>
                  </span>
                  <span className="quick-hit-text">
                    {hit.before}
                    <mark>{hit.match}</mark>
                    {hit.after}
                  </span>
                </span>
              ),
            })),
      note:
        msgs.status === "loading"
          ? tr("history.searchingMessages")
          : msgs.status === "error"
            ? tr("history.searchFailed")
            : msgs.status === "done" && msgs.truncated
              ? tr("history.hitsTruncated", { count: msgs.rows.length })
              : undefined,
    },
    {
      name: tr("chats.external"),
      rows: external.map((x) => ({
        key: "ext:" + x.backend_session_id,
        run: () => props.external?.onOpen(x),
        body: (
          <>
            <TerminalSquare size={14} aria-hidden />
            <span className="quick-label">{x.title || tr("external.untitled")}</span>
            <small className="quick-keys">{folderName(x.workspace)}</small>
          </>
        ),
      })),
    },
  ];
  const rows = groups.flatMap((g) => g.rows);
  const sel = rowOf(rows.map((r) => r.key), key, late);
  const rowId = (i: number) => "quick-row-" + i;

  // Nothing typed: next time the box starts afresh, or Enter would go to the chat that is open by then.
  last.current = query.trim() ? { query, key: rows[sel]?.key ?? key } : { query: "", key: null };

  // Focus returns to where it was only when the box is dismissed; picking a chat lets the app focus its composer.
  const openerRef = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  const pickedRef = useRef(false);
  useEffect(() => {
    inputRef.current?.focus();
    // What was typed last time goes with the first key.
    inputRef.current?.select();
    return () => {
      const o = openerRef.current;
      if (!pickedRef.current && o && document.contains(o)) o.focus();
    };
  }, []);

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [sel, query]);

  const run = (i: number) => {
    const r = rows[i];
    if (!r) return;
    pickedRef.current = true;
    last.current = query.trim() ? { query, key: r.key } : last.current;
    onClose();
    r.run();
  };

  // Capture phase: App's own key handler stands down while a modal is open, and the focused control must not see these keys.
  const step = (by: 1 | -1) => {
    const n = rows.length;
    if (n) setKey(rows[sel < 0 ? (by > 0 ? 0 : n - 1) : (sel + by + n) % n]!.key);
  };
  const doRef = useRef({ step, enter: () => run(sel) });
  doRef.current = { step, enter: () => run(sel) };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === "KeyK")) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        doRef.current.step(e.key === "ArrowDown" ? 1 : -1);
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        // The Enter that ends a word of an input method (Vietnamese, Japanese) is not one for the list.
        if (!e.isComposing) doRef.current.enter();
      } else if (e.key === "Tab") {
        e.preventDefault(); // focus stays in the box
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  let n = 0;
  return (
    <div className="quick-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="quick-box" role="dialog" aria-modal="true" aria-label={tr("quick.title")}>
        <div className="quick-input">
          <Search size={14} aria-hidden />
          <input
            ref={inputRef}
            value={query}
            placeholder={tr("quick.placeholder")}
            role="combobox"
            aria-expanded="true"
            aria-controls="quick-list"
            aria-activedescendant={sel < 0 ? undefined : rowId(sel)}
            aria-label={tr("quick.title")}
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value);
              setKey(null);
            }}
          />
        </div>
        <div className="quick-list" id="quick-list" role="listbox" ref={listRef}>
          {groups.map((g) =>
            g.rows.length || g.note ? (
              <section key={g.name} role="group" aria-label={g.name}>
                <div className="quick-group">{g.name}</div>
                {g.rows.map((r) => {
                  const i = n++;
                  return (
                    <div
                      key={r.key}
                      id={rowId(i)}
                      role="option"
                      aria-selected={i === sel}
                      className="quick-row"
                      // A list that grows under a still pointer sends a move of its own, which goes nowhere.
                      onMouseMove={(e) => i !== sel && (e.movementX || e.movementY) && setKey(r.key)}
                      onClick={() => run(i)}
                    >
                      {r.body}
                    </div>
                  );
                })}
                {g.note ? <p className="quick-note">{g.note}</p> : null}
              </section>
            ) : null,
          )}
          {!rows.length && !groups.some((g) => g.note) ? <div className="quick-empty">{tr("quick.none")}</div> : null}
        </div>
      </div>
    </div>
  );
}
