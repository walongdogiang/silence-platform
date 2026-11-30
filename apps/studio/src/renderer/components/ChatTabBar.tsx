import { MessageSquare, PanelRight, Plus, X } from "lucide-react";
import { useState } from "react";
import { useT } from "../i18n";
import type { ChatThread } from "../models";
import { shownTitle, threadMarkdown } from "./ChatHistoryPanel";
import {
  archiveItem,
  ChatMenu,
  closeTargets,
  copyMarkdownItem,
  copySessionIdItem,
  forkItem,
  pinItem,
  renameItem,
  type CloseMode,
  type MenuItem,
} from "./chatMenu";

export function ChatTabBar(props: {
  tabs: ChatThread[];
  activeId: string;
  canNew: boolean;
  onNew: () => void;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  /** Close several tabs at once (menu: others / right / all). */
  onCloseMany: (ids: string[]) => void;
  onRename: (id: string, title: string) => void;
  onPin: (id: string, pinned: boolean) => void;
  onArchive: (id: string, archived: boolean) => void;
  onFork: (id: string) => void;
  /** A turn is running: Fork is locked, same as in the history menu. */
  forkDisabled?: boolean;
  historyHidden?: boolean;
  onToggleHistory?: () => void;
}) {
  const tr = useT();
  const [menu, setMenu] = useState<{ id: string; at: { x: number; y: number }; trigger: HTMLElement } | null>(null);
  const [editingId, setEditingId] = useState("");
  const [draft, setDraft] = useState("");

  function closeMenu(refocus: boolean) {
    if (refocus) menu?.trigger.focus();
    setMenu(null);
  }

  function startRename(t: ChatThread) {
    setEditingId(t.id);
    setDraft(t.title);
  }

  function commitRename() {
    const id = editingId;
    if (!id) return;
    const t = props.tabs.find((x) => x.id === id);
    setEditingId("");
    if (t && draft.trim() && draft.trim() !== t.title) props.onRename(id, draft);
  }

  function menuItems(t: ChatThread): MenuItem[] {
    const done = (fn: () => void) => () => {
      closeMenu(false);
      fn();
    };
    const close = (mode: CloseMode) =>
      done(() => {
        const ids = closeTargets(
          props.tabs.map((x) => x.id),
          t.id,
          mode,
        );
        if (ids.length) props.onCloseMany(ids);
      });
    const copy = (text: string) => void navigator.clipboard?.writeText(text).catch(() => {});
    const isLast = props.tabs[props.tabs.length - 1]?.id === t.id;
    const only = props.tabs.length === 1;
    const closeItem = (id: string, label: string, mode: CloseMode, disabled = false): MenuItem => ({
      id,
      label,
      icon: <X size={14} />,
      disabled,
      run: close(mode),
    });
    return [
      renameItem(tr, done(() => startRename(t))),
      forkItem(tr, props.forkDisabled, done(() => props.onFork(t.id))),
      pinItem(t, tr, done(() => props.onPin(t.id, !t.pinned))),
      "divider",
      copyMarkdownItem(tr, done(() => copy(threadMarkdown({ title: shownTitle(t.title, tr), lines: t.lines })))),
      copySessionIdItem(t, tr, done(() => copy(t.sessionId))),
      "divider",
      closeItem("close", tr("tabs.close"), "self"),
      closeItem("others", tr("tabs.closeOthers"), "others", only),
      closeItem("right", tr("tabs.closeRight"), "right", isLast),
      closeItem("all", tr("tabs.closeAll"), "all"),
      "divider",
      archiveItem(t, tr, done(() => props.onArchive(t.id, !t.archived))),
    ];
  }

  const menuTab = menu ? props.tabs.find((t) => t.id === menu.id) : undefined;
  return (
    <div className="chat-tabs" aria-label={tr("tabs.label")}>
      <div className="chat-tab-list" role="tablist">
        {props.tabs.map((t) => (
          <div
            key={t.id}
            className={`chat-tab ${t.id === props.activeId ? "active" : ""}`}
            role="tab"
            aria-selected={t.id === props.activeId}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({
                id: t.id,
                at: { x: e.clientX, y: e.clientY },
                trigger: e.currentTarget.querySelector<HTMLElement>(".chat-tab-open") ?? e.currentTarget,
              });
            }}
            onMouseDown={(e) => {
              // Middle button would start browser autoscroll; it closes the tab instead (onAuxClick).
              if (e.button === 1) e.preventDefault();
            }}
            onAuxClick={(e) => {
              if (e.button !== 1) return;
              e.preventDefault();
              props.onClose(t.id);
            }}
          >
            {editingId === t.id ? (
              <div className="chat-tab-rename">
                <input
                  autoFocus
                  value={draft}
                  aria-label={tr("tabs.rename")}
                  maxLength={80}
                  onChange={(e) => setDraft(e.target.value)}
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitRename();
                    else if (e.key === "Escape") setEditingId("");
                  }}
                />
              </div>
            ) : (
              <button
                type="button"
                className="chat-tab-open"
                title={shownTitle(t.title, tr)}
                onClick={() => props.onSelect(t.id)}
                onDoubleClick={() => startRename(t)}
              >
                <MessageSquare size={14} strokeWidth={1.75} />
                <span>{shownTitle(t.title, tr)}</span>
              </button>
            )}
            <button
              type="button"
              className="chat-tab-close"
              title={tr("tabs.close")}
              aria-label={tr("tabs.closeNamed", { title: shownTitle(t.title, tr) })}
              onClick={(e) => {
                e.stopPropagation();
                props.onClose(t.id);
              }}
            >
              <X size={12} strokeWidth={2} />
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        className="chat-tab-new"
        disabled={!props.canNew}
        title={tr("history.newAgent")}
        onClick={props.onNew}
      >
        <Plus size={15} strokeWidth={1.75} />
      </button>
      {props.historyHidden && props.onToggleHistory ? (
        <button
          type="button"
          className="chat-tab-new"
          title={tr("shell.toggleAgents")}
          aria-label={tr("shell.showAgents")}
          onClick={props.onToggleHistory}
        >
          <PanelRight size={15} strokeWidth={1.75} />
        </button>
      ) : null}
      {menu && menuTab ? <ChatMenu anchor={menu.at} items={menuItems(menuTab)} onClose={closeMenu} /> : null}
    </div>
  );
}
