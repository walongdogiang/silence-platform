import { Clock, Folder } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChatAttention, ChatDot as Dot } from "../attention";
import { ago, folderName } from "../chatList";
import { useT } from "../i18n";
import type { ChatThread } from "../models";
import { PR_TONE, prKind, prStateText } from "../prBadge";
import type { PrInfo } from "../types";
import { ChatDot } from "./ChatDot";
import { shownTitle } from "./ChatHistoryPanel";
import { PrIcon } from "./PrIcon";

export const CARD_ID = "chat-card";
/** PRs named on the card; the others are counted. */
const CARD_PRS = 3;

/**
 * What a row of the chat list has no room for (T-372.3): the whole name, why the chat has its dot, its PRs, the project
 * and when it was last used. Beside the column, for the pointer and the keyboard focus alike; it takes no clicks.
 */
export function ChatCard(props: {
  thread: ChatThread;
  /** The chat's own dot. */
  dot?: Dot;
  /** The dot its row shows, when that one is of a fork folded into it. */
  inside?: Dot;
  att?: ChatAttention;
  /** Its last turn was cut off (T-359). */
  cut?: boolean;
  prs?: PrInfo[];
  /** Right edge of the column, top of the row. */
  at: { x: number; y: number };
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState<number | null>(null);
  const { x, y } = props.at;
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 0;
    setTop(Math.max(8, Math.min(y, window.innerHeight - h - 8)));
  }, [x, y, props.thread.id]);
  const prs = props.prs ?? [];
  const [key, n] = ago(props.thread.updatedAt, Date.now());
  const why = props.att?.reason ?? (props.dot ? t(props.dot.label) : props.cut ? t("cut.row") : "");
  return createPortal(
    <div ref={ref} id={CARD_ID} className="chat-card" role="tooltip" style={{ left: x + 6, top: top ?? y, visibility: top === null ? "hidden" : "visible" }}>
      <strong className="chat-card-name">{shownTitle(props.thread.title, t)}</strong>
      {why ? (
        <span className="chat-card-line">
          <ChatDot dot={props.dot} quiet />
          <span className="chat-card-why">{why}</span>
        </span>
      ) : null}
      {props.inside ? (
        <span className="chat-card-line">
          <ChatDot dot={props.inside} quiet />
          <span>{t("chats.inside", { state: t(props.inside.label) })}</span>
        </span>
      ) : null}
      {prs.slice(0, CARD_PRS).map((p) => (
        <span key={p.url} className={`chat-card-line tone-${PR_TONE[prKind(p)]}`}>
          <PrIcon kind={prKind(p)} size={16} />
          <span className="chat-card-pr">
            #{p.number} {p.title}
          </span>
          <span className="chat-card-state">{prStateText(p, t)}</span>
        </span>
      ))}
      {prs.length > CARD_PRS ? <span className="chat-card-line chat-card-more">{t("chats.morePrs", { count: prs.length - CARD_PRS })}</span> : null}
      <span className="chat-card-line">
        <Folder size={16} aria-hidden />
        <span>{folderName(props.thread.workspace)}</span>
      </span>
      <span className="chat-card-line">
        <Clock size={16} aria-hidden />
        <span>{t("chats.updated", { ago: t(key, { n }) })}</span>
      </span>
    </div>,
    document.body,
  );
}
