import { Archive, ArchiveRestore, ChevronDown, ChevronRight, MoreHorizontal, Pin } from "lucide-react";
import { useRef, useState } from "react";
import type { ChatRowData } from "../chatList";
import { useT } from "../i18n";
import { PR_TONE, prKind, prTip } from "../prBadge";
import type { PrInfo } from "../types";
import { CARD_ID } from "./ChatCard";
import { ChatDot } from "./ChatDot";
import { shownTitle, TITLE_MAX } from "./ChatHistoryPanel";
import { PrIcon } from "./PrIcon";

/**
 * One chat in the list (T-372.3): its name with all the room there is, then a slot of one width for the PR and the dot, so
 * these stand in a column at every width of the list. Under the pointer the slot gives its place to Archive and ⋯.
 */
export function ChatRow(props: {
  row: ChatRowData;
  active: boolean;
  menuOpen: boolean;
  /** Being renamed: called with the new name, or null when nothing changes. `byKey`: ended by Enter or Esc, so the focus is nowhere. */
  onRenamed?: (title: string | null, byKey: boolean) => void;
  copied: boolean;
  /** Its card is on screen. */
  described: boolean;
  prs?: PrInfo[];
  onOpen: () => void;
  onRename: () => void;
  onFold: () => void;
  onArchive?: () => void;
  onMenu: (trigger: HTMLElement) => void;
  /** The pointer or the keyboard is on the row (its element), or not on what the card is about (null). */
  onPoint: (row: HTMLElement | null) => void;
}) {
  const t = useT();
  const { thread, child, kids, folded, dot } = props.row;
  const title = shownTitle(thread.title, t);
  const cls = ["history-item", props.active && "active", props.menuOpen && "menu-open", thread.archived && "archived", child && "child"].filter(Boolean).join(" ");
  if (props.onRenamed)
    return (
      <div className={`${cls} renaming`} data-chat={thread.id}>
        <RenameBox title={thread.title} onDone={props.onRenamed} />
      </div>
    );
  const pr = props.prs?.[0];
  const fold = folded ? t(kids === 1 ? "chats.unfoldOne" : "chats.unfold", { count: kids }) : t("chats.fold");
  return (
    <div
      className={cls}
      data-chat={thread.id}
      onPointerOver={(e) => {
        const own = e.target as Element;
        props.onPoint(own.closest(".history-acts, .history-fold") ? null : e.currentTarget);
      }}
      onPointerLeave={() => props.onPoint(null)}
    >
      <button
        type="button"
        className="history-open"
        aria-current={props.active || undefined}
        aria-describedby={props.described ? CARD_ID : undefined}
        onClick={props.onOpen}
        onDoubleClick={props.onRename}
        onFocus={(e) => e.currentTarget.matches(":focus-visible") && props.onPoint(e.currentTarget.parentElement)}
        onBlur={() => props.onPoint(null)}
      >
        {/* Under its chat a fork needs no "Fork · ": the place says it. */}
        <strong>{child ? title.replace(/^Fork · /, "") : title}</strong>
      </button>
      {kids ? (
        <button type="button" className="history-fold" title={fold} aria-label={fold} aria-expanded={!folded} onClick={props.onFold}>
          {folded ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>
      ) : null}
      {thread.pinned ? <Pin size={12} className="history-pin" role="img" aria-label={t("chats.pinned")} /> : null}
      {props.copied ? (
        <span className="history-copied" role="status">
          {t("common.copied")}
        </span>
      ) : pr || dot ? (
        <span className="history-slot">
          {pr ? (
            <span className={`history-pr tone-${PR_TONE[prKind(pr)]}${pr.checked_at === undefined ? " unread-pr" : ""}`} role="img" aria-label={prTip(props.prs!, t)}>
              <PrIcon kind={prKind(pr)} size={15} />
              {props.prs!.length > 1 ? <span>{props.prs!.length}</span> : null}
            </span>
          ) : (
            <span />
          )}
          <ChatDot dot={dot} quiet />
        </span>
      ) : null}
      <span className="history-acts">
        {props.onArchive ? (
          <button type="button" className="history-archive" title={t(thread.archived ? "history.unarchive" : "history.archive")} onClick={props.onArchive}>
            {thread.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />}
          </button>
        ) : null}
        <button
          type="button"
          className="history-more"
          title={t("history.more")}
          aria-label={t("history.more")}
          aria-haspopup="menu"
          aria-expanded={props.menuOpen}
          onMouseDown={(e) => {
            // Không để mousedown "ngoài menu" đóng rồi click mở lại.
            if (props.menuOpen) e.stopPropagation();
          }}
          onClick={(e) => props.onMenu(e.currentTarget)}
        >
          <MoreHorizontal size={18} />
        </button>
      </span>
    </div>
  );
}

function RenameBox(props: { title: string; onDone: (title: string | null, byKey: boolean) => void }) {
  const t = useT();
  const [draft, setDraft] = useState(props.title);
  /** Once: the box goes away with the focus in it, which can come back as a blur. */
  const over = useRef(false);
  const end = (title: string | null, byKey: boolean) => {
    if (over.current) return;
    over.current = true;
    props.onDone(title, byKey);
  };
  const commit = (byKey: boolean) => {
    const next = draft.trim();
    end(next && next !== props.title ? next : null, byKey);
  };
  return (
    <div className="history-rename">
      <input
        autoFocus
        value={draft}
        aria-label={t("history.rename")}
        maxLength={TITLE_MAX}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => commit(false)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            // Else the same key presses the row's button, which has the focus by then, and opens the chat.
            e.preventDefault();
            commit(true);
          }
          if (e.key === "Escape") {
            e.preventDefault();
            end(null, true);
          }
        }}
      />
    </div>
  );
}
