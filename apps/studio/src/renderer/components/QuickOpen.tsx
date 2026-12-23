import { useEffect, useMemo, useRef, useState } from "react";
import { MessageSquare, Search } from "lucide-react";
import { useT } from "../i18n";
import { shortcutLabel } from "../appMenu";
import { quickChats, quickCommands, type QuickCmd } from "../quickOpen";
import { shownTitle } from "./ChatHistoryPanel";
import type { ChatThread } from "../models";

/**
 * Ctrl+K quick open (T-224): type to find a chat of this folder or one of four commands, Enter runs it.
 * One list (chats, then commands) with a single highlighted row; arrows wrap, Esc / click outside / Ctrl+K close.
 */
export function QuickOpen(props: {
  threads: ChatThread[];
  workspace: string;
  activeId: string;
  onOpenChat: (id: string) => void;
  onCommand: (cmd: QuickCmd) => void;
  onClose: () => void;
}) {
  const tr = useT();
  const { threads, workspace, activeId, onOpenChat, onCommand, onClose } = props;
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const chats = useMemo(
    () => quickChats(threads, workspace, activeId, query, (t) => shownTitle(t.title, tr)),
    [threads, workspace, activeId, query, tr],
  );
  const commands = useMemo(() => quickCommands(query, Boolean(workspace), tr), [query, workspace, tr]);
  const rows = [
    ...chats.map((c) => ({ key: "chat:" + c.id, run: () => onOpenChat(c.id) })),
    ...commands.map((c) => ({ key: "cmd:" + c.cmd, run: () => onCommand(c.cmd) })),
  ];
  const sel = Math.min(index, Math.max(rows.length - 1, 0));

  // Focus returns to where it was only when the box is dismissed; picking a chat lets the app focus its composer.
  const openerRef = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  const pickedRef = useRef(false);
  useEffect(() => {
    inputRef.current?.focus();
    return () => {
      const o = openerRef.current;
      if (!pickedRef.current && o && document.contains(o)) o.focus();
    };
  }, []);

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [sel, rows.length]);

  const run = (i: number) => {
    const r = rows[i];
    if (!r) return;
    pickedRef.current = true;
    onClose();
    r.run();
  };

  // Capture phase: App's own key handler stands down while a modal is open, and the focused control must not see these keys.
  const runRef = useRef(run);
  runRef.current = run;
  const stateRef = useRef({ sel, n: rows.length });
  stateRef.current = { sel, n: rows.length };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { sel: s, n } = stateRef.current;
      if (e.key === "Escape" || (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === "KeyK")) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        if (n) setIndex((e.key === "ArrowDown" ? s + 1 : s - 1 + n) % n);
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        runRef.current(s);
      } else if (e.key === "Tab") {
        e.preventDefault(); // focus stays in the box
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const keysOf: Record<QuickCmd, string | undefined> = {
    newChat: shortcutLabel("newChat"),
    settings: shortcutLabel("settings"),
    terminal: shortcutLabel("terminal"),
    preview: shortcutLabel("togglePreview"),
  };
  const empty = rows.length === 0;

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
            aria-activedescendant={empty ? undefined : "quick-row-" + sel}
            aria-label={tr("quick.title")}
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
          />
        </div>
        <div className="quick-list" id="quick-list" role="listbox" ref={listRef}>
          {chats.length ? <div className="quick-group">{tr("quick.chats")}</div> : null}
          {chats.map((c, i) => (
            <div
              key={c.id}
              id={"quick-row-" + i}
              role="option"
              aria-selected={i === sel}
              className="quick-row"
              onMouseMove={() => i !== sel && setIndex(i)}
              onClick={() => run(i)}
            >
              <MessageSquare size={14} aria-hidden />
              <span className="quick-label">{c.title}</span>
              {c.archived ? <small className="quick-keys">{tr("quick.archived")}</small> : null}
            </div>
          ))}
          {commands.length ? <div className="quick-group">{tr("quick.commands")}</div> : null}
          {commands.map((c, j) => {
            const i = chats.length + j;
            return (
              <div
                key={c.cmd}
                id={"quick-row-" + i}
                role="option"
                aria-selected={i === sel}
                className="quick-row"
                onMouseMove={() => i !== sel && setIndex(i)}
                onClick={() => run(i)}
              >
                <span className="quick-label">{c.label}</span>
                {keysOf[c.cmd] ? <small className="quick-keys">{keysOf[c.cmd]}</small> : null}
              </div>
            );
          })}
          {empty ? <div className="quick-empty">{tr("quick.none")}</div> : null}
        </div>
      </div>
    </div>
  );
}
