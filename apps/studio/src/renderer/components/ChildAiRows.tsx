import { Bot, Square } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { aiName } from "../ais";
import { stopChildAi } from "../childAis";
import { useT } from "../i18n";
import type { ChildAi } from "../types";
import { ChatDot } from "./ChatDot";

/**
 * The AIs that work for a chat's AI, under the chat's row (T-372.7). One that is done goes away by itself, but not from under the
 * pointer or the focus, where the next click would hit another row, and not while it is open.
 */
export function ChildAiRows(props: { session: string; ais: ChildAi[]; /** Under a fork, one step further in. */ deep: boolean; openId?: string; onOpen: (ai: ChildAi) => void; onFocusLost: () => void }) {
  const [held, setHeld] = useState("");
  const shown = useRef<ChildAi[]>([]);
  const rows = [...props.ais, ...shown.current.filter((c) => (c.id === held || c.id === props.openId) && !props.ais.some((x) => x.id === c.id))].sort((a, b) => a.since - b.since);
  shown.current = rows;
  return rows.map((ai) => (
    <ChildAiRow
      key={ai.id}
      {...props}
      ai={ai}
      over={!props.ais.some((x) => x.id === ai.id)}
      onHold={(on) => setHeld((was) => (on ? ai.id : was === ai.id ? "" : was))}
    />
  ));
}

function ChildAiRow(props: { session: string; ai: ChildAi; over: boolean; deep: boolean; openId?: string; onOpen: (ai: ChildAi) => void; onHold: (on: boolean) => void; onFocusLost: () => void }) {
  const t = useT();
  const { ai, over } = props;
  const [asked, setAsked] = useState<"stopping" | "failed">();
  const row = useRef<HTMLDivElement>(null);
  const name = `${aiName(ai.cli)} · ${ai.goal}`;
  // The row goes with the focus in it: on nothing, Esc would deny a waiting approval card.
  const lost = useRef(props.onFocusLost);
  lost.current = props.onFocusLost;
  // Before it is off the page: after that nothing has the focus any more.
  useLayoutEffect(() => {
    const el = row.current;
    return () => void (el?.contains(document.activeElement) && lost.current());
  }, []);
  async function stop() {
    if (over || asked === "stopping") return;
    setAsked("stopping");
    if (!(await stopChildAi(props.session, ai.id))) setAsked("failed");
  }
  return (
    <div
      ref={row}
      className={`history-item child ai-row${props.deep ? " deep" : ""}${over ? " over" : ""}${props.openId === ai.id ? " active" : ""}`}
      data-ai={ai.id}
      onPointerEnter={() => props.onHold(true)}
      onPointerLeave={() => props.onHold(false)}
      onFocus={(e) => e.target.matches(":focus-visible") && props.onHold(true)}
      onBlur={() => props.onHold(false)}
    >
      <Bot size={15} aria-hidden />
      <button type="button" className="history-open" title={ai.goal} aria-label={name} aria-current={props.openId === ai.id || undefined} onClick={() => props.onOpen(ai)}>
        <strong>{name}</strong>
      </button>
      {asked === "failed" && !over ? (
        <span className="history-copied" role="status">
          {t("background.stopFailed")}
        </span>
      ) : (
        <span className="history-slot">
          <ChatDot quiet dot={over ? undefined : ai.waiting ? { state: "waiting", label: "history.waiting" } : { state: "running", label: "history.running" }} />
        </span>
      )}
      <span className="history-acts">
        <button type="button" title={t(asked === "stopping" ? "background.stopping" : "background.stop")} aria-label={t("background.stopOne", { name })} aria-disabled={over || asked === "stopping"} onClick={() => void stop()}>
          <Square size={11} fill="currentColor" aria-hidden />
        </button>
      </span>
    </div>
  );
}
