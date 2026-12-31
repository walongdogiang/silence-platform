import { fitMenu } from "../fitMenu";
import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Copy, GitBranch, MoreHorizontal, Trash2 } from "lucide-react";
import { MenuCheck } from "./MenuCheck";
import { useT, type T } from "../i18n";
import { ChatMenu, type MenuItem } from "./chatMenu";
import { DiffStat } from "./DiffCard";
import { ConfirmDialog } from "./ConfirmDialog";

/** `session.create` → `worktree` (TS core, roadmap 1.11). */
export type WorktreeView = { path: string; branch: string; base: string; reason: "forced" | "write" | "other_running" | "dirty" };
export type WorktreeFile = { path: string; added: number; removed: number; isNew?: boolean };
export type WorktreeMode = "auto" | "on" | "off";
export type MergeOutcome = { ok: boolean; commit?: string; conflicts?: string[]; markers?: string[]; message?: string };

export function reasonText(w: WorktreeView, t: T): string {
  return t(w.reason === "forced" ? "wt.reason.forced" : w.reason === "write" ? "wt.reason.write" : w.reason === "dirty" ? "wt.reason.dirty" : "wt.reason.running");
}

/** "1 file" / "2 files". */
export function filesText(n: number, t: T): string {
  return t(n === 1 ? "wt.files1" : "wt.files", { n });
}

/** What "Keep branch" was said about: any new commit, file or line brings Merge back. */
export const keptMark = (files: WorktreeFile[], commits: number): string => [commits, ...files.map((f) => `${f.path}:${f.added}:${f.removed}`)].join("|");

/** The message behind "Ask the AI to fix it". File names are not ours: quoted, one per line. */
export function fixPrompt(w: WorktreeView, files: string[], t: T): string {
  const named = files.slice(0, 30).map((f) => `- ${JSON.stringify(f)}`);
  if (files.length > 30) named.push(`- ${t("wt.more", { n: files.length - 30 })}`);
  return t("wt.fixPrompt", { base: w.base, branch: w.branch, files: named.join("\n") });
}

export interface WorktreeChangesProps {
  w: WorktreeView;
  /** What the worktree has that its base has not; missing = not read yet. */
  files?: WorktreeFile[];
  /** Files in conflict in the worktree now, as git says. */
  unmerged: string[];
  /** A merge or discard of this chat is under way. */
  working?: boolean;
  /** The chat's AI is at work: nothing may be merged. */
  busy?: boolean;
  /** "Keep branch" was chosen for what is there now. */
  kept?: boolean;
  /** The last merge, until something new happens. */
  outcome?: MergeOutcome;
  /** Files as they were when the merge ran; the branch shows none after it. */
  merged?: WorktreeFile[];
  /** Why the AI cannot be asked now. */
  fixOff?: string;
  /** `allowMarkers`: files that may go in with conflict markers in them. */
  onMerge: (allowMarkers?: string[]) => void;
  onFix: (files: string[]) => void;
  onKeep: (keep: boolean) => void;
  /** Names of the other chats that work in this worktree. */
  sharedWith: () => Promise<string[]>;
  onDiscard: () => void;
  onClose: () => void;
}

function Files({ files }: { files: string[] }) {
  const t = useT();
  return (
    <ul className="wt-files">
      {files.slice(0, 30).map((f) => (
        <li key={f} title={f}>
          <code>{f}</code>
        </li>
      ))}
      {files.length > 30 ? <li className="muted">{t("wt.more", { n: files.length - 30 })}</li> : null}
    </ul>
  );
}

/**
 * The open chat's own worktree, first in the Changes part of the chat details (T-372.6): what it changed against its base,
 * and Merge. `hasPr`: the work goes in through a pull request, so there is no Merge here.
 */
