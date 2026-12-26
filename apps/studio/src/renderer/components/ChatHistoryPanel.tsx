import {
  ChevronRight,
  CircleDot,
  MoreHorizontal,
  PanelRight,
  PanelTop,
  Plug,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TerminalSquare } from "lucide-react";
import type { ChatAttention } from "../attention";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { translate, useT, type MsgKey, type T } from "../i18n";
import type { ExternalItem } from "./ExternalSessionView";
import type { ChatLine, ChatThread } from "../models";
import { addReplyBlock } from "../replyText";
import { hitRows, messageQuery, MSG_SEARCH_DEBOUNCE_MS, searchScope, type SearchHit, type SearchResult } from "../chatSearch";
import { activityAt } from "../threadActivity";
import { DeleteChatDialog } from "./DeleteChatDialog";
import { SoftScroll } from "./SoftScroll";
import { RunIndicator } from "./RunIndicator";
import { WaitMark } from "./WaitMark";
import { PR_TONE, prKind, prTip } from "../prBadge";
import type { PrInfo, SessionOverview } from "../types";
import { ChatOverview } from "./ChatOverview";
import { PrIcon } from "./PrIcon";
import {
  archiveItem,
  attachPrItem,
  detachPrItems,
  ChatMenu,
  copyMarkdownItem,
  copySessionIdItem,
  forkItem,
  pinItem,
  renameItem,
  type MenuItem,
} from "./chatMenu";

export const HISTORY_KEY = "silence.chat.history";

const isLegacyLine = (l: ChatLine) => (l.kind as string) === "mode_suggest";

export function loadThreads(): ChatThread[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatThread[];
    if (!Array.isArray(parsed)) return [];
    // Builds before T-249 saved the Rust Engine's `mode_suggest` line; nothing draws it any more.
    return parsed.map((t) => (t.lines?.some(isLegacyLine) ? { ...t, lines: t.lines.filter((l) => !isLegacyLine(l)) } : t));
  } catch {
    return [];
  }
}

/** Title from the first user message with text (one may be only images); `fallback` (e.g. "New chat" in the UI language) when there is none. */
export function titleFrom(lines: ChatLine[], fallback: string): string {
  const u = lines.find((l) => l.kind === "user" && l.text.trim());
  if (u?.kind === "user") {
    const t = u.text.trim().replace(/\s+/g, " ");
    // Viết hoa chữ đầu (Unicode: "sửa" → "Sửa"); chỉ đụng ký tự đầu, giữ nguyên phần còn lại.
    const first = Array.from(t)[0] ?? "";
    const cased = first.toLocaleUpperCase() + t.slice(first.length);
    return cased.length > 48 ? `${cased.slice(0, 47)}…` : cased;
  }
  return fallback;
}

/** Default titles: English, plus the Vietnamese ones older builds saved ("Đoạn chat mới", "Đoạn chat"); all show as "New chat". */
const DEFAULT_TITLES = new Set([translate("en", "history.newChat"), "Đoạn chat mới", "Đoạn chat"]);

/** Stored title as shown: a default "New chat" follows the UI language (also after "Fork · "). */
export function shownTitle(title: string, t: T): string {
  const fork = title.startsWith("Fork · ") ? "Fork · " : "";
  const rest = title.slice(fork.length);
  return DEFAULT_TITLES.has(rest) ? fork + t("history.newChat") : title;
}

/**
 * Has this chat ever had a message? A chat rewound to empty still has (T-156): it stays in history,
 * is not reused or dropped as a blank "New chat", and its worktree can no longer be switched.
 * `lines` also counts, for chats saved before the `started` flag existed.
 */
export function chatStarted(t: Pick<ChatThread, "started" | "lines">): boolean {
  return Boolean(t.started) || t.lines.length > 0;
}

/** Thread `t` with the open chat's current `lines` and session copied in (title, preview, activity, `started`). */
export function syncThread(t: ChatThread, lines: ChatLine[], sessionId: string): ChatThread {
  return {
    ...t,
    sessionId,
    lines,
    title: titleLocked(t) ? t.title : titleFrom(lines, t.title),
    preview: previewFrom(lines),
    // Theo tin nhắn cuối (threadActivity.ts), không theo lần state đổi.
    updatedAt: activityAt(lines, t.updatedAt),
    ...(chatStarted({ started: t.started, lines }) ? { started: true } : {}),
  };
}

