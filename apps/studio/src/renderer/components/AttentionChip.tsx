import { useRef, useState } from "react";
import { onlyQuestions, type AttentionState, type AttentionSummary, type ChatDot as Dot } from "../attention";
import { useT, type MsgKey, type T } from "../i18n";
import { ChatDot } from "./ChatDot";
import { ChatMenu, type MenuAnchor, type MenuItem } from "./chatMenu";
import { relativeTime, shownTitle } from "./ChatHistoryPanel";
import { WaitMark } from "./WaitMark";

const PARTS: { state: AttentionState; key: MsgKey }[] = [
  { state: "waiting", key: "attention.waiting" },
  { state: "running", key: "attention.running" },
  { state: "new", key: "attention.new" },
];

/** Popover rows: chat title, the AI's question or the time, then the count of other folders. */
export function attentionItems(summary: AttentionSummary, t: T, now: number, open: (threadId: string) => void, dots: Record<string, Dot> = {}): MenuItem[] {
  const items: MenuItem[] = summary.rows.map(({ thread, att }) => ({
    id: thread.id,
    label: shownTitle(thread.title, t),
    detail: att.reason ?? (att.cut ? t("cut.row") : relativeTime(thread.updatedAt, now)),
    icon: <ChatDot dot={dots[thread.id]} />,
    run: () => open(thread.id),
  }));
  if (summary.waitingElsewhere > 0) {
    items.push("divider", { id: "elsewhere", label: t("attention.elsewhere", { n: summary.waitingElsewhere }), icon: null, disabled: true, run: () => undefined });
  }
  return items;
}

/**
 * Titlebar chip "2 waiting · 1 running · 3 new" for the open folder; click lists those chats (T-177,
 * `docs/frontend/status.md` → Attention board). Hidden while every count is 0.
 */
export function AttentionChip(props: { summary: AttentionSummary; dots?: Record<string, Dot>; onOpen: (threadId: string) => void }) {
  const t = useT();
  const btn = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  const { counts } = props.summary;
  const parts = PARTS.filter((p) => counts[p.state] > 0);
  if (!parts.length) return null;
  const text = parts.map((p) => t(p.key, { n: counts[p.state] })).join(" · ");

  function close(refocus: boolean) {
    setAnchor(null);
    if (refocus) btn.current?.focus();
  }

  const items = attentionItems(props.summary, t, Date.now(), (id) => {
    close(false);
    props.onOpen(id);
  }, props.dots);

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`chrome-icon attention-chip${anchor ? " on" : ""}`}
        aria-label={`${t("attention.title")}: ${text}`}
        aria-haspopup="menu"
        aria-expanded={Boolean(anchor)}
        title={t("attention.title")}
        onMouseDown={(e) => {
          // A mousedown outside the open menu closes it; don't let the click reopen it.
          if (anchor) e.stopPropagation();
        }}
        onClick={(e) => (anchor ? close(false) : setAnchor(e.currentTarget.getBoundingClientRect()))}
      >
        {parts.map((p, i) => (
          <span key={p.state} className={`attention-part ${p.state}`}>
            {i > 0 ? <span className="attention-sep">·</span> : null}
            {p.state === "waiting" ? <WaitMark ask={onlyQuestions(props.summary.byId)} /> : null}
            {t(p.key, { n: counts[p.state] })}
          </span>
        ))}
      </button>
      {anchor ? <ChatMenu anchor={anchor} items={items} onClose={close} className="attention-menu" label={t("attention.title")} /> : null}
    </>
  );
}
