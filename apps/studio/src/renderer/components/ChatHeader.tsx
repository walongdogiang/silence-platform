import { MoreHorizontal } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useT } from "../i18n";
import type { ChatThread } from "../models";
import { shownTitle, threadMarkdown } from "./ChatHistoryPanel";
import { RenameBox } from "./ChatRow";
import { chatActions, ChatMenu, copyText, type ChatDoes } from "./chatMenu";
import { DeleteChatDialog } from "./DeleteChatDialog";

/**
 * Head of the conversation (T-372.5): the open chat's name and its ⋯, the same menu as its row in the list; the rest of the strip
 * moves the window. A page in place of the conversation, or a chat without a message, has a name only.
 */
export function ChatHeader(props: {
  /** `ShowChats` while the chat list is away. */
  lead?: ReactNode;
  /** Name of the project, while no list says it. */
  project?: string;
  title: string;
  /** The open chat, once it has a message. */
  chat?: ChatThread;
  /** Its messages as they are on screen. */
  lines: ChatThread["lines"];
  does: ChatDoes;
  running: boolean;
  /** What had the focus here is gone. */
  onFocusLost: () => void;
}) {
  const t = useT();
  const { chat, does } = props;
  const more = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<DOMRect | null>(null);
  /** Chat being renamed, or about to be deleted: by id, so that neither goes over to a chat opened meanwhile. */
  const [renaming, setRenaming] = useState("");
  const [deleting, setDeleting] = useState("");
  // Another chat came on screen (Ctrl+Tab, F8, a notice): the menu was not opened for that one, and the name box must not be there,
  // with the focus, when this one comes back. While rendering, not in an effect: two quick keys brought the box back for a moment,
  // and it took the focus away with it.
  const [shown, setShown] = useState(chat?.id);
  if (shown !== chat?.id) {
    setShown(chat?.id);
    setMenu(null);
    setRenaming("");
  }
  const close = (refocus: boolean) => {
    setMenu(null);
    if (refocus) more.current?.focus();
  };
  return (
    <header className="col-head chat-head">
      {props.lead}
      {props.project ? <span className="chat-head-project">{props.project} /</span> : null}
      {chat && renaming === chat.id ? (
        <RenameBox
          title={chat.title}
          onDone={(title, byKey) => {
            setRenaming("");
            if (title) does.onRename(chat.id, title);
            if (byKey) props.onFocusLost();
          }}
        />
      ) : (
        <h1 className={chat ? "chat-name" : ""} title={chat ? t("shell.renameTip", { title: props.title }) : undefined} onDoubleClick={() => chat && setRenaming(chat.id)}>
          {props.title}
        </h1>
      )}
      {chat ? (
        <button
          ref={more}
          type="button"
          className={`chrome-icon${menu ? " on" : ""}`}
          title={t("history.more")}
          aria-haspopup="menu"
          aria-expanded={Boolean(menu)}
          onMouseDown={(e) => {
            // A mousedown outside the open menu closes it; the click must not open it again.
            if (menu) e.stopPropagation();
          }}
          onClick={(e) => (menu ? close(false) : setMenu(e.currentTarget.getBoundingClientRect()))}
        >
          <MoreHorizontal size={18} />
        </button>
      ) : null}
      {chat && menu ? (
        <ChatMenu
          anchor={menu}
          label={t("history.more")}
          onClose={close}
          items={chatActions(chat, t, does, {
            wrap: (fn, refocus = true) => () => {
              close(refocus);
              fn();
            },
            rename: () => setRenaming(chat.id),
            copy: (what) => copyText(what === "id" ? chat.sessionId : threadMarkdown({ title: shownTitle(chat.title, t), lines: props.lines })),
            remove: () => setDeleting(chat.id),
          })}
        />
      ) : null}
      {chat && deleting === chat.id ? (
        <DeleteChatDialog
          title={shownTitle(chat.title, t)}
          turns={props.lines.filter((l) => l.kind === "user").length}
          running={props.running}
          onCancel={() => {
            setDeleting("");
            more.current?.focus();
          }}
          onDelete={() => {
            setDeleting("");
            does.onDelete(chat.id);
          }}
          onArchive={
            does.onArchive && !chat.archived
              ? () => {
                  setDeleting("");
                  does.onArchive?.(chat.id, true);
                }
              : undefined
          }
        />
      ) : null}
    </header>
  );
}