/** Tiêu đề đã chốt (AI sinh hoặc user đổi tay) thì không tính lại từ prompt. */
export function titleLocked(t: Pick<ChatThread, "titleSource" | "forkedFromId">): boolean {
  return t.titleSource === "ai" || t.titleSource === "user" || Boolean(t.forkedFromId);
}

/**
 * Lượt đầu tiên có câu trả lời (câu hỏi + trả lời) để Engine sinh tiêu đề.
 * Bỏ qua lượt lỗi không có chữ nào. `null` nếu chưa lượt nào được trả lời.
 */
export function firstExchange(lines: ChatLine[]): { user: string; reply: string } | null {
  let user = "";
  let reply = "";
  for (const l of lines) {
    if (l.kind === "user") {
      if (user && reply.trim()) break;
      user = l.text.trim();
      reply = "";
    } else if (l.kind === "token" && user) {
      reply = addReplyBlock(reply, l.text);
    }
  }
  return user && reply.trim() ? { user, reply } : null;
}

export function previewFrom(lines: ChatLine[]): string {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    const text = l.kind === "tool" ? l.output : "text" in l ? l.text : "";
    const t = (text ?? "").trim().replace(/\s+/g, " ");
    if (t) return t.length > 72 ? `${t.slice(0, 71)}…` : t;
  }
  return "";
}

/** Đoạn chat dạng Markdown (menu ⋯ → Copy dạng Markdown). Bỏ dòng nội bộ (route, narrate…). */
export function threadMarkdown(thread: Pick<ChatThread, "title" | "lines">): string {
  const out: string[] = [`# ${thread.title}`];
  let reply = "";
  let inReply = false;
  const flush = () => {
    if (reply.trim()) out.push(reply.trim());
    reply = "";
  };
  const openReply = () => {
    if (!inReply) {
      out.push("## Assistant");
      inReply = true;
    }
  };
  for (const l of thread.lines) {
    if (l.kind === "user") {
      flush();
      inReply = false;
      out.push("## User", l.text.trim() || "_(image)_");
    } else if (l.kind === "token") {
      openReply();
      reply = addReplyBlock(reply, l.text);
    } else if (l.kind === "tool") {
      openReply();
      flush();
      const body = l.output.length > 400 ? `${l.output.slice(0, 399)}…` : l.output;
      out.push(`\`${l.name}\``, "```\n" + body.trimEnd() + "\n```");
    } else if (l.kind === "error") {
      openReply();
      flush();
      out.push(`> Error: ${l.message}`);
    }
  }
  flush();
  return out.join("\n\n") + "\n";
}

type DayGroup = "today" | "yesterday" | "week" | "older";
type GroupId = DayGroup | "pinned";

const GROUP_LABEL: Record<GroupId, MsgKey> = {
  pinned: "history.pinned",
  today: "history.today",
  yesterday: "history.yesterday",
  week: "history.week",
  older: "history.older",
};

const GROUP_ORDER: DayGroup[] = ["today", "yesterday", "week", "older"];

export function relativeTime(ts: number, now: number): string {
  const sec = Math.max(0, Math.round((now - ts) / 1000));
  if (sec < 60) return `${Math.max(1, sec)}s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h`;
  return `${Math.round(hr / 24)}d`;
}

/** Một đồng hồ cho cả list — interval theo item mới nhất; dừng khi tab ẩn. */
function tickMsForNewest(newestAt: number | undefined, now: number): number {
  if (newestAt == null) return 60_000;
  const age = now - newestAt;
  if (age < 60_000) return 1_000;
  if (age < 3_600_000) return 30_000;
  return 60_000;
}

function dayGroup(ts: number): DayGroup {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= startToday) return "today";
  if (ts >= startToday - 86_400_000) return "yesterday";
  if (ts >= startToday - 6 * 86_400_000) return "week";
  return "older";
}

/**
 * Nhóm lịch sử của một workspace: "Đã ghim" đầu tiên, rồi theo ngày; chat lưu trữ tách riêng
 * (`archived`). Chat chưa gửi gì không vào lịch sử. `needle` lọc cả nhóm lưu trữ.
 */
