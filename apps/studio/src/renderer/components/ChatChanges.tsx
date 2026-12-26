import { ChevronRight, ExternalLink, FileDiff, Link, MoreHorizontal, RefreshCw, Unlink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { PR_TONE, prKind, prRow, prsNeedYou } from "../prBadge";
import type { PrInfo } from "../types";
import { ChatMenu, type MenuItem } from "./chatMenu";
import { PrIcon } from "./PrIcon";

const OPEN_KEY = "silence.shell.changesOpen";
/** PRs shown before "Show n more". */
const SHOWN = 3;

function savedOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) !== "0";
  } catch {
    return true;
  }
}

/**
 * The open chat's PRs, at the top of the history column (T-351.1). Give it `key={chat id}`: "Show n more" and
 * the menu belong to one chat, folded or not is kept for all. Words and colours come from `prBadge.ts`.
 */
export function ChatChanges(props: {
  /** Most important first (`prsByThread`). */
  prs: PrInfo[];
  /** "2m" for a time. */
  ago: (ts: number) => string;
  onOpen: (url: string) => void;
  /** Missing = the core is off. Resolves when the PR was read. */
  onRefresh?: (url: string) => Promise<void>;
  onDetach?: (url: string) => void;
}) {
  const tr = useT();
  const [open, setOpen] = useState(savedOpen);
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<{ url: string; anchor: DOMRect; trigger: HTMLElement } | null>(null);
  /** Short word on one PR's row: its link was copied, or it is being read. */
  const [note, setNote] = useState<{ url: string; kind: "copied" | "checking" } | null>(null);
  const head = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (note?.kind !== "copied") return;
    const id = window.setTimeout(() => setNote(null), 1500);
    return () => window.clearTimeout(id);
  }, [note]);

  if (!props.prs.length) return null;
  const shown = all ? props.prs : props.prs.slice(0, SHOWN);
  const more = props.prs.length - shown.length;
  const menuPr = menu && props.prs.find((p) => p.url === menu.url);

  function toggle() {
    setMenu(null);
    setOpen(!open);
    try {
      localStorage.setItem(OPEN_KEY, open ? "0" : "1");
    } catch {
      /* private mode: only this window remembers */
    }
  }

  function closeMenu(refocus: boolean) {
    if (refocus) menu?.trigger.focus();
    setMenu(null);
  }

  function items(p: PrInfo): MenuItem[] {
    // Focus goes back to ⋯: with focus on nothing, Esc would deny a waiting approval card.
    const done = (fn: () => void) => () => {
      closeMenu(true);
      fn();
    };
    const out: MenuItem[] = [
      { id: "open", label: tr("changes.openOnGitHub"), icon: <ExternalLink size={14} />, run: done(() => props.onOpen(p.url)) },
      { id: "files", label: tr("changes.viewOnGitHub"), icon: <FileDiff size={14} />, run: done(() => props.onOpen(`${p.url}/files`)) },
      {
        id: "copy",
        label: tr("changes.copyLink"),
        icon: <Link size={14} />,
        run: done(() => void navigator.clipboard?.writeText(p.url).then(() => setNote({ url: p.url, kind: "copied" })).catch(() => undefined)),
      },
    ];
    const refresh = props.onRefresh;
    if (refresh && p.state === "open")
      out.push({
        id: "refresh",
        label: tr("changes.refresh"),
        icon: <RefreshCw size={14} />,
        disabled: note?.kind === "checking",
        run: done(() => {
          setNote({ url: p.url, kind: "checking" });
          void refresh(p.url).finally(() => setNote((n) => (n?.url === p.url && n.kind === "checking" ? null : n)));
        }),
      });
    if (props.onDetach)
      out.push("divider", {
        id: "detach",
        label: tr("changes.detach"),
        icon: <Unlink size={14} />,
        run: () => {
          closeMenu(false);
          head.current?.focus();
          props.onDetach?.(p.url);
        },
      });
    return out;
  }

  function row(p: PrInfo) {
    const kind = prKind(p);
    const r = prRow(p, tr);
    const checked = p.checked_at === undefined ? "" : tr("changes.checked", { ago: props.ago(p.checked_at) });
    const name = p.title || p.repo;
    const word = note?.url === p.url ? tr(note.kind === "copied" ? "changes.copied" : "changes.checking") : "";
    return (
      <li key={p.url} className={`chat-pr${menu?.url === p.url ? " menu-open" : ""}`}>
        <span className={`chat-pr-icon tone-${PR_TONE[kind]}${p.checked_at === undefined ? " unread-pr" : ""}`}>
          <PrIcon kind={kind} size={14} />
        </span>
        <button
          type="button"
          className="chat-pr-title"
          title={[name, p.repo, checked].filter(Boolean).join(" · ")}
          aria-label={`#${p.number} ${name}, ${r.word} — ${tr("changes.openOnGitHub")}`}
          onClick={() => props.onOpen(p.url)}
        >
          {name}
        </button>
        <button
          type="button"
          className="chat-pr-more"
          title={tr("history.more")}
          aria-label={tr("changes.menu", { pr: `#${p.number}` })}
          aria-haspopup="menu"
          aria-expanded={menu?.url === p.url}
          onMouseDown={(e) => {
            if (menu?.url === p.url) e.stopPropagation();
          }}
          onClick={(e) => (menu?.url === p.url ? closeMenu(false) : setMenu({ url: p.url, anchor: e.currentTarget.getBoundingClientRect(), trigger: e.currentTarget }))}
        >
          <MoreHorizontal size={14} />
        </button>
        <span className="chat-pr-sub">
          <span>#{p.number}</span>
          {r.size ? (
            <>
              <span className="chat-pr-add">+{p.additions.toLocaleString("en-US")}</span>
              <span className="chat-pr-del">−{p.deletions.toLocaleString("en-US")}</span>
            </>
          ) : null}
          {r.end ? <span>{r.end}</span> : null}
          <span className="chat-pr-note" role="status">{word}</span>
        </span>
        {r.dot ? <span className={`chat-pr-dot ${r.dot.kind}`} role="img" aria-label={r.dot.label} title={r.dot.label} /> : null}
        {r.notes.map((n) =>
          n.checks ? (
            <button key={n.text} type="button" className={`chat-pr-line tone-${n.tone}`} title={n.tip} onClick={() => props.onOpen(`${p.url}/checks`)}>
              {n.text}
            </button>
          ) : (
            <span key={n.text} className={`chat-pr-line tone-${n.tone}`} title={n.tip}>
              {n.text}
            </span>
          ),
        )}
      </li>
    );
  }

  return (
    <section className="chat-changes" aria-label={tr("changes.title")}>
      <button ref={head} type="button" className={`history-group history-group-toggle${open ? " open" : ""}`} aria-expanded={open} onClick={toggle}>
        <ChevronRight size={12} />
        {tr("changes.title")}
        {open ? null : (
          <span className="chat-changes-count">
            {props.prs.length === 1 ? `#${props.prs[0]!.number}` : tr("pr.many", { count: props.prs.length })}
            {prsNeedYou(props.prs) ? <span className="chat-pr-dot fail" role="img" aria-label={tr("changes.needsYou")} title={tr("changes.needsYou")} /> : null}
          </span>
        )}
      </button>
      {open ? (
        <ul>
          {shown.map(row)}
          {more > 0 || all ? (
            <li>
              <button type="button" className="chat-changes-more" onClick={() => setAll(!all)}>
                {all ? tr("changes.showLess") : tr("changes.showMore", { count: more })}
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
      {menu && menuPr ? <ChatMenu anchor={menu.anchor} items={items(menuPr)} onClose={closeMenu} label={tr("changes.menu", { pr: `#${menuPr.number}` })} /> : null}
    </section>
  );
}