export function WorktreeChanges(props: WorktreeChangesProps & { hasPr?: boolean }) {
  const t = useT();
  const { w, outcome } = props;
  const [list, setList] = useState(false);
  const [menu, setMenu] = useState<DOMRect | null>(null);
  /** The question before a Discard; `shared`: other chats work there, so there is nothing to confirm. */
  const [ask, setAsk] = useState<{ shared: string[] } | null>(null);
  const more = useRef<HTMLButtonElement>(null);
  /** A button of this block was pressed: when it goes away, the focus stays here. With it on nothing, Esc would deny a waiting card. */
  const pressed = useRef(false);

  const done = outcome?.ok === true;
  const files = done ? (props.merged ?? []) : (props.files ?? []);
  const added = files.reduce((n, f) => n + f.added, 0);
  const removed = files.reduce((n, f) => n + f.removed, 0);
  const conflicts = props.unmerged.length ? props.unmerged : !done ? (outcome?.conflicts ?? []) : [];
  const markers = !done && !conflicts.length ? (outcome?.markers ?? []) : [];
  const off = props.working || props.busy;
  const canMerge = !done && !props.hasPr && !props.kept && (props.files?.length ?? 0) > 0;

  useEffect(() => {
    if (!pressed.current || props.working) return;
    const at = document.activeElement;
    if (at === document.body || !at) more.current?.focus();
    // Still on the button: it may go away with a later render.
    else if (at instanceof HTMLButtonElement && at.closest(".wt-actions")) return;
    pressed.current = false;
  });

  const press = (fn: () => void) => () => {
    pressed.current = true;
    fn();
  };
  function closeMenu(refocus: boolean) {
    if (refocus) more.current?.focus();
    setMenu(null);
  }
  const items: MenuItem[] = [
    ...(!done && !props.hasPr && props.files?.length
      ? [{ id: "keep", label: t(props.kept ? "wt.unkeep" : "wt.keep"), icon: <GitBranch size={18} />, run: () => (closeMenu(true), props.onKeep(!props.kept)) } as const]
      : []),
    { id: "copy", label: t("wt.copyPath"), icon: <Copy size={18} />, run: () => (closeMenu(true), void navigator.clipboard?.writeText(w.path).catch(() => undefined)) },
    "divider",
    {
      id: "discard",
      label: t("wt.discardAsk"),
      icon: <Trash2 size={18} />,
      danger: true,
      disabled: off,
      run: () => {
        closeMenu(true);
        // Asked now, not earlier: another chat may have come into the folder since. The core looks again before it deletes.
        void props.sharedWith().catch(() => []).then((shared) => setAsk({ shared }));
      },
    },
  ];

  const mergeButton = (label: string, main: boolean, allowMarkers?: string[]) => (
    <button type="button" className={`perm-btn sm ${main ? "perm-allow" : "perm-ghost"}`} disabled={off} title={props.busy ? t("wt.mergeBusy") : undefined} onClick={press(() => props.onMerge(allowMarkers))}>
      {label}
    </button>
  );
  const fixButton = (names: string[]) => (
    <button type="button" className="perm-btn sm perm-allow" aria-disabled={Boolean(props.fixOff || off)} title={props.fixOff} onClick={press(() => !props.fixOff && !off && props.onFix(names))}>
      {t("wt.fix")}
    </button>
  );
  const merge = t("wt.merge", { base: w.base });

  return (
    <div className="wt-changes" role="group" aria-label={t("wt.cardLabel")}>
      <div className={`chat-pr${menu ? " menu-open" : ""}`}>
        <span className="chat-pr-icon">
          <GitBranch size={18} aria-hidden="true" />
        </span>
        <span className="wt-branch" title={`${w.branch} ← ${w.base} · ${t("wt.bannerWhy", { reason: reasonText(w, t) })} · ${w.path}`}>
          {w.branch}
        </span>
        <button
          ref={more}
          type="button"
          className="chat-pr-more"
          title={t("history.more")}
          aria-label={t("wt.actions")}
          aria-haspopup="menu"
          aria-expanded={Boolean(menu)}
          onMouseDown={(e) => menu && e.stopPropagation()}
          onClick={(e) => (menu ? closeMenu(false) : setMenu(e.currentTarget.getBoundingClientRect()))}
        >
          <MoreHorizontal size={18} />
        </button>
        <span className="chat-pr-sub">
          {files.length ? (
            <>
              <button type="button" className="wt-count" aria-expanded={list} title={t("wt.showFiles", { base: w.base })} onClick={() => setList(!list)}>
                {filesText(files.length, t)}
              </button>
              <DiffStat added={added} removed={removed} />
            </>
          ) : props.files ? (
            <span>{t("wt.noChanges")}</span>
          ) : null}
        </span>
      </div>
      {list && files.length ? (
        <ul className="wt-files">
          {files.slice(0, 30).map((f) => (
            <li key={f.path} title={f.path}>
              <code>{f.path}</code>
              {f.isNew ? <span className="lesson-new">{t("lesson.newFile")}</span> : <DiffStat added={f.added} removed={f.removed} />}
            </li>
          ))}
          {files.length > 30 ? <li className="muted">{t("wt.more", { n: files.length - 30 })}</li> : null}
        </ul>
      ) : null}
      {done ? (
        <p className="wt-said" role="status">
          <Check size={14} aria-hidden="true" /> {t("wt.mergedTitle", { files: filesText(files.length, t), base: w.base, commit: outcome?.commit ?? "" })}
        </p>
      ) : conflicts.length || markers.length ? (
        <div className="wt-said error" role="alert">
          {t(markers.length ? "wt.markers" : props.unmerged.length ? "wt.unmerged" : "wt.conflict", { base: w.base })}
          <Files files={conflicts.length ? conflicts : markers} />
        </div>
      ) : outcome ? (
        <div className="wt-said error" role="alert">
          {outcome.message}
        </div>
      ) : null}
      <div className="row wt-actions">
        {done ? (
          <button type="button" className="perm-btn sm perm-ghost" onClick={press(props.onClose)}>
            {t("common.close")}
          </button>
        ) : (
          <>
            {conflicts.length ? fixButton(conflicts) : markers.length ? fixButton(markers) : null}
            {canMerge ? mergeButton(props.working ? t("wt.merging") : merge, !conflicts.length && !markers.length) : null}
            {canMerge && markers.length ? mergeButton(t("wt.mergeAnyway"), false, markers) : null}
          </>
        )}
      </div>
      {menu ? <ChatMenu anchor={menu} items={items} onClose={closeMenu} label={t("wt.actions")} /> : null}
      {ask ? (
        <ConfirmDialog
          title={t(ask.shared.length ? "wt.sharedTitle" : "wt.discardTitle")}
          body={ask.shared.length ? t(ask.shared.length === 1 ? "wt.sharedBody1" : "wt.sharedBody", { names: ask.shared.map((n) => `“${n}”`).join(", ") }) : t("wt.discardBody", { branch: w.branch, path: w.path })}
          confirmLabel={t("wt.discard")}
          danger
          notice={ask.shared.length > 0}
          onResult={(ok) => {
            setAsk(null);
            if (ok) props.onDiscard();
          }}
        />
      ) : null}
    </div>
  );
}

