import { ChevronRight, ChevronsDownUp, FolderOpen, RefreshCw, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { iconUrl } from "../fileIcons";
import { ancestors, buildTree, filterTree, parentPath, visibleRows, type TreeNode } from "../fileTree";
import { useT } from "../i18n";

export const EXPLORER_DEFAULT = 240;
export const EXPLORER_MIN = 180;
export const EXPLORER_MAX = 480;

export function clampExplorerWidth(w: number): number {
  if (!Number.isFinite(w)) return EXPLORER_DEFAULT;
  return Math.round(Math.min(EXPLORER_MAX, Math.max(EXPLORER_MIN, w)));
}

/** `M` = file changed by the open chat's diff, `A` = file the diff adds. */
export type ExplorerBadge = "M" | "A";

/**
 * Left Explorer column (docs/frontend/layout.md → Explorer): workspace tree from `fs.tree`,
 * filter, collapse, refresh, keyboard, resize from the right edge. Opening a file goes
 * through `onOpen` (App → `openFile` → DiffPane).
 */
export function Explorer(props: {
  workspace: string;
  wsName: string;
  /** Lines of `fs.tree`; `null` while loading. */
  paths: string[] | null;
  error?: string;
  activePath?: string | null;
  badges?: Record<string, ExplorerBadge>;
  width: number;
  onResize: (width: number) => void;
  onOpen: (path: string) => void;
  onRefresh: () => void;
  onOpenWorkspace: () => void;
}) {
  const t = useT();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);

  const { root, truncated } = useMemo(() => buildTree(props.paths ?? []), [props.paths]);
  const shown = useMemo(() => filterTree(root, query), [root, query]);
  const filtering = query.trim() !== "";
  const rows = useMemo(() => (shown ? visibleRows(shown, expanded, filtering) : []), [shown, expanded, filtering]);

  // Folders that hold a badged file get a dot, like VS Code's git decorations.
  const badgedDirs = useMemo(() => {
    const out = new Map<string, ExplorerBadge>();
    for (const [p, b] of Object.entries(props.badges ?? {})) for (const a of ancestors(p)) if (!out.has(a)) out.set(a, b);
    return out;
  }, [props.badges]);

  // New workspace: start collapsed, no filter.
  useEffect(() => {
    setExpanded(new Set());
    setQuery("");
    setCursor(null);
  }, [props.workspace]);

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
  } else if (props.error) {
    body = <p className="explorer-note error">{t("explorer.loadFailed", { message: props.error })}</p>;
  } else if (props.paths === null) {
    body = <p className="explorer-note">{t("explorer.loading")}</p>;
  } else if (root.children.length === 0) {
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
        {rows.map(({ node, depth }) => {
          const open = node.dir && (filtering || expanded.has(node.path));
          const badge = node.dir ? badgedDirs.get(node.path) : props.badges?.[node.path];
          const cls = [
            "explorer-row",
            node.path === props.activePath ? "active" : "",
            node.path === cursor ? "cursor" : "",
            badge ? `badge-${badge === "A" ? "add" : "mod"}` : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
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
                  <span className="explorer-badge" title={t(badge === "A" ? "explorer.added" : "explorer.modified")}>
                    {badge}
                  </span>
                )
              ) : null}
            </div>
          );
        })}
        {truncated ? <p className="explorer-note">{t("explorer.truncated", { n: String((props.paths?.length ?? 1) - 1) })}</p> : null}
      </div>
    );
  }

  return (
    <aside className="explorer" style={{ width: props.width }} aria-label={t("explorer.label")}>
      <div className="explorer-head">
        <span className="explorer-title" title={props.workspace}>
          {props.wsName || t("explorer.label")}
        </span>
        {props.workspace ? (
          <>
            <button type="button" className="icon-btn" title={t("explorer.collapseAll")} aria-label={t("explorer.collapseAll")} onClick={() => setExpanded(new Set())}>
              <ChevronsDownUp size={14} />
            </button>
            <button type="button" className="icon-btn" title={t("explorer.refresh")} aria-label={t("explorer.refresh")} onClick={props.onRefresh}>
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
