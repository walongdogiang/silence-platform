import { ChevronRight, ChevronsDownUp, FolderOpen, GitBranch, RefreshCw, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { iconUrl } from "../fileIcons";
import { ancestors, buildTree, dirsToReload, filterTree, folderBadges, mergeBadges, type Badge, parentPath, treeFromDirs, visibleRows, type DirEntry, type DirState, type TreeNode } from "../fileTree";
import { useT } from "../i18n";
import { FILES_MIN } from "../paneLayout";
import { VsCodeButton } from "./VsCodeButton";

export const EXPLORER_DEFAULT = 240;
export const EXPLORER_MIN = FILES_MIN;
export const EXPLORER_MAX = 480;

export function clampExplorerWidth(w: number): number {
  if (!Number.isFinite(w)) return EXPLORER_DEFAULT;
  return Math.round(Math.min(EXPLORER_MAX, Math.max(EXPLORER_MIN, w)));
}

/** `M` = file changed by the open chat's diff, `A` = file the diff adds. */
export type ExplorerBadge = Badge;

const BADGE_CLASS: Record<Badge, string> = { M: "mod", A: "add", U: "untracked", D: "del" };
const BADGE_LABEL = { M: "explorer.modified", A: "explorer.added", U: "explorer.untracked", D: "explorer.deleted" } as const;

/** Entries read once for the filter box (`fs.tree`), like before T-085. */
const FILTER_MAX = 5000;

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Left Explorer column (docs/frontend/layout.md → Explorer): reads one folder at a time with
 * `fs.list` when it is opened (T-085); the filter box reads `fs.tree` once. The core watches the
 * workspace (`fs.watch`, T-109): on `fs.changed` the changed folders, git labels and filter list are
 * read again. Collapse, refresh,
 * keyboard, resize from the right edge. Opening a file goes through `onOpen` (App → `openFile`
 * → DiffPane). `workspace` is the folder of the open chat (its worktree when split off, T-082); App
 * mounts it with `key={workspace}`, so another folder starts fresh, with `openDirs` still open.
 */
export function Explorer(props: {
  workspace: string;
  /** The folder is the chat's own copy, not the opened one: say so in the header (T-082). */
  chatCopy?: boolean;
  /** Folders left open, kept by App across remounts. */
  openDirs?: { current: Set<string> };
  wsName: string;
  activePath?: string | null;
  /** Labels of the open chat's diff; they win over git for the same file. */
  badges?: Record<string, ExplorerBadge>;
  /** Bumped by App at the end of a chat turn and on window focus: git labels are read again (fallback for the watcher, T-109). */
  gitTick?: number;
  width: number;
  onResize: (width: number) => void;
  onOpen: (path: string) => void;
  onOpenWorkspace: () => void;
  /** Folders already read (tests render without running effects). */
  initialDirs?: ReadonlyMap<string, DirState>;
}) {
  const t = useT();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(props.openDirs?.current));
  const openDirs = props.openDirs;
  useEffect(() => {
    if (openDirs) openDirs.current = expanded;
  }, [openDirs, expanded]);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);

  /** Folders read so far (`""` = root); missing = not read yet. */
  const [dirs, setDirs] = useState<Map<string, DirState>>(() => new Map(props.initialDirs));
  /** Bumped by Refresh: answers of older reads are dropped. */
  const gen = useRef(0);
  /** Whole list for the filter box (`fs.tree`); `null` until the first filter. */
  const [allPaths, setAllPaths] = useState<string[] | null>(null);
  const [allError, setAllError] = useState<string | undefined>();
  const workspace = props.workspace;

  const load = useCallback(
    (path: string, attempt = 0) => {
      const g = gen.current;
      // Keep what is shown while it is read again (Refresh).
      setDirs((prev) => (prev.get(path)?.status === "ok" ? prev : new Map(prev).set(path, { status: "loading" })));
      void (async () => {
        try {
          const r = (await window.silence.rpc("fs.list", { workspace, path })) as { entries: DirEntry[] };
          if (g === gen.current) setDirs((prev) => new Map(prev).set(path, { status: "ok", entries: r.entries }));
        } catch (e) {
          if (g !== gen.current) return;
          // The Engine/core may still be starting: retry the root once.
          if (path === "" && attempt === 0) window.setTimeout(() => g === gen.current && load("", 1), 1500);
          else setDirs((prev) => new Map(prev).set(path, { status: "error", message: errText(e) }));
        }
      })();
    },
    [workspace],
  );

  // Read the root and every open folder not read yet (click, →, reveal of the file open in the code view).
  useEffect(() => {
    if (!workspace) return;
    for (const p of ["", ...expanded]) if (!dirs.has(p)) load(p);
  }, [workspace, expanded, dirs, load]);

  const filtering = query.trim() !== "";
  useEffect(() => {
    if (!workspace || !filtering || allPaths || allError) return;
    let stop = false;
    window.silence
      .rpc("fs.tree", { workspace, max_entries: FILTER_MAX })
      .then((r) => {
        if (!stop) setAllPaths((r as { tree: string }).tree.split("\n").filter(Boolean));
      })
      .catch((e) => {
        if (!stop) setAllError(errText(e));
      });
    return () => {
      stop = true;
    };
  }, [workspace, filtering, allPaths, allError]);

  function refresh() {
    gen.current++;
    setGitReload((n) => n + 1);
    setAllPaths(null);
    setAllError(undefined);
    const keep = ["", ...expanded];
    setDirs((prev) => {
      const next = new Map<string, DirState>();
      for (const p of keep) {
        const st = prev.get(p);
        if (st?.status === "ok") next.set(p, st);
      }
      return next;
    });
    for (const p of keep) load(p);
  }

  const lazyRoot = useMemo(() => treeFromDirs(dirs), [dirs]);
  const full = useMemo(() => (allPaths ? buildTree(allPaths) : null), [allPaths]);
  const shown = useMemo(() => (filtering ? (full ? filterTree(full.root, query) : null) : lazyRoot), [filtering, full, query, lazyRoot]);
  const rows = useMemo(() => (shown ? visibleRows(shown, expanded, filtering) : []), [shown, expanded, filtering]);
  const rootState = dirs.get("");

  // Folders that hold a badged file get a dot, like VS Code's git decorations.
  // Git labels of the whole workspace (T-086), read on open, Refresh, and when App bumps `gitTick`
  // (end of a chat turn, window focus). A failure just means no git labels.
  const [gitFiles, setGitFiles] = useState<{ path: string; status: Badge }[]>([]);
  const [gitReload, setGitReload] = useState(0);
  useEffect(() => {
    if (!workspace) return;
    let stop = false;
    window.silence
      .rpc("fs.git_status", { workspace })
      .then((r) => {
        if (!stop) setGitFiles((r as { files: { path: string; status: Badge }[] }).files);
      })
      .catch(() => {
        if (!stop) setGitFiles([]);
      });
    return () => {
      stop = true;
    };
  }, [workspace, props.gitTick, gitReload]);
  const badges = useMemo(() => mergeBadges(gitFiles, props.badges), [gitFiles, props.badges]);
  // Folders that hold a labelled file get a dot, like VS Code's git decorations.
  const badgedDirs = useMemo(() => folderBadges(badges), [badges]);

  // Files changed on disk (T-109): the core watches the workspace and sends `fs.changed`.
  const latest = useRef({ dirs, expanded, filtering });
  latest.current = { dirs, expanded, filtering };
  useEffect(() => {
    const api = window.silence;
    if (!workspace || !api?.onEvent) return;
    void api.rpc("fs.watch", { workspace }).catch(() => {});
    const off = api.onEvent((payload) => {
      const ch = (payload as { fs_changed?: { workspace?: string; dirs?: string[] } }).fs_changed;
      if (!ch || ch.workspace !== workspace) return;
      setGitReload((n) => n + 1);
      const { dirs: cur, expanded: open, filtering: isFiltering } = latest.current;
      const { reload, drop } = dirsToReload(ch.dirs ?? [], cur, open);
      if (drop.length) {
        setDirs((prev) => {
          const next = new Map(prev);
          for (const d of drop) next.delete(d);
          return next;
        });
      }
      for (const d of reload) load(d);
      // Only git changed: the file list did not. Otherwise keep the old filter result shown until the new list arrives.
      if (!ch.dirs?.length) return;
      if (isFiltering) {
        api
          .rpc("fs.tree", { workspace, max_entries: FILTER_MAX })
          .then((r) => setAllPaths((r as { tree: string }).tree.split("\n").filter(Boolean)))
          .catch(() => {});
      } else setAllPaths(null);
    });
    return () => {
      off();
      void api.rpc("fs.unwatch", { workspace }).catch(() => {});
    };
  }, [workspace, load]);

  // Reveal the file open in the code view.
  useEffect(() => {
    const p = props.activePath;
    if (!p) return;
    setExpanded((prev) => {
      const need = ancestors(p).filter((a) => !prev.has(a));
      return need.length ? new Set([...prev, ...need]) : prev;
    });
    setCursor(p);
  }, [props.activePath]);

  useEffect(() => {
    if (!cursor) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(cursor)}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [cursor, rows]);

  function toggle(path: string, open?: boolean) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (open ?? !next.has(path)) next.add(path);
      else next.delete(path);
      return next;
    });
  }

  function activate(n: TreeNode) {
    setCursor(n.path);
    if (n.dir) toggle(n.path);
    else props.onOpen(n.path);
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (rows.length === 0) return;
    const i = Math.max(0, rows.findIndex((r) => r.node.path === cursor));
    const cur = rows[i].node;
    const isOpen = cur.dir && (filtering || expanded.has(cur.path));
    let next: string | null = null;
    switch (e.key) {
      case "ArrowDown":
        next = rows[Math.min(rows.length - 1, cursor ? i + 1 : 0)].node.path;
        break;
      case "ArrowUp":
        next = rows[Math.max(0, i - 1)].node.path;
        break;
      case "Home":
        next = rows[0].node.path;
        break;
      case "End":
        next = rows[rows.length - 1].node.path;
        break;
      case "ArrowRight":
        if (cur.dir && !isOpen) toggle(cur.path, true);
        else if (cur.dir && rows[i + 1]) next = rows[i + 1].node.path;
        break;
      case "ArrowLeft":
        if (cur.dir && isOpen && !filtering) toggle(cur.path, false);
        else if (parentPath(cur.path)) next = parentPath(cur.path);
        break;
      case "Enter":
      case " ":
        activate(cur);
        break;
      default:
        return;
    }
    e.preventDefault();
    if (next) setCursor(next);
  }

  const resize = {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      pointer.current = e.pointerId;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      if (pointer.current !== e.pointerId) return;
      const left = e.currentTarget.parentElement?.getBoundingClientRect().left ?? 0;
      props.onResize(clampExplorerWidth(e.clientX - left));
    },
    onPointerUp: () => {
      pointer.current = null;
      setDragging(false);
    },
    onPointerCancel: () => {
      pointer.current = null;
      setDragging(false);
    },
  };

  let body;
  if (!props.workspace) {
    body = (
      <div className="explorer-empty">
        <p>{t("explorer.noWorkspace")}</p>
        <button type="button" className="explorer-open-ws" onClick={props.onOpenWorkspace}>
          <FolderOpen size={14} /> {t("explorer.openWorkspace")}
        </button>
      </div>
    );
  } else if (rootState?.status === "error") {
    body = <p className="explorer-note error">{t("explorer.loadFailed", { message: rootState.message })}</p>;
  } else if (filtering && allError) {
    body = <p className="explorer-note error">{t("explorer.loadFailed", { message: allError })}</p>;
  } else if (rootState?.status !== "ok" || (filtering && !full)) {
    body = <p className="explorer-note">{t("explorer.loading")}</p>;
  } else if (lazyRoot.children.length === 0) {
    body = <p className="explorer-note">{t("explorer.empty")}</p>;
  } else if (rows.length === 0) {
    body = <p className="explorer-note">{t("explorer.noMatch")}</p>;
  } else {
    body = (
      <div
        ref={listRef}
        className="explorer-list"
        role="tree"
        aria-label={props.wsName}
        tabIndex={0}
        onKeyDown={onKey}
        aria-activedescendant={cursor ? `ex-${cursor}` : undefined}
      >
        {rows.flatMap(({ node, depth }) => {
          const open = node.dir && (filtering || expanded.has(node.path));
          // Open folder still being read, or that could not be read: one note row under it.
          const st = open && !filtering ? dirs.get(node.path) : undefined;
          const pending =
            st && st.status !== "ok" ? (
              <div
                key={`${node.path}\u0000pending`}
                className={`explorer-row explorer-pending${st.status === "error" ? " error" : ""}`}
                style={{ paddingLeft: 8 + (depth + 1) * 12 + 18 }}
                title={st.status === "error" ? st.message : undefined}
              >
                {st.status === "error" ? t("explorer.loadFailed", { message: st.message }) : t("explorer.loading")}
              </div>
            ) : null;
          const badge = node.dir ? badgedDirs.get(node.path) : badges[node.path];
          const cls = [
            "explorer-row",
            node.path === props.activePath ? "active" : "",
            node.path === cursor ? "cursor" : "",
            badge ? `badge-${BADGE_CLASS[badge]}` : "",
          ]
            .filter(Boolean)
            .join(" ");
          const row = (
            <div
              key={node.path}
              id={`ex-${node.path}`}
              data-path={node.path}
              role="treeitem"
              aria-level={depth + 1}
              aria-expanded={node.dir ? open : undefined}
              aria-selected={node.path === props.activePath}
              className={cls}
              style={{ paddingLeft: 8 + depth * 12 }}
              title={node.path}
              onClick={() => activate(node)}
            >
              {Array.from({ length: depth }, (_, k) => (
                <span key={k} className="explorer-guide" style={{ left: 14 + k * 12 }} />
              ))}
              <span className={`explorer-chevron${open ? " open" : ""}`}>{node.dir ? <ChevronRight size={14} /> : null}</span>
              <img className="explorer-icon" src={iconUrl(node.name, node.dir, open)} alt="" draggable={false} />
              <span className="explorer-name">{node.name}</span>
              {badge ? (
                node.dir ? (
                  <span className="explorer-dot" />
                ) : (
                  <span className="explorer-badge" title={t(BADGE_LABEL[badge])}>
                    {badge}
                  </span>
                )
              ) : null}
            </div>
          );
          return pending ? [row, pending] : [row];
        })}
        {filtering && full?.truncated ? <p className="explorer-note">{t("explorer.truncated", { n: String((allPaths?.length ?? 1) - 1) })}</p> : null}
      </div>
    );
  }

  return (
    <aside className="explorer" style={{ width: props.width }} aria-label={t("explorer.label")}>
      <div className="explorer-head">
        {props.chatCopy ? (
          <span className="explorer-copy" role="img" aria-label={t("explorer.chatCopy", { path: props.workspace })} title={t("explorer.chatCopy", { path: props.workspace })}>
            <GitBranch size={12} />
          </span>
        ) : null}
        <span className="explorer-title" title={props.workspace}>
          {props.wsName || t("explorer.label")}
        </span>
        {props.workspace ? (
          <>
            <VsCodeButton root={props.workspace} />
            <button type="button" className="icon-btn" title={t("explorer.collapseAll")} aria-label={t("explorer.collapseAll")} onClick={() => setExpanded(new Set())}>
              <ChevronsDownUp size={14} />
            </button>
            <button type="button" className="icon-btn" title={t("explorer.refresh")} aria-label={t("explorer.refresh")} onClick={refresh}>
              <RefreshCw size={14} />
            </button>
          </>
        ) : null}
      </div>
      {props.workspace ? (
        <label className="explorer-filter">
          <Search size={13} />
          <input
            value={query}
            placeholder={t("explorer.filter")}
            aria-label={t("explorer.filter")}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
              if (e.key === "ArrowDown") {
                e.preventDefault();
                listRef.current?.focus();
                if (rows[0]) setCursor(rows[0].node.path);
              }
            }}
          />
          {query ? (
            <button type="button" className="icon-btn" title={t("explorer.clearFilter")} aria-label={t("explorer.clearFilter")} onClick={() => setQuery("")}>
              <X size={12} />
            </button>
          ) : null}
        </label>
      ) : null}
      {body}
      <div className={`explorer-resize${dragging ? " on" : ""}`} role="separator" aria-orientation="vertical" title={t("panel.resize")} {...resize} />
    </aside>
  );
}
