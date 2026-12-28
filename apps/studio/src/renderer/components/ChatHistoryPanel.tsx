import {
  Archive,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Folder,
  ListFilter,
  MessagesSquare,
  PanelTop,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TerminalSquare,
  X,
} from "lucide-react";
import type { ChatAttention, ChatDot as Dot } from "../attention";
import { ChatDot } from "./ChatDot";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { translate, useT, type MsgKey, type T } from "../i18n";
import type { ExternalItem } from "./ExternalSessionView";
import type { ChatLine, ChatThread } from "../models";
import { addReplyBlock } from "../replyText";
import { foldText, hitRows, messageQuery, MSG_SEARCH_DEBOUNCE_MS, searchScope, type SearchHit, type SearchResult } from "../chatSearch";
import { folderKey, sameSpelling } from "../chatFolder";
import {
  chatGroups,
  chatKey,
  findChats,
  folderName,
  foldsOver,
  holdStatus,
  LIST_KEY,
  loadList,
  projectNames,
  projectOrder,
  STATUS_LABEL,
  type ChatGroup,
  type ChatRowData,
  type GroupBy,
  type Held,
  type ListInput,
  type Show,
} from "../chatList";
import { activityAt } from "../threadActivity";
import { DeleteChatDialog } from "./DeleteChatDialog";
import { SoftScroll } from "./SoftScroll";
import type { PrInfo } from "../types";
import { ColumnGrip } from "./ColumnGrip";
import { ChatCard } from "./ChatCard";
import { ChatRow } from "./ChatRow";
import {
  archiveItem,
  attachPrItem,
  detachPrItems,
  ChatMenu,
  copyMarkdownItem,
  copySessionIdItem,
  forkItem,
  openPrItems,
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
    // One way to write each folder: chats are told apart by it all over the app.
    const folders = [localStorage.getItem("silence.shell.workspace") ?? ""];
    return parsed.map((t) => {
      const workspace = t.workspace ? sameSpelling(t.workspace, folders) : t.workspace;
      if (workspace && !folders.includes(workspace)) folders.push(workspace);
      // Builds before T-249 saved the Rust Engine's `mode_suggest` line; nothing draws it any more.
      const lines = t.lines?.some(isLegacyLine) ? t.lines.filter((l) => !isLegacyLine(l)) : t.lines;
      // Until T-372.3 a name made from the first message was cut at 48: give it the rest back. Any other name stays.
      const title = lines && !titleLocked(t) && t.title.length === OLD_TITLE_MAX && t.title === titleFrom(lines, "", OLD_TITLE_MAX) ? titleFrom(lines, t.title) : t.title;
      return { ...t, workspace, lines, title };
    });
  } catch {
    return [];
  }
}

/** Longest name, also of one typed by hand; the list fades what does not fit. */
export const TITLE_MAX = 80;
const OLD_TITLE_MAX = 48;