export function groupThreads(
  threads: ChatThread[],
  workspace: string,
  needle: string,
): { groups: { id: GroupId; items: ChatThread[] }[]; archived: ChatThread[] } {
  const n = needle.trim().toLowerCase();
  const items = threads
    .filter((t) => t.workspace === workspace)
    // Chat chưa gửi gì thì chưa vào lịch sử (như Claude); vẫn hiện ở tab. Tua hết vẫn giữ (T-156).
    .filter(chatStarted)
    .filter((t) => !n || t.title.toLowerCase().includes(n) || t.preview.toLowerCase().includes(n))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const map = new Map<GroupId, ChatThread[]>();
  const archived: ChatThread[] = [];
  for (const t of items) {
    if (t.archived) {
      archived.push(t);
      continue;
    }
    const g: GroupId = t.pinned ? "pinned" : dayGroup(t.updatedAt);
    const arr = map.get(g) ?? [];
    arr.push(t);
    map.set(g, arr);
  }
  const order: GroupId[] = ["pinned", ...GROUP_ORDER];
  return {
    groups: order.filter((g) => map.has(g)).map((g) => ({ id: g, items: map.get(g) ?? [] })),
    archived,
  };
}

/** "Claude desktop / terminal" group: outside sessions, newest first, filtered by the search box. */
function ExternalGroup(props: { external: { items: ExternalItem[]; openId?: string; onOpen: (item: ExternalItem) => void }; open: boolean; onToggle: () => void; q: string }) {
  const tr = useT();
  const q = props.q.trim().toLowerCase();
  const items = q ? props.external.items.filter((x) => `${x.title} ${x.workspace}`.toLowerCase().includes(q)) : props.external.items;
  if (q && !items.length) return null;
  return (
    <section className="history-external">
      <button type="button" className={`history-group history-group-toggle${props.open ? " open" : ""}`} aria-expanded={props.open} onClick={props.onToggle}>
        <ChevronRight size={12} />
        {tr("history.external", { count: items.length })}
      </button>
      {props.open
        ? items.slice(0, 50).map((x) => (
            <button
              key={x.backend_session_id}
              type="button"
              className={`history-item history-external-item${props.external.openId === x.backend_session_id ? " active" : ""}`}
              title={x.workspace}
              onClick={() => props.external.onOpen(x)}
            >
              <TerminalSquare size={13} aria-hidden="true" />
              <span className="history-title">{x.title || tr("external.untitled")}</span>
              <small className="history-ext-where">{x.workspace.split(/[\\/]/).filter(Boolean).pop() ?? ""}</small>
            </button>
          ))
        : null}
    </section>
  );
}

type MsgSearch =
  | { status: "off" }
  | { status: "loading"; query: string }
  | { status: "error"; query: string }
  | { status: "done"; query: string; rows: { hit: SearchHit; thread: ChatThread }[]; truncated: boolean };

/**
 * Message search behind the history's Search box (T-180): waits `MSG_SEARCH_DEBOUNCE_MS` after the last
 * key, searches the started chats of this workspace (archived too), drops answers to an older query.
 */
function useMessageSearch(
  search: ((query: string, ids: string[]) => Promise<SearchResult>) | undefined,
  threads: ChatThread[],
  workspace: string,
  q: string,
): MsgSearch {
  const query = search && workspace ? messageQuery(q) : "";
  const [state, setState] = useState<MsgSearch>({ status: "off" });
  const scope = useMemo(() => searchScope(threads, workspace), [threads, workspace]);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  // App may pass a new function each render: keep the latest without re-running the search.
  const searchRef = useRef(search);
  searchRef.current = search;
  const on = Boolean(search);
  // Re-search when the chats in scope change (a new chat, one deleted), not on every message of the open chat.
  const scopeKey = useMemo(() => [...scope.keys()].sort().join(","), [scope]);
  useEffect(() => {
    const run = searchRef.current;
    if (!query || !on || !run) {
      setState({ status: "off" });
      return;
    }
    let live = true;
    setState((s) => (s.status === "done" && s.query === query ? s : { status: "loading", query }));
    const id = window.setTimeout(() => {
      const ids = [...scopeRef.current.keys()];
      run(query, ids)
        .then((r) => {
          if (!live) return;
          setState({ status: "done", query, rows: hitRows(r.hits ?? [], scopeRef.current), truncated: Boolean(r.truncated) });
        })
        .catch(() => {
          if (live) setState({ status: "error", query });
        });
    }, MSG_SEARCH_DEBOUNCE_MS);
    return () => {
      live = false;
      window.clearTimeout(id);
    };
  }, [query, on, scopeKey]);
  return state;
}

