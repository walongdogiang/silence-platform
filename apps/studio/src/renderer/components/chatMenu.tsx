import { Archive, ArchiveRestore, Check, CircleDot, FileText, FolderOpen, GitFork, GitPullRequest, Hash, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { T } from "../i18n";
import type { ChatThread } from "../models";

/** Items of the menus that hang on a button: a chat's ⋯, More, the filter of the list. */
export type MenuItem =
  | "divider"
  | {
      id: string;
      label: string;
      /** Muted second line (the attention list puts the AI's question here, T-177). */
      detail?: string;
      icon: ReactNode;
      kbd?: string;
      /** Muted at the right: a key that works without the menu, or how it stands. */
      note?: string;
      danger?: boolean;
      disabled?: boolean;
      /** A switch: on or off. Missing = an ordinary item. */
      checked?: boolean;
      run: () => void;
    };

/** A button's rect (menu hangs under it, right-aligned) or a pointer position (menu opens at the point). */
export type MenuAnchor = DOMRect | { x: number; y: number };

function isRect(a: MenuAnchor): a is DOMRect {
  return "bottom" in a;
}

/** Fixed position next to the anchor (never clipped by a scroller); flips up / left near the window edge. */
export function ChatMenu(props: { anchor: MenuAnchor; items: MenuItem[]; onClose: (refocus: boolean) => void; className?: string; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ position: "fixed", top: 0, left: 0, visibility: "hidden" });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = el.offsetHeight;
    const w = el.offsetWidth;
    const a = props.anchor;
    if (isRect(a)) {
      // Under the button, its right edges in line; a button near the left edge of the window has no room for that.
      const right = Math.max(8, Math.min(window.innerWidth - a.right, window.innerWidth - 8 - w));
      const below = a.bottom + 4 + h <= window.innerHeight - 8;
      setPos(
        below
          ? { position: "fixed", top: a.bottom + 4, right }
          : { position: "fixed", top: Math.max(8, a.top - 4 - h), right },
      );
    } else {
      setPos({
        position: "fixed",
        top: Math.max(8, Math.min(a.y, window.innerHeight - 8 - h)),
        left: Math.max(8, Math.min(a.x, window.innerWidth - 8 - w)),
      });
    }
    el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [props.anchor]);

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) props.onClose(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") {
        e.preventDefault();
        props.onClose(true);
        return;
      }
      // The focus went to a text box while the menu was open: what is typed there is text, not a letter of the menu.
      if (e.target instanceof HTMLElement && !ref.current?.contains(e.target) && e.target.matches("input, textarea")) return props.onClose(false);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const btns = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
        if (!btns.length) return;
        const i = btns.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.key === "ArrowDown" ? (i + 1) % btns.length : (i - 1 + btns.length) % btns.length;
        btns[next]?.focus();
        return;
      }
      const key = e.key.toUpperCase();
      const hit = props.items.find((x) => x !== "divider" && x.kbd === key && !x.disabled);
      if (hit && hit !== "divider") {
        e.preventDefault();
        hit.run();
      }
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [props]);

  return (
    <div ref={ref} className={`history-menu${props.className ? ` ${props.className}` : ""}`} role="menu" aria-label={props.label} style={pos}>
      {props.items.map((x, i) =>
        x === "divider" ? (
          <hr key={`d${i}`} className="history-menu-sep" />
        ) : (
          <button
            key={x.id}
            type="button"
            role={x.checked === undefined ? "menuitem" : "menuitemcheckbox"}
            aria-checked={x.checked}
            className={`history-menu-item${x.danger ? " danger" : ""}${x.detail ? " has-desc" : ""}`}
            disabled={x.disabled}
            onClick={x.run}
          >
            {x.icon}
            {x.detail ? (
              <span className="msg-menu-text">
                <span>{x.label}</span>
                <span className="msg-menu-desc">{x.detail}</span>
              </span>
            ) : (
              <span>{x.label}</span>
            )}
            {x.kbd ? <kbd>{x.kbd}</kbd> : x.note ? <kbd>{x.note}</kbd> : x.checked ? <Check size={18} className="history-menu-check" aria-hidden /> : <i />}
          </button>
        ),
      )}
    </div>
  );
}

