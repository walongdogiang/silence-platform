import { useEffect, useState } from "react";
import { useT } from "../i18n";
import type { SessionOverview } from "../types";
import type { ChatChangesProps } from "./ChatChanges";
import { relativeTime } from "./ChatHistoryPanel";
import { ChatOverview, hasOverview, type ChatSteps } from "./ChatOverview";
import { ColumnGrip } from "./ColumnGrip";

/**
 * Right column (T-372.1): what the open chat changed, runs in the background and made, and where it works. App shows it
 * once the chat has a message and steps it aside for the pane. It is there before the core answered, so that going from
 * chat to chat never moves the conversation. Give it `key={chat id}` (see `ChatOverview`).
 */
export function ChatDetails(props: {
  width: number;
  onResize: (width: number) => void;
  onReset: () => void;
  overview?: SessionOverview;
  /** The steps of the turn that runs. */
  steps?: ChatSteps;
  changes: Omit<ChatChangesProps, "ago">;
  onOpenOutput: (path: string) => void;
  onStopTask: (id: string) => Promise<boolean>;
  onFocusLost: () => void;
}) {
  const tr = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <aside className="chat-details" aria-label={tr("details.title")}>
      <ColumnGrip edge="left" label={tr("details.resize")} title={tr("shell.resizeColumn")} width={props.width} onResize={props.onResize} onReset={props.onReset} />
      {/* The strip under the window's corner: it moves the window. */}
      <div className="col-head" />
      <div className="chat-details-body">
      {props.steps || hasOverview(props.overview, props.changes) ? (
        <ChatOverview overview={props.overview} steps={props.steps} changes={{ ...props.changes, ago: (ts) => relativeTime(ts, now) }} onOpenOutput={props.onOpenOutput} onStopTask={props.onStopTask} onFocusLost={props.onFocusLost} />
      ) : (
        <p className="hint">{tr("details.empty")}</p>
      )}
      </div>
    </aside>
  );
}