/** "Messages" group: one row per hit, the match highlighted (T-180). */
function MessageHits(props: { state: MsgSearch; onOpen?: (threadId: string, hit: SearchHit, query: string) => void }) {
  const tr = useT();
  const s = props.state;
  if (s.status === "off") return null;
  const rows = s.status === "done" ? s.rows : [];
  return (
    <section className="history-hits" aria-label={tr("history.messages")}>
      <span className="history-group">{s.status === "done" && rows.length ? tr("history.messagesCount", { count: rows.length }) : tr("history.messages")}</span>
      {s.status === "loading" ? <p className="hint">{tr("history.searchingMessages")}</p> : null}
      {s.status === "error" ? <p className="hint">{tr("history.searchFailed")}</p> : null}
      {s.status === "done" && !rows.length ? <p className="hint">{tr("history.noMessageHits")}</p> : null}
      {rows.map(({ hit, thread }, i) => (
        <button
          key={`${hit.session_id}:${hit.msg}:${hit.role}:${i}`}
          type="button"
          className="history-hit"
          onClick={() => props.onOpen?.(thread.id, hit, s.query)}
        >
          <span className="history-hit-head">
            <strong>{shownTitle(thread.title, tr)}</strong>
            <small>{tr(hit.role === "user" ? "history.hitYou" : "history.hitAi")}</small>
          </span>
          <span className="history-hit-text">
            {hit.before}
            <mark>{hit.match}</mark>
            {hit.after}
          </span>
        </button>
      ))}
      {s.status === "done" && s.truncated ? <p className="hint">{tr("history.hitsTruncated", { count: rows.length })}</p> : null}
    </section>
  );
}

