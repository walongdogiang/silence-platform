import { Archive, ArchiveRestore, Check, ExternalLink, FileText, GitFork, GitPullRequest, Hash, Pencil, Pin, PinOff, Unlink } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { T } from "../i18n";
import type { ChatThread } from "../models";
import type { PrInfo } from "../types";

/** Menu shared by the history list (⋯) and the chat tabs (right-click). */
export type MenuItem =
  | "divider"
  | {
      id: string;
      label: string;
      /** Muted second line (the attention list puts the AI's question here, T-177). */
      detail?: string;
      icon: ReactNode;
      kbd?: string;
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
      const right = Math.max(8, window.innerWidth - a.right);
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
            {x.kbd ? <kbd>{x.kbd}</kbd> : x.checked ? <Check size={18} className="history-menu-check" aria-hidden /> : <i />}
          </button>
        ),
      )}
    </div>
  );
}

// Item builders: one chat action each, so the history ⋯ menu and the tab menu stay identical and
// only differ in order and extras. `run` is already wrapped by the caller (closes the menu first).

export function pinItem(t: Pick<ChatThread, "pinned">, tr: T, run: () => void): MenuItem {
  return {
    id: "pin",
    label: tr(t.pinned ? "history.unpin" : "history.pin"),
    icon: t.pinned ? <PinOff size={18} /> : <Pin size={18} />,
    kbd: "P",
    run,
  };
}

export function renameItem(tr: T, run: () => void): MenuItem {
  return { id: "rename", label: tr("history.renameShort"), icon: <Pencil size={18} />, kbd: "R", run };
}

export function forkItem(tr: T, disabled: boolean | undefined, run: () => void): MenuItem {
  return { id: "fork", label: tr("history.fork"), icon: <GitFork size={18} />, kbd: "F", disabled, run };
}

/** History ⋯ only (T-194): attach a PR opened outside the chat; needs the core's chat id. */
export function attachPrItem(t: Pick<ChatThread, "sessionId">, tr: T, run: () => void): MenuItem {
  return { id: "attach-pr", label: tr("history.attachPr"), icon: <GitPullRequest size={18} />, disabled: !t.sessionId, run };
}

/** History ⋯ only (T-372.3): the page of the chat's most important PR; the details column has them all. */
export function openPrItems(prs: PrInfo[] | undefined, tr: T, run: (url: string) => () => void): MenuItem[] {
  const p = prs?.[0];
  return p ? [{ id: "open-pr", label: tr("history.openPr", { pr: `#${p.number}` }), icon: <ExternalLink size={18} />, run: run(p.url) }] : [];
}

/**
 * History ⋯ only (T-259): one Detach per PR of the chat, right after Attach PR…; it acts at once (attach the link
 * again to undo). By number, not in the badge's order: that one follows the PRs' state, so a row could move under
 * the pointer while the menu is open. Two PRs with one number (a fork's and the original repo's) also show their repo.
 */
export function detachPrItems(prs: PrInfo[] | undefined, tr: T, run: (url: string) => () => void): MenuItem[] {
  if (!prs) return [];
  return [...prs].sort((a, b) => a.number - b.number || a.url.localeCompare(b.url)).map((p) => {
    const twin = prs.some((x) => x !== p && x.number === p.number);
    return { id: `detach-pr:${p.url}`, label: tr("history.detachPr", { pr: `${twin ? p.repo : ""}#${p.number}` }), icon: <Unlink size={18} />, run: run(p.url) };
  });
}

export function copyMarkdownItem(tr: T, run: () => void): MenuItem {
  return { id: "md", label: tr("history.copyMarkdown"), icon: <FileText size={18} />, run };
}

export function copySessionIdItem(t: Pick<ChatThread, "sessionId">, tr: T, run: () => void): MenuItem {
  return { id: "sid", label: tr("history.copySessionId"), icon: <Hash size={18} />, disabled: !t.sessionId, run };
}

export function archiveItem(t: Pick<ChatThread, "archived">, tr: T, run: () => void): MenuItem {
  return {
    id: "archive",
    label: tr(t.archived ? "history.unarchive" : "history.archive"),
    icon: t.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />,
    kbd: "A",
    run,
  };
}

export type CloseMode = "self" | "others" | "right" | "all";

/** Tab ids to close for a tab-menu "Close…" entry; `tabIds` is the tab order left → right. */
export function closeTargets(tabIds: string[], id: string, mode: CloseMode): string[] {
  const i = tabIds.indexOf(id);
  if (i < 0) return [];
  switch (mode) {
    case "self":
      return [id];
    case "others":
      return tabIds.filter((x) => x !== id);
    case "right":
      return tabIds.slice(i + 1);
    case "all":
      return [...tabIds];
  }
}
