import { Moon } from "lucide-react";
import type { SinceRow } from "../attention";
import { useT } from "../i18n";
import { shownTitle } from "./ChatHistoryPanel";

/** Under the message box of a new chat (T-372.15): the chats of every project that wait, failed or are done and were not opened. */
export function SinceLast(props: { rows: SinceRow[]; onOpen: (id: string) => void; /** Away jobs that ended and were not opened. */ jobs: number; onJobs: () => void }) {
  const t = useT();
  if (!props.rows.length && !props.jobs) return null;
  return (
    <section className="since" aria-label={t("since.title")}>
      <span className="since-title">{t("since.title")}</span>
      {props.rows.map(({ thread, dot, project }) => (
        <button key={thread.id} type="button" className="since-row" onClick={() => props.onOpen(thread.id)}>
          <span className={`history-dot ${dot.state}`} aria-hidden />
          <span className="since-name">{shownTitle(thread.title, t)}</span>
          <small>{project}</small>
          <small className="since-state">{t(dot.label)}</small>
        </button>
      ))}
      {props.jobs ? (
        <button type="button" className="since-row" onClick={props.onJobs}>
          <Moon size={14} aria-hidden />
          <span className="since-name">{t(props.jobs === 1 ? "since.job" : "since.jobs", { n: props.jobs })}</span>
        </button>
      ) : null}
    </section>
  );
}