/** What can be done with a chat, by its id. A missing one is not offered: the core is off, or there is no VS Code. */
export type ChatDoes = {
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onPin?: (id: string, pinned: boolean) => void;
  onMarkUnread?: (id: string, unread: boolean) => void;
  onArchive?: (id: string, archived: boolean) => void;
  onFork?: (id: string) => void;
  /** A turn runs: Fork is locked. */
  forkDisabled?: boolean;
  /** Open the folder the chat works in, in VS Code. */
  onOpenFolder?: (id: string) => void;
  /** Attach a PR opened outside the chat (T-194). */
  onAttachPr?: (id: string) => void;
};

/** What the place of the menu does itself. `wrap` closes the menu first; `refocus` false: something else takes the focus. */
export type ChatMenuPlace = {
  wrap: (fn: () => void, refocus?: boolean) => () => void;
  rename: () => void;
  copy: (what: "markdown" | "id") => void;
  remove: () => void;
};

/** The ⋯ of a chat, the same in the list and in the head of the conversation (T-372.5). Its PRs have their own menu, in the details. */
export function chatActions(c: Pick<ChatThread, "id" | "sessionId" | "pinned" | "unread" | "archived">, tr: T, does: ChatDoes, at: ChatMenuPlace): MenuItem[] {
  const size = 18;
  const groups: (Exclude<MenuItem, "divider"> | false | undefined)[][] = [
    [
      does.onPin && !c.archived && { id: "pin", label: tr(c.pinned ? "history.unpin" : "history.pin"), icon: c.pinned ? <PinOff size={size} /> : <Pin size={size} />, kbd: "P", run: at.wrap(() => does.onPin?.(c.id, !c.pinned)) },
      { id: "rename", label: tr("history.renameShort"), icon: <Pencil size={size} />, kbd: "R", run: at.wrap(at.rename) },
      does.onMarkUnread && { id: "unread", label: tr(c.unread ? "history.markRead" : "history.markUnread"), icon: <CircleDot size={size} />, kbd: "U", run: at.wrap(() => does.onMarkUnread?.(c.id, !c.unread)) },
    ],
    [
      does.onFork && { id: "fork", label: tr("history.fork"), icon: <GitFork size={size} />, kbd: "F", disabled: does.forkDisabled, run: at.wrap(() => does.onFork?.(c.id)) },
      does.onOpenFolder && { id: "folder", label: tr("menu.openFolderInVsCode"), icon: <FolderOpen size={size} />, run: at.wrap(() => does.onOpenFolder?.(c.id)) },
      does.onAttachPr && { id: "attach-pr", label: tr("history.attachPr"), icon: <GitPullRequest size={size} />, disabled: !c.sessionId, run: at.wrap(() => does.onAttachPr?.(c.id)) },
    ],
    [
      { id: "md", label: tr("history.copyMarkdown"), icon: <FileText size={size} />, run: at.wrap(() => at.copy("markdown")) },
      { id: "sid", label: tr("history.copySessionId"), icon: <Hash size={size} />, disabled: !c.sessionId, run: at.wrap(() => at.copy("id")) },
    ],
    [
      does.onArchive && { id: "archive", label: tr(c.archived ? "history.unarchive" : "history.archive"), icon: c.archived ? <ArchiveRestore size={size} /> : <Archive size={size} />, kbd: "A", run: at.wrap(() => does.onArchive?.(c.id, !c.archived)) },
      { id: "delete", label: `${tr("history.deleteShort")}…`, icon: <Trash2 size={size} />, kbd: "D", danger: true, run: at.wrap(at.remove, false) },
    ],
  ];
  return groups.map((g) => g.filter((x): x is Exclude<MenuItem, "divider"> => Boolean(x))).filter((g) => g.length).flatMap((g, i): MenuItem[] => (i ? ["divider", ...g] : g));
}

export const copyText = (text: string): Promise<boolean> => navigator.clipboard?.writeText(text).then(() => true, () => false) ?? Promise.resolve(false);