export function ChatHistoryPanel(props: {
  workspace: string;
  threads: ChatThread[];
  activeId: string;
  /** Per thread: running (star), waiting for the user (`WaitMark`; a question adds its text), new (`attention.ts`, T-177). */
  attention?: Record<string, ChatAttention>;
  /** Session ids of chats whose last turn was cut off when 5ilence went away (T-359). */
  cuts?: Record<string, unknown>;
  onNewChat: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  /** A turn or a background command runs in it: Delete says so (T-351.5). */
  isRunning?: (id: string) => boolean;
  onRename: (id: string, title: string) => void;
  onPin?: (id: string, pinned: boolean) => void;
  onMarkUnread?: (id: string, unread: boolean) => void;
  onArchive?: (id: string, archived: boolean) => void;
  onOpenInTab?: (id: string) => void;
  onFork?: (id: string) => void;
  /** Đang chạy lượt: Fork tạm khoá (như Fork Chat trong hội thoại). */
  forkDisabled?: boolean;
  onCustomize: () => void;
  onToggle: () => void;
  /** Sessions made in Claude desktop / terminal (TS core, roadmap 1.10); opened read-only. */
  external?: { items: ExternalItem[]; openId?: string; onOpen: (item: ExternalItem) => void };
  /** Search the chats' messages (core `session.search`, T-180); missing = the core is off, titles only. */
  searchMessages?: (query: string, sessionIds: string[]) => Promise<SearchResult>;
  /** A message hit was clicked: open its chat and scroll to it. */
  onOpenHit?: (threadId: string, hit: SearchHit, query: string) => void;
  /** PRs each chat opened, by thread id, most important first (`prBadge.ts::prsByThread`, T-101). */
  prs?: Record<string, PrInfo[]>;
  /** Open a PR's page (the badge was clicked). */
  onOpenPr?: (url: string) => void;
  /** ⋯ → Attach PR… (T-194): attach a PR opened outside the chat; missing = the core is off. */
  onAttachPr?: (id: string) => void;
  /** ⋯ → Detach PR #n (T-259): take that PR off the chat at once; missing = the core is off. */
  onDetachPr?: (id: string, url: string) => void;
  /** Changes block → Refresh (T-351.1): read one PR of the chat now; missing = the core is off. */
  onRefreshPr?: (id: string, url: string) => Promise<void>;
  /** ⋯ of a PR of the open chat → Auto-archive on merge or close (T-351.4). */
  onAutoArchive?: (id: string, on: boolean) => void;
  /** The open chat's folder, files and connectors (T-351.2); missing until the core told them. */
  overview?: SessionOverview;
  /** A file of Outputs was clicked. */
  onOpenOutput?: (path: string) => void;
  /** Stop of a background task (T-351.3); false: it could not be stopped. */
  onStopTask?: (id: string) => Promise<boolean>;
}) {
  const tr = useT();
  const [extOpen, setExtOpen] = useState(false);
  const [q, setQ] = useState("");
  const msgs = useMessageSearch(props.searchMessages, props.threads, props.workspace, q);
  const [menu, setMenu] = useState<{ id: string; anchor: DOMRect; trigger: HTMLElement } | null>(null);
  /** Chat đang chờ xác nhận xoá; `trigger` = nút ⋯ để trả focus khi huỷ. */
  const [delTarget, setDelTarget] = useState<{ id: string; trigger: HTMLElement } | null>(null);
  const [copiedId, setCopiedId] = useState("");
  const [archOpen, setArchOpen] = useState(false);

  useEffect(() => {
    if (!copiedId) return;
    const id = window.setTimeout(() => setCopiedId(""), 1200);
    return () => window.clearTimeout(id);
  }, [copiedId]);

  function closeMenu(refocus: boolean) {
    if (refocus) menu?.trigger.focus();
    setMenu(null);
  }

  function copy(id: string, text: string) {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => setCopiedId(id))
      .catch(() => {});
  }

  function menuItems(t: ChatThread): MenuItem[] {
    const done = (fn: () => void) => () => {
      closeMenu(false);
      fn();
    };
    const items: MenuItem[] = [];
    if (props.onOpenInTab)
      items.push(
        {
          id: "tab",
          label: tr("history.openInTab"),
          icon: <PanelTop size={14} />,
          run: done(() => props.onOpenInTab?.(t.id)),
        },
        "divider",
      );
    if (props.onPin && !t.archived)
      items.push(pinItem(t, tr, done(() => props.onPin?.(t.id, !t.pinned))));
    if (props.onMarkUnread)
      items.push({
        id: "unread",
        label: tr(t.unread ? "history.markRead" : "history.markUnread"),
        icon: <CircleDot size={14} />,
        kbd: "U",
        run: done(() => props.onMarkUnread?.(t.id, !t.unread)),
      });
    items.push(renameItem(tr, done(() => startRename(t))));
    if (props.onFork) items.push(forkItem(tr, props.forkDisabled, done(() => props.onFork?.(t.id))));
    if (props.onAttachPr) items.push(attachPrItem(t, tr, done(() => props.onAttachPr?.(t.id))));
    if (props.onDetachPr) items.push(...detachPrItems(props.prs?.[t.id], tr, (url) => done(() => props.onDetachPr?.(t.id, url))));
    items.push(
      "divider",
      copyMarkdownItem(tr, done(() => copy(t.id, threadMarkdown({ title: shownTitle(t.title, tr), lines: t.lines })))),
      copySessionIdItem(t, tr, done(() => copy(t.id, t.sessionId))),
      "divider",
    );
    if (props.onArchive) items.push(archiveItem(t, tr, done(() => props.onArchive?.(t.id, !t.archived))));
    items.push({
      id: "delete",
      label: `${tr("history.deleteShort")}…`,
      icon: <Trash2 size={14} />,
      kbd: "D",
      danger: true,
      run: () => {
        const trigger = menu?.trigger;
        closeMenu(false);
        if (trigger) setDelTarget({ id: t.id, trigger });
      },
    });
    return items;
  }
  const attOf = (id: string) => props.attention?.[id];
  const stateOf = (id: string) => {
    const s = attOf(id)?.state;
    return s === "running" || s === "waiting" ? s : undefined;
  };
  const cutOff = (t: ChatThread) => !stateOf(t.id) && Boolean(t.sessionId && props.cuts?.[t.sessionId]);
  const dotClass = (id: string) => {
    const state = stateOf(id);
    if (state) return `history-dot on ${state}`;
    return id === props.activeId ? "history-dot on" : "history-dot";
  };
  /** `undefined` = no tip (TooltipLayer clears a tip it showed once `title` goes away, T-247). */
  const dotTitle = (id: string) => {
    const a = attOf(id);
    if (a?.state === "running") return tr("history.running");
    if (a?.state !== "waiting") return undefined;
    return a.kind === "question" ? tr("history.waitingQuestion") : a.kind === "plan" ? tr("history.waitingPlan") : tr("history.waiting");
  };
  const [editingId, setEditingId] = useState("");
  const [draft, setDraft] = useState("");

  function startRename(t: ChatThread) {
    setEditingId(t.id);
    setDraft(t.title);
  }

  function commitRename() {
    if (!editingId) return;
    const id = editingId;
    const t = props.threads.find((x) => x.id === id);
    setEditingId("");
    if (t && draft.trim() && draft.trim() !== t.title) props.onRename(id, draft);
  }
  const [now, setNow] = useState(() => Date.now());

  const newestAt = useMemo(() => {
    let max = 0;
    for (const t of props.threads) {
      if (t.workspace !== props.workspace) continue;
      if (t.updatedAt > max) max = t.updatedAt;
    }
    return max || undefined;
  }, [props.threads, props.workspace]);

  useEffect(() => {
    let id = 0;
    function clear() {
      if (id) window.clearInterval(id);
      id = 0;
    }
    function arm() {
      clear();
      if (typeof document !== "undefined" && document.hidden) return;
      const ms = tickMsForNewest(newestAt, Date.now());
      id = window.setInterval(() => {
        const t = Date.now();
        setNow(t);
        const next = tickMsForNewest(newestAt, t);
        if (next !== ms) arm();
      }, ms);
    }
    function onVis() {
      if (document.hidden) clear();
      else {
        setNow(Date.now());
        arm();
      }
    }
    arm();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clear();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [newestAt]);

  const active = props.threads.find((t) => t.id === props.activeId);
  const { groups, archived } = useMemo(
    () => groupThreads(props.threads, props.workspace, q),
    [props.threads, props.workspace, q],
  );

  const empty = groups.length === 0 && archived.length === 0;
  const showArchived = archOpen || Boolean(q.trim());
  const menuThread = menu ? props.threads.find((t) => t.id === menu.id) : undefined;
  const delThread = delTarget ? props.threads.find((t) => t.id === delTarget.id) : undefined;

  function cancelDelete() {
    delTarget?.trigger.focus();
    setDelTarget(null);
  }

  function row(t: ChatThread) {
    const open = menu?.id === t.id;
    return (
      <div
        key={t.id}
        className={`history-item${t.id === props.activeId ? " active" : ""}${t.unread ? " unread" : ""}${
          open ? " menu-open" : ""
        }${t.archived ? " archived" : ""}`}
      >
        {editingId === t.id ? (
          <div className="history-open history-rename">
            <span className={`history-dot ${t.id === props.activeId ? "on" : ""}`} />
            <input
              autoFocus
              value={draft}
              aria-label={tr("history.rename")}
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
            className="history-open"
            title={tr("history.renameTip")}
            onClick={() => props.onSelect(t.id)}
            onDoubleClick={() => startRename(t)}
          >
            <span className={cutOff(t) ? "history-dot on cut" : `${dotClass(t.id)}${t.unread ? " unread" : ""}`} title={dotTitle(t.id)}>
              {stateOf(t.id) === "running" ? <RunIndicator size="sm" /> : stateOf(t.id) === "waiting" ? <WaitMark ask={attOf(t.id)?.kind === "question"} /> : cutOff(t) ? <Plug size={12} strokeWidth={2} aria-hidden /> : null}
            </span>
            <strong>{shownTitle(t.title, tr)}</strong>
            <em>{copiedId === t.id ? tr("common.copied") : relativeTime(t.updatedAt, now)}</em>
            {attOf(t.id)?.reason ? <span className="history-reason">{attOf(t.id)!.reason}</span> : cutOff(t) ? <span className="history-reason">{tr("cut.row")}</span> : null}
          </button>
        )}
        <button
          type="button"
          className="history-more"
          title={tr("history.more")}
          aria-label={tr("history.more")}
          aria-haspopup="menu"
          aria-expanded={open}
          onMouseDown={(e) => {
            // Không để mousedown "ngoài menu" đóng rồi click mở lại.
            if (open) e.stopPropagation();
          }}
          onClick={(e) => {
            if (open) {
              closeMenu(false);
              return;
            }
            setMenu({ id: t.id, anchor: e.currentTarget.getBoundingClientRect(), trigger: e.currentTarget });
          }}
        >
          <MoreHorizontal size={14} />
        </button>
        {prBadge(t.id)}
      </div>
    );
  }

  /** PR badge (T-101): the chat's most important PR, `+n` for the others; click opens that PR, not the chat. */
  function prBadge(id: string) {
    const list = props.prs?.[id];
    if (!list?.length) return null;
    const main = list[0]!;
    const kind = prKind(main);
    const tip = prTip(list, tr);
    return (
      <button
        type="button"
        className={`history-pr tone-${PR_TONE[kind]}${main.checked_at === undefined ? " unread-pr" : ""}`}
        title={tip}
        aria-label={tip}
        onClick={(e) => {
          e.stopPropagation();
          props.onOpenPr?.(main.url);
        }}
      >
        <PrIcon kind={kind} />
        <span>#{main.number}</span>
        {list.length > 1 ? <span className="history-pr-more">+{list.length - 1}</span> : null}
      </button>
    );
  }

  return (
    <aside className="context history-panel">
      <div className="history-toolbar">
        <button
          type="button"
          className="history-toggle"
          title={tr("shell.toggleAgents")}
          aria-label={tr("shell.hideAgents")}
          onClick={props.onToggle}
        >
          <PanelRight size={15} strokeWidth={1.75} />
        </button>
      </div>
      <ChatOverview
        key={props.activeId}
        overview={props.overview}
        changes={{
          prs: props.prs?.[props.activeId] ?? [],
          ago: (ts) => relativeTime(ts, now),
          onOpen: (url) => props.onOpenPr?.(url),
          onRefresh: props.onRefreshPr && ((url) => props.onRefreshPr!(props.activeId, url)),
          onDetach: props.onDetachPr && ((url) => props.onDetachPr!(props.activeId, url)),
          autoArchive: props.onAutoArchive && {
            on: Boolean(active?.autoArchive),
            pinned: Boolean(active?.pinned),
            onChange: (on) => props.onAutoArchive!(props.activeId, on),
          },
        }}
        onOpenOutput={(path) => props.onOpenOutput?.(path)}
        onStopTask={async (id) => (await props.onStopTask?.(id)) ?? false}
      />
      <button
        type="button"
        className="history-action"
        disabled={!props.workspace}
        onClick={props.onNewChat}
      >
        <Sparkles size={15} />
        {tr("history.newChat")}
      </button>
      <label className="history-action history-search">
        <Search size={15} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("history.search")} />
      </label>
      <button type="button" className="history-action" onClick={props.onCustomize}>
        <SlidersHorizontal size={15} />
        {tr("history.customize")}
      </button>
      <SoftScroll className="history-list" deps={[groups, archived, showArchived, q, props.workspace, empty, props.activeId, now, msgs]}>
        {!props.workspace && <p className="hint">{tr("history.noWorkspace")}</p>}
        {props.workspace && empty && !q && <p className="hint">{tr("history.empty")}</p>}
        {groups.map((g) => (
          <section key={g.id}>
            <span className="history-group">{tr(GROUP_LABEL[g.id])}</span>
            {g.items.map(row)}
          </section>
        ))}
        <MessageHits state={msgs} onOpen={props.onOpenHit} />
        {props.external && props.external.items.length > 0 ? (
          <ExternalGroup external={props.external} open={extOpen || Boolean(q)} onToggle={() => setExtOpen((v) => !v)} q={q} />
        ) : null}
        {archived.length > 0 && (
          <section className="history-archived">
            <button
              type="button"
              className={`history-group history-group-toggle${showArchived ? " open" : ""}`}
              aria-expanded={showArchived}
              onClick={() => setArchOpen((v) => !v)}
            >
              <ChevronRight size={12} />
              {tr("history.archived", { count: archived.length })}
            </button>
            {showArchived && archived.map(row)}
          </section>
        )}
      </SoftScroll>
      {menu && menuThread && (
        <ChatMenu anchor={menu.anchor} items={menuItems(menuThread)} onClose={closeMenu} />
      )}
      {delTarget && delThread && (
        <DeleteChatDialog
          title={shownTitle(delThread.title, tr)}
          turns={delThread.lines.filter((l) => l.kind === "user").length}
          running={props.isRunning?.(delThread.id)}
          onCancel={cancelDelete}
          onDelete={() => {
            setDelTarget(null);
            props.onDelete(delThread.id);
          }}
          onArchive={
            props.onArchive && !delThread.archived
              ? () => {
                  setDelTarget(null);
                  props.onArchive?.(delThread.id, true);
                }
              : undefined
          }
        />
      )}
    </aside>
  );
}