/** Title from the first user message with text (one may be only images); `fallback` (e.g. "New chat" in the UI language) when there is none. */
export function titleFrom(lines: ChatLine[], fallback: string, max = TITLE_MAX): string {
  const u = lines.find((l) => l.kind === "user" && l.text.trim());
  if (u?.kind === "user") {
    const t = u.text.trim().replace(/\s+/g, " ");
    // Viết hoa chữ đầu (Unicode: "sửa" → "Sửa"); chỉ đụng ký tự đầu, giữ nguyên phần còn lại.
    const first = Array.from(t)[0] ?? "";
    const cased = first.toLocaleUpperCase() + t.slice(first.length);
    return cased.length > max ? `${cased.slice(0, max - 1)}…` : cased;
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

export function relativeTime(ts: number, now: number): string {
  const sec = Math.max(0, Math.round((now - ts) / 1000));
  if (sec < 60) return `${Math.max(1, sec)}s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h`;
  return `${Math.round(hr / 24)}d`;
}

/** Outside sessions, by project, newest first; `q` = the text of the Search box: then one group, none without a match. */
export function ExternalList(props: { external?: { items: ExternalItem[]; openId?: string; onOpen: (item: ExternalItem) => void }; q?: string }) {
  const tr = useT();
  const { external } = props;
  const text = foldText(props.q?.trim() ?? "");
  const items = (external?.items ?? []).filter((x) => !text || foldText(`${x.title} ${x.workspace}`).includes(text));
  if (!external || !items.length) return text ? null : <p className="hint">{tr("chats.noExternal")}</p>;
  const names = projectNames(items.map((x) => x.workspace));
  const groups = new Map<string, ExternalItem[]>();
  for (const x of items) {
    const key = text ? "" : folderKey(x.workspace);
    groups.set(key, [...(groups.get(key) ?? []), x]);
  }
  return (
    <>
      {[...groups].map(([key, xs]) => (
        <section key={key} className="history-external">
          <span className="history-group">{key ? names.get(key) : tr("history.external", { count: xs.length })}</span>
          {xs.slice(0, 50).map((x) => (
            <button
              key={x.backend_session_id}
              type="button"
              className={`history-item history-external-item${external.openId === x.backend_session_id ? " active" : ""}`}
              title={x.workspace}
              onClick={() => external.onOpen(x)}
            >
              <TerminalSquare size={13} aria-hidden="true" />
              <span className="history-title">{x.title || tr("external.untitled")}</span>
              {key ? null : <small className="history-ext-where">{folderName(x.workspace)}</small>}
            </button>
          ))}
        </section>
      ))}
    </>
  );
}

type MsgSearch =
  | { status: "off" }
  | { status: "loading"; query: string }
  | { status: "error"; query: string }
  | { status: "done"; query: string; rows: { hit: SearchHit; thread: ChatThread }[]; truncated: boolean };

/**
 * Message search behind the history's Search box (T-180): waits `MSG_SEARCH_DEBOUNCE_MS` after the last
 * key, searches the started chats of every project (archived too), drops answers to an older query.
 */
function useMessageSearch(
  search: ((query: string, ids: string[]) => Promise<SearchResult>) | undefined,
  threads: ChatThread[],
  q: string,
): MsgSearch {
  const query = search ? messageQuery(q) : "";
  const [state, setState] = useState<MsgSearch>({ status: "off" });
  const scope = useMemo(() => searchScope(threads), [threads]);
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

/** "Messages" group: one row per hit, the match highlighted (T-180); one of another project says which. */
function MessageHits(props: { state: MsgSearch; workspace: string; onOpen?: (threadId: string, hit: SearchHit, query: string) => void }) {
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
            {thread.workspace === props.workspace ? null : <small>{folderName(thread.workspace)}</small>}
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

const NO_DOTS: Record<string, Dot> = {};
const NOTHING: ReadonlySet<string> = new Set();
/** Every group in full: search results are not cut. */
const EVERYTHING = { has: () => true } as unknown as ReadonlySet<string>;

/** How long the pointer or the focus rests on a row before its card shows. */
const CARD_DELAY_MS = 350;

/** The info card of the row under the pointer, or with the keyboard focus. */
function useCard(panelRef: RefObject<HTMLElement>) {
  const [card, setCard] = useState<{ id: string; at: { x: number; y: number } } | null>(null);
  const wait = useRef<{ id: string; timer: number } | null>(null);
  const cancel = () => {
    if (wait.current) window.clearTimeout(wait.current.timer);
    wait.current = null;
  };
  const hide = () => {
    cancel();
    setCard(null);
  };
  const point = (id: string, row: HTMLElement | null) => {
    if (!row) return hide();
    if (card?.id === id || wait.current?.id === id) return;
    hide();
    wait.current = {
      id,
      timer: window.setTimeout(() => {
        wait.current = null;
        if (row.isConnected) setCard({ id, at: { x: panelRef.current?.getBoundingClientRect().right ?? 0, y: row.getBoundingClientRect().top } });
      }, CARD_DELAY_MS),
    };
  };
  useEffect(() => cancel, []);
  useEffect(() => {
    if (!card) return;
    // Esc is for the card alone: it must not go on to deny an approval card.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setCard(null);
    };
    const off = () => setCard(null);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", off, true);
    // Only of the list: the open chat scrolls by itself while an answer comes in.
    const onScroll = (e: Event) => panelRef.current?.contains(e.target as Node) && setCard(null);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", off);
    window.addEventListener("resize", off);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", off, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", off);
      window.removeEventListener("resize", off);
    };
  }, [card]);
  return { card, point, hide };
}

export function ChatHistoryPanel(props: {
  /** Column width in px; the user drags the right edge (`ColumnGrip`). */
  width: number;
  onResize: (width: number) => void;
  onReset: () => void;
  /** The open folder. */
  workspace: string;
  /** Chats of every folder. */
  threads: ChatThread[];
  activeId: string;
  /** Folder of the project at the top (`App.tsx::topProject`); missing = the open one. */
  top?: string;
  /** A chat opened from outside the list: its row is unfolded and scrolled to, once per `n`. */
  reveal?: { id: string; n: number } | null;
  /** The dot of each chat, by thread id (`attention.ts::chatDots`). */
  dots?: Record<string, Dot>;
  /** Per thread: the question the AI asks goes on the chat's card (`attention.ts`, T-177). */
  attention?: Record<string, ChatAttention>;
  /** Session ids of chats whose last turn was cut off when 5ilence went away (T-359). */
  cuts?: Record<string, unknown>;
  /** `dir`: the project whose + was clicked; missing = the open one. */
  onNewChat: (dir?: string) => void;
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
  /** Sessions made in Claude desktop / terminal (TS core, roadmap 1.10); opened read-only. */
  external?: { items: ExternalItem[]; openId?: string; onOpen: (item: ExternalItem) => void };
  /** Search the chats' messages (core `session.search`, T-180); missing = the core is off, titles only. */
  searchMessages?: (query: string, sessionIds: string[]) => Promise<SearchResult>;
  /** A message hit was clicked: open its chat and scroll to it. */
  onOpenHit?: (threadId: string, hit: SearchHit, query: string) => void;
  /** PRs each chat opened, by thread id, most important first (`prBadge.ts::prsByThread`, T-101). */
  prs?: Record<string, PrInfo[]>;
  /** ⋯ → Open PR #n: the PR's page. */
  onOpenPr?: (url: string) => void;
  /** ⋯ → Attach PR… (T-194): attach a PR opened outside the chat; missing = the core is off. */
  onAttachPr?: (id: string) => void;
  /** ⋯ → Detach PR #n (T-259): take that PR off the chat at once; missing = the core is off. */
  onDetachPr?: (id: string, url: string) => void;
}) {
  const tr = useT();
  const { threads, workspace, activeId } = props;
  const dots = props.dots ?? NO_DOTS;
  const panelRef = useRef<HTMLElement>(null);
  const [q, setQ] = useState("");
  const searching = Boolean(q.trim());
  const msgs = useMessageSearch(props.searchMessages, threads, q);
  const [show, setShow] = useState<Show>("active");
  const [list, setList] = useState(() => loadList(typeof localStorage === "undefined" ? null : localStorage.getItem(LIST_KEY)));
  /** Groups shown in full, until the list is drawn anew. */
  const [long, setLong] = useState<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = useState<{ id: string; anchor: DOMRect; trigger: HTMLElement } | null>(null);
  const [filter, setFilter] = useState<{ anchor: DOMRect; trigger: HTMLElement } | null>(null);
  /** Chat đang chờ xác nhận xoá; `trigger` = nút ⋯ để trả focus khi huỷ. */
  const [delTarget, setDelTarget] = useState<{ id: string; trigger: HTMLElement } | null>(null);
  const [copiedId, setCopiedId] = useState("");
  const [editingId, setEditingId] = useState("");
  const { card, point, hide } = useCard(panelRef);
  /**
   * Who gets the focus when what had it goes away: with the focus on nothing, Esc would deny a waiting approval card. `gone`: only
   * once that row is off the page (it may come back in another group). `next`: a row, else the filter button for "filter".
   */
  const nextFocus = useRef<{ gone?: HTMLElement; next?: string; filter?: true } | null>(null);

  // ---- what is listed ----

  const orderRef = useRef<string[]>([]);
  orderRef.current = projectOrder(orderRef.current, threads.filter(chatStarted), props.top || workspace);
  const heldRef = useRef<Held>();
  const dotsBefore = useRef(dots);
  heldRef.current = holdStatus(heldRef.current, activeId, dotsBefore.current, dots);
  dotsBefore.current = dots;
  const input: ListInput = {
    threads,
    // Archived chats have no status to go by.
    by: show === "archived" ? "project" : list.by,
    archived: show === "archived",
    dots,
    activeId,
    workspace,
    order: orderRef.current,
    folded: new Set(list.folded),
    long,
    held: heldRef.current,
  };
  const groups = searching || show === "external" ? [] : chatGroups(input);
  const found = searching ? findChats(threads, q, (t) => shownTitle(t.title, tr)) : null;
  const foundGroups = found ? chatGroups({ ...input, threads: found.active, by: "project", archived: false, workspace: "", folded: NOTHING, long: EVERYTHING }) : [];

  function saveList(next: typeof list) {
    // Folds of chats that are gone go too.
    const known = new Set(threads.map((t) => chatKey(t.id)));
    const kept = { ...next, folded: next.folded.filter((k) => !k.startsWith("c:") || known.has(k)) };
    setList(kept);
    localStorage.setItem(LIST_KEY, JSON.stringify(kept));
  }
  const fold = (key: string) => saveList({ ...list, folded: list.folded.includes(key) ? list.folded.filter((k) => k !== key) : [...list.folded, key] });
  function toggleLong(key: string) {
    setLong((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  // A chat opened by F8, the chip or a notice: show its row, whatever is folded or filtered.
  const revealed = useRef(props.reveal?.n ?? 0);
  const [scrollTo, setScrollTo] = useState("");
  useEffect(() => {
    if (!props.reveal || props.reveal.n === revealed.current) return;
    revealed.current = props.reveal.n;
    const over = foldsOver({ ...input, by: list.by, archived: false }, props.reveal.id);
    setShow("active");
    setQ("");
    if (over.some((k) => list.folded.includes(k))) saveList({ ...list, folded: list.folded.filter((k) => !over.includes(k)) });
    setScrollTo(props.reveal.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.reveal]);
  useEffect(() => {
    if (!scrollTo) return;
    rowOf(scrollTo)?.scrollIntoView({ block: "nearest" });
    setScrollTo("");
  }, [scrollTo]);

  const rowOf = (id: string) => panelRef.current?.querySelector<HTMLElement>(`[data-chat="${CSS.escape(id)}"]`);

  // ---- actions ----

  useEffect(() => {
    if (!copiedId) return;
    const id = window.setTimeout(() => setCopiedId(""), 1200);
    return () => window.clearTimeout(id);
  }, [copiedId]);

  /** Called before chat `id` leaves the list by the user's hand. */
  function leaves(id: string) {
    const ids = [...(panelRef.current?.querySelectorAll<HTMLElement>("[data-chat]") ?? [])].map((e) => e.dataset.chat!);
    const at = ids.indexOf(id);
    nextFocus.current = { gone: rowOf(id) ?? undefined, next: ids[at + 1] ?? ids[at - 1] };
  }
  useEffect(() => {
    const f = nextFocus.current;
    if (!f || f.gone?.isConnected) return;
    nextFocus.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const row = f.filter ? panelRef.current?.querySelector<HTMLElement>("[data-filter]") : f.next ? rowOf(f.next)?.querySelector<HTMLElement>(".history-open") : null;
    (row ?? document.querySelector<HTMLElement>(".composer textarea"))?.focus({ preventScroll: true });
  });

  function archive(t: ChatThread) {
    hide();
    leaves(t.id);
    props.onArchive?.(t.id, !t.archived);
  }

  /** The archived view shows chats that are put away: opening one takes it out of there, so the view goes back. */
  function open(id: string) {
    hide();
    setShow("active");
    props.onSelect(id);
  }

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
      closeMenu(true);
      fn();
    };
    /** These move the row, which can take the focus from it. */
    const moves = (fn: () => void) =>
      done(() => {
        nextFocus.current = { next: t.id };
        fn();
      });
    const items: MenuItem[] = [];
    // Tabs are those of the open project.
    if (props.onOpenInTab && t.workspace === workspace)
      items.push(
        {
          id: "tab",
          label: tr("history.openInTab"),
          icon: <PanelTop size={18} />,
          run: done(() => props.onOpenInTab?.(t.id)),
        },
        "divider",
      );
    if (props.onPin && !t.archived)
      items.push(pinItem(t, tr, moves(() => props.onPin?.(t.id, !t.pinned))));
    if (props.onMarkUnread)
      items.push({
        id: "unread",
        label: tr(t.unread ? "history.markRead" : "history.markUnread"),
        icon: <CircleDot size={18} />,
        kbd: "U",
        run: moves(() => props.onMarkUnread?.(t.id, !t.unread)),
      });
    items.push(renameItem(tr, done(() => setEditingId(t.id))));
    if (props.onFork) items.push(forkItem(tr, props.forkDisabled, done(() => props.onFork?.(t.id))));
    if (props.onOpenPr) items.push(...openPrItems(props.prs?.[t.id], tr, (url) => done(() => props.onOpenPr?.(url))));
    if (props.onAttachPr) items.push(attachPrItem(t, tr, done(() => props.onAttachPr?.(t.id))));
    if (props.onDetachPr) items.push(...detachPrItems(props.prs?.[t.id], tr, (url) => done(() => props.onDetachPr?.(t.id, url))));
    items.push(
      "divider",
      copyMarkdownItem(tr, done(() => copy(t.id, threadMarkdown({ title: shownTitle(t.title, tr), lines: t.lines })))),
      copySessionIdItem(t, tr, done(() => copy(t.id, t.sessionId))),
      "divider",
    );
    if (props.onArchive) items.push(archiveItem(t, tr, done(() => archive(t))));
    items.push({
      id: "delete",
      label: `${tr("history.deleteShort")}…`,
      icon: <Trash2 size={18} />,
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

  function filterItems(): MenuItem[] {
    const pick = (fn: () => void) => () => {
      filter?.trigger.focus();
      setFilter(null);
      // The button may move to another head with what is picked.
      nextFocus.current = { filter: true };
      fn();
    };
    const by = (v: GroupBy, label: MsgKey, icon: ReactNode): MenuItem => ({ id: v, label: tr(label), icon, checked: list.by === v, run: pick(() => saveList({ ...list, by: v })) });
    const what = (v: Show, label: MsgKey, icon: ReactNode): MenuItem => ({ id: v, label: tr(label), icon, checked: show === v, run: pick(() => setShow(v)) });
    return [
      by("project", "chats.byProject", <Folder size={18} />),
      by("status", "chats.byStatus", <CircleDot size={18} />),
      "divider",
      what("active", "chats.active", <MessagesSquare size={18} />),
      what("archived", "chats.archived", <Archive size={18} />),
      ...(props.external ? [what("external", "chats.external", <TerminalSquare size={18} />)] : []),
    ];
  }

  const menuThread = menu ? threads.find((t) => t.id === menu.id) : undefined;
  const delThread = delTarget ? threads.find((t) => t.id === delTarget.id) : undefined;

  function cancelDelete() {
    delTarget?.trigger.focus();
    setDelTarget(null);
  }

  // ---- drawing ----

  function row(r: ChatRowData) {
    const { id } = r.thread;
    return (
      <ChatRow
        key={id}
        row={r}
        active={id === activeId}
        menuOpen={menu?.id === id}
        onRenamed={
          editingId === id
            ? (title, byKey) => {
                setEditingId("");
                if (title) props.onRename(id, title);
                // A click elsewhere ended it: the focus is on its way there.
                if (byKey) nextFocus.current = { next: id };
              }
            : undefined
        }
        copied={copiedId === id}
        described={card?.id === id}
        prs={props.prs?.[id]}
        onOpen={() => open(id)}
        onRename={() => {
          hide();
          setEditingId(id);
        }}
        onFold={() => fold(chatKey(id))}
        onArchive={props.onArchive ? () => archive(r.thread) : undefined}
        onMenu={(trigger) => {
          hide();
          if (menu?.id === id) closeMenu(false);
          else setMenu({ id, anchor: trigger.getBoundingClientRect(), trigger });
        }}
        onPoint={(el) => point(id, menu || filter ? null : el)}
      />
    );
  }
  const plain = (t: ChatThread) => row({ thread: t, child: false, kids: 0, folded: false, dot: dots[t.id] });

  const filterButton = (
    <button
      type="button"
      data-filter=""
      className={`history-head-btn${filter ? " on" : ""}`}
      title={tr("chats.filter")}
      aria-haspopup="menu"
      aria-expanded={Boolean(filter)}
      onMouseDown={(e) => {
        if (filter) e.stopPropagation();
      }}
      onClick={(e) => setFilter(filter ? null : { anchor: e.currentTarget.getBoundingClientRect(), trigger: e.currentTarget })}
    >
      <ListFilter size={17} />
    </button>
  );

  function group(g: ChatGroup, i: number) {
    const name = g.status ? tr(STATUS_LABEL[g.status]) : g.name;
    const add = tr("chats.newIn", { project: name });
    return (
      <section key={g.key} aria-label={name}>
        <div className="history-head">
          <button type="button" className="history-head-name" title={g.path} aria-expanded={!g.folded} onClick={() => fold(g.key)}>
            <span>{name}</span>
            {g.folded ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
          </button>
          {g.dot ? <ChatDot dot={g.dot} name={tr("chats.inside", { state: tr(g.dot.label) })} /> : null}
          {i === 0 && show === "active" ? filterButton : null}
          {g.path && show === "active" ? (
            <button type="button" className={`history-head-btn${i === 0 || g.path === workspace ? "" : " late"}`} title={add} onClick={() => props.onNewChat(g.path)}>
              <Plus size={17} />
            </button>
          ) : null}
        </div>
        {g.rows.map(row)}
        {!g.folded && !g.rows.length ? <p className="hint">{tr("history.empty")}</p> : null}
        {g.more || g.long ? (
          <button type="button" className="history-long" onClick={() => toggleLong(g.key)}>
            {g.more ? tr("chats.showMore", { count: g.more }) : tr("chats.showLess")}
          </button>
        ) : null}
      </section>
    );
  }

  const cardThread = card && !menu && !filter && !editingId ? threads.find((t) => t.id === card.id) : undefined;
  const cardRow = cardThread && [...groups, ...foundGroups].flatMap((g) => g.rows).find((r) => r.thread.id === cardThread.id);
  const own = cardThread && dots[cardThread.id];

  return (
    <aside ref={panelRef} className="history-panel" aria-label={tr("history.title")} style={{ width: props.width }}>
      <ColumnGrip edge="right" label={tr("history.resize")} title={tr("shell.resizeColumn")} width={props.width} onResize={props.onResize} onReset={props.onReset} />
      <SoftScroll className="history-list" deps={[groups.map((g) => `${g.key} ${g.rows.length} ${g.more}`).join(), q, show, msgs, threads.length, props.external?.items.length]}>
        <div className="history-scroll">
          <button type="button" className="history-action" disabled={!workspace} onClick={() => props.onNewChat()}>
            <Sparkles size={20} />
            {tr("history.newChat")}
          </button>
          <label className="history-action history-search">
            <Search size={20} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("history.search")} />
          </label>
          <button type="button" className="history-action" onClick={props.onCustomize}>
            <SlidersHorizontal size={20} />
            {tr("history.customize")}
          </button>
          <div className="history-chats">
            {searching ? null : show !== "active" ? (
              <div className="history-shown">
                <span>{tr(show === "archived" ? "chats.archived" : "chats.external")}</span>
                {filterButton}
                <button type="button" className="history-head-btn" title={tr("chats.back")} onClick={() => {
                    nextFocus.current = { filter: true };
                    setShow("active");
                  }}>
                  <X size={17} />
                </button>
              </div>
            ) : !groups.length ? (
              <>
                <div className="history-shown">
                  <span>{tr("history.title")}</span>
                  {filterButton}
                </div>
                <p className="hint">{tr(workspace ? "history.empty" : "history.noWorkspace")}</p>
              </>
            ) : null}
            {groups.map(group)}
            {!searching && show === "archived" && !groups.length ? <p className="hint">{tr("chats.noArchived")}</p> : null}
            {!searching && show === "external" ? <ExternalList external={props.external} /> : null}
            {found ? (
              <>
                {foundGroups.map((g) => (
                  <section key={g.key} aria-label={g.name}>
                    <span className="history-group">{g.name}</span>
                    {g.rows.map(row)}
                  </section>
                ))}
                <MessageHits
                  state={msgs}
                  workspace={workspace}
                  onOpen={(...hit) => {
                    setShow("active");
                    props.onOpenHit?.(...hit);
                  }}
                />
                <ExternalList external={props.external} q={q} />
                {found.archived.length ? (
                  <section className="history-archived">
                    <span className="history-group">{tr("history.archived", { count: found.archived.length })}</span>
                    {found.archived.map(plain)}
                  </section>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      </SoftScroll>
      {menu && menuThread && (
        <ChatMenu anchor={menu.anchor} items={menuItems(menuThread)} onClose={closeMenu} />
      )}
      {filter ? (
        <ChatMenu
          anchor={filter.anchor}
          items={filterItems()}
          label={tr("chats.filter")}
          onClose={(refocus) => {
            if (refocus) filter.trigger.focus();
            setFilter(null);
          }}
        />
      ) : null}
      {card && cardThread ? (
        <ChatCard
          thread={cardThread}
          at={card.at}
          dot={own}
          inside={cardRow?.dot && cardRow.dot !== own ? cardRow.dot : undefined}
          att={props.attention?.[cardThread.id]}
          cut={Boolean(cardThread.sessionId && props.cuts?.[cardThread.sessionId])}
          prs={props.prs?.[cardThread.id]}
        />
      ) : null}
      {delTarget && delThread && (
        <DeleteChatDialog
          title={shownTitle(delThread.title, tr)}
          turns={delThread.lines.filter((l) => l.kind === "user").length}
          running={props.isRunning?.(delThread.id)}
          onCancel={cancelDelete}
          onDelete={() => {
            setDelTarget(null);
            leaves(delThread.id);
            props.onDelete(delThread.id);
          }}
          onArchive={
            props.onArchive && !delThread.archived
              ? () => {
                  setDelTarget(null);
                  archive(delThread);
                }
              : undefined
          }
        />
      )}
    </aside>
  );
}
