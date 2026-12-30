import { Archive, ExternalLink, FileDiff, Link, MoreHorizontal, RefreshCw, Unlink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { PR_TONE, prKind, prRow, prsNeedYou } from "../prBadge";
import type { PrInfo } from "../types";
import { ChatMenu, type MenuItem } from "./chatMenu";
import { OverviewSection } from "./OverviewSection";
import { DiffStat } from "./DiffCard";
import { PrIcon } from "./PrIcon";
import { WorktreeChanges, type WorktreeChangesProps, type WorktreeFile } from "./Worktree";

const sum = (files: WorktreeFile[], what: "added" | "removed") => files.reduce((n, f) => n + f[what], 0);

/** PRs shown before "Show n more". */
const SHOWN = 3;

export const CHANGES_OPEN = "silence.shell.changesOpen";

export interface ChatChangesProps {
  /** The chat's own worktree (T-372.6); missing = it works in the opened folder. */
  worktree?: WorktreeChangesProps;
  /** Most important first (`prsByThread`). */
  prs: PrInfo[];
  /** The part was folded or unfolded. */
  onToggle?: (open: boolean) => void;
  /** "2m" for a time. */
  ago: (ts: number) => string;
  onOpen: (url: string) => void;
  /** Missing = the core is off. Resolves when the PR was read. */
  onRefresh?: (url: string) => Promise<void>;
  onDetach?: (url: string) => void;
  /** The chat's switch "archive once all PRs are merged or closed" (T-351.4). It belongs to the chat: the same in the menu of each PR. */
  autoArchive?: { on: boolean; pinned: boolean; onChange: (on: boolean) => void };
}

/**
 * The open chat's worktree and PRs, a part of `ChatOverview` (T-351.1), whose `key` is the chat: "Show n more" and the menu belong
 * to one chat. Words and colours come from `prBadge.ts`.
 */
export function ChatChanges(props: ChatChangesProps) {
  const tr = useT();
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

  const { worktree } = props;
  if (!props.prs.length && !worktree) return null;
  const shown = all ? props.prs : props.prs.slice(0, SHOWN);
  const more = props.prs.length - shown.length;
  const menuPr = menu && props.prs.find((p) => p.url === menu.url);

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
      { id: "open", label: tr("changes.openOnGitHub"), icon: <ExternalLink size={18} />, run: done(() => props.onOpen(p.url)) },
      { id: "files", label: tr("changes.viewOnGitHub"), icon: <FileDiff size={18} />, run: done(() => props.onOpen(`${p.url}/files`)) },
      {
        id: "copy",
        label: tr("changes.copyLink"),
        icon: <Link size={18} />,
        run: done(() => void navigator.clipboard?.writeText(p.url).then(() => setNote({ url: p.url, kind: "copied" })).catch(() => undefined)),
      },
    ];
    const refresh = props.onRefresh;
    if (refresh && p.state === "open")
      out.push({
        id: "refresh",
        label: tr("changes.refresh"),
        icon: <RefreshCw size={18} />,
        disabled: note?.kind === "checking",
        run: done(() => {
          setNote({ url: p.url, kind: "checking" });
          void refresh(p.url).finally(() => setNote((n) => (n?.url === p.url && n.kind === "checking" ? null : n)));
        }),
      });
    const auto = props.autoArchive;
    if (auto)
      out.push({
        id: "auto-archive",
        label: tr("changes.autoArchive"),
        ...(auto.pinned ? { detail: tr("changes.autoArchivePinned") } : {}),
        icon: <Archive size={18} />,
        checked: auto.on,
        // The menu stays: the check mark is the answer to the click.
        run: () => auto.onChange(!auto.on),
      });
    if (props.onDetach)
      out.push("divider", {
        id: "detach",
        label: tr("changes.detach"),
        icon: <Unlink size={18} />,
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
          <PrIcon kind={kind} size={18} />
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
          <MoreHorizontal size={18} />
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
    <OverviewSection
      className="chat-changes"
      storageKey={CHANGES_OPEN}
      title={tr("changes.title")}
      headRef={head}
      onToggle={(open) => {
        setMenu(null);
        props.onToggle?.(open);
      }}
      brief={
        <>
          {props.prs.length > 1 ? tr("pr.many", { count: props.prs.length }) : props.prs.length ? `#${props.prs[0]!.number}` : worktree?.files?.length ? <DiffStat added={sum(worktree.files, "added")} removed={sum(worktree.files, "removed")} /> : null}
          {prsNeedYou(props.prs) || worktree?.unmerged.length || worktree?.outcome?.ok === false ? <span className="chat-pr-dot fail" role="img" aria-label={tr("changes.needsYou")} title={tr("changes.needsYou")} /> : null}
        </>
      }
    >
      {/* A closed PR took nothing in: the work can still be merged here. */}
      {worktree ? <WorktreeChanges {...worktree} hasPr={props.prs.some((p) => p.state !== "closed")} /> : null}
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
      {menu && menuPr ? <ChatMenu anchor={menu.anchor} items={items(menuPr)} onClose={closeMenu} label={tr("changes.menu", { pr: `#${menuPr.number}` })} /> : null}
    </OverviewSection>
  );
}