const MODES: {
  id: WorktreeMode;
  label: "wt.mode.auto" | "wt.mode.on" | "wt.mode.off";
  desc: "wt.mode.autoDesc" | "wt.mode.onDesc" | "wt.mode.offDesc";
}[] = [
  { id: "auto", label: "wt.mode.auto", desc: "wt.mode.autoDesc" },
  { id: "on", label: "wt.mode.on", desc: "wt.mode.onDesc" },
  { id: "off", label: "wt.mode.off", desc: "wt.mode.offDesc" },
];

/**
 * Per-chat worktree switch under the chat input: Auto / Always / Never. Shown only before the first
 * message (T-139); after that the choice is fixed and the Changes part of the chat details
 * says where the chat runs.
 */
export function WorktreeMenu(props: { mode: WorktreeMode; onMode: (m: WorktreeMode) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const cur = MODES.find((m) => m.id === props.mode) ?? MODES[0]!;
  return (
    <div className="mode-dd wt-dd" ref={ref}>
      <button
        type="button"
        className="mode-trigger perm-trigger wt-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t(cur.label)}
        data-tip={`${t(cur.label)} · ${t(cur.desc)}`}
        onClick={() => setOpen((v) => !v)}
      >
        <GitBranch size={14} />
        <span className="wt-trigger-label">{t(cur.label)}</span>
        <ChevronDown size={12} className={open ? "mode-chev open" : "mode-chev"} />
      </button>
      {open ? (
        <div ref={fitMenu} className="mode-menu" role="menu" aria-label={t("wt.menu")}>
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="menuitemradio"
              aria-checked={props.mode === m.id}
              className={`mode-item noted${props.mode === m.id ? " active" : ""}`}
              onClick={() => {
                setOpen(false);
                if (m.id !== props.mode) props.onMode(m.id);
              }}
            >
              <GitBranch size={14} />
              <span>
                {t(m.label)}
                <small>{t(m.desc)}</small>
              </span>
              {props.mode === m.id ? <MenuCheck size={13} /> : <span />}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
