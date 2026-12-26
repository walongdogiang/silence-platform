import { useRef, useState } from "react";
import { onlyQuestions, type AttentionState, type AttentionSummary } from "../attention";
import { useT, type MsgKey, type T } from "../i18n";
import { ChatMenu, type MenuAnchor, type MenuItem } from "./chatMenu";
import { relativeTime, shownTitle } from "./ChatHistoryPanel";
import { RunIndicator } from "./RunIndicator";
import { WaitMark } from "./WaitMark";

const PARTS: { state: AttentionState; key: MsgKey }[] = [
  { state: "waiting", key: "attention.waiting" },
  { state: "running", key: "attention.running" },
  { state: "new", key: "attention.new" },
];

/** Popover rows: chat title, the AI's question or the time, then the count of other folders. */
export function attentionItems(summary: AttentionSummary, t: T, now: number, open: (threadId: string) => void): MenuItem[] {
  const items: MenuItem[] = summary.rows.map(({ thread, att }) => ({
    id: thread.id,
    label: shownTitle(thread.title, t),
    detail: att.reason ?? (att.cut ? t("cut.row") : relativeTime(thread.updatedAt, now)),
    icon:
      att.state === "running" ? (
        <span className="history-dot on running">
          <RunIndicator size="sm" />
        </span>
      ) : (
        att.state === "waiting" ? (
          <span className="history-dot on waiting">
            <WaitMark ask={att.kind === "question"} />
          </span>
        ) : (
          <span className="history-dot on" />
        )
      ),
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
export function AttentionChip(props: { summary: AttentionSummary; onOpen: (threadId: string) => void }) {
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
  });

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
