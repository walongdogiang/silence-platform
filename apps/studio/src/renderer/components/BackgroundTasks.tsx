import { Bot, Square, SquareTerminal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { formatDuration } from "../runStatus";
import type { BackgroundTask, ChatBackground } from "../types";
import { OverviewSection } from "./OverviewSection";

/** What ended well, or was stopped by hand, is not worth a line (T-388). */
export const anyBackground = (b: ChatBackground | undefined): b is ChatBackground => !!b && b.running.length + b.failed > 0;

/** What the open chat's AI runs in the background (T-351.3): each with its time and Stop, then how many failed. */
export function BackgroundTasks({ background, onStop, onFocusLost }: { background: ChatBackground; /** False: it could not be stopped. */ onStop: (id: string) => Promise<boolean>; onFocusLost?: () => void }) {
  const tr = useT();
  const { running } = background;
  const head = useRef<HTMLButtonElement>(null);
  const [asked, setAsked] = useState<Record<string, "stopping" | "failed">>({});
  const [now, setNow] = useState(() => Date.now());
  const some = running.length > 0;
  useEffect(() => {
    if (!some) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [some]);

  // The button that was pressed goes with its row: with the focus on nothing, Esc would deny a waiting approval card.
  const pressed = useRef("");
  useEffect(() => {
    // A task that is run again keeps its id.
    setAsked((all) => (Object.keys(all).every((id) => running.some((t) => t.id === id)) ? all : Object.fromEntries(Object.entries(all).filter(([id]) => running.some((t) => t.id === id)))));
    if (!pressed.current || running.some((t) => t.id === pressed.current)) return;
    pressed.current = "";
    if (!document.activeElement || document.activeElement === document.body) head.current?.focus();
  }, [running]);
  // The last one was stopped: the whole part goes, its head too.
  const lost = useRef(onFocusLost);
  lost.current = onFocusLost;
  useEffect(
    () => () => {
      if (pressed.current && (!document.activeElement || document.activeElement === document.body)) lost.current?.();
    },
    [],
  );

  async function stop(id: string) {
    if (asked[id] === "stopping") return;
    pressed.current = id;
    setAsked((all) => ({ ...all, [id]: "stopping" }));
    const ok = await onStop(id);
    if (!ok) setAsked((all) => ({ ...all, [id]: "failed" }));
  }

  function row(t: BackgroundTask) {
    const state = asked[t.id];
    const Icon = t.kind === "agent" ? Bot : SquareTerminal;
    return (
      <li key={t.id} className="overview-row">
        <Icon size={18} aria-hidden="true" />
        <span className="overview-name" title={t.command && t.command !== t.title ? `${t.title}\n${t.command}` : t.title}>{t.title}</span>
        <span className="overview-dim keep">{state ? tr(state === "failed" ? "background.stopFailed" : "background.stopping") : formatDuration(now - t.since)}</span>
        <button type="button" className="overview-stop" aria-label={tr("background.stopOne", { name: t.title })} title={tr("background.stop")} aria-disabled={state === "stopping"} onClick={() => void stop(t.id)}>
          <Square size={10} fill="currentColor" aria-hidden="true" />
        </button>
      </li>
    );
  }

  const failed = tr("background.failed", { count: background.failed });
  const brief = some ? tr("background.running", { count: running.length }) : failed;
  return (
    <OverviewSection storageKey="silence.shell.backgroundOpen" title={tr("background.title")} headRef={head} brief={<span>{brief}</span>}>
      <ul>
        {running.map(row)}
        {background.failed ? (
          <li className="overview-row overview-bad">
            <X size={18} aria-hidden="true" />
            <span className="overview-name">{failed}</span>
          </li>
        ) : null}
      </ul>
    </OverviewSection>
  );
}
