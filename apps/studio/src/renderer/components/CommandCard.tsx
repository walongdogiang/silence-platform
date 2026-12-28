import { Ban, Check, Play, Square, X } from "lucide-react";
import { useContext, useEffect, useState, useSyncExternalStore } from "react";
import { canRun, onWindows } from "../commandBlock";
import { useRiskText, useT } from "../i18n";
import { CommandContext, type CardId, type CardState, type CommandActions, type CommandRun } from "../runs";
import { CopyButton, TokenLine } from "./CodeView";
import { WaitMark } from "./WaitMark";

/**
 * A command the AI gives the user (T-394, docs/frontend/chat.md → Thẻ lệnh): Run, Copy, and how it went right under it. `id` is missing where
 * nothing may run: while the answer is written, in a summary, in a session of another app.
 */
export function CommandCard({ command, id }: { command: string; id?: CardId }) {
  const actions = useContext(CommandContext);
  if (!id || !actions || !canRun(command, onWindows())) return <Shell command={command} />;
  return <Live command={command} id={id} actions={actions} />;
}

function Shell({ command, button, children }: { command: string; button?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="cmd-card">
      <div className="cmd-head">
        <code>
          <TokenLine text={command} />
        </code>
        {button}
        <CopyButton text={command} bare />
      </div>
      {children}
    </div>
  );
}

function Live({ command, id, actions }: { command: string; id: CardId; actions: CommandActions }) {
  const t = useT();
  const risk = useRiskText();
  const { runs, folder } = actions;
  const card = () => runs.card(id);
  const s = useSyncExternalStore(runs.subscribe, card, card);
  /** The deciding reason in full, the others by name: what the user agrees to with Run. */
  const why = (codes: string[], none: string) => {
    const [first, ...more] = codes.map((c) => risk(c)).filter((x) => x !== null);
    return first ? [first.detail, ...(more.length ? [t("cmd.also", { what: more.map((x) => x.title).join(", ") })] : [])].join(" ") : none;
  };
  const go = (confirmed?: string[]) => void runs.run(id, command, folder, confirmed);
  const running = s.kind === "starting" || (s.kind === "run" && !s.run.ended);
  const button = running ? (
    <button type="button" className="cmd-btn" title={t("cmd.stop")} disabled={s.kind === "starting"} onClick={() => void runs.stop(id)}>
      <Square size={13} fill="currentColor" />
    </button>
  ) : s.kind === "ask" || s.kind === "blocked" ? null : (
    <button type="button" className="cmd-btn" title={folder ? t("cmd.run", { folder }) : t("cmd.runHere")} onClick={() => go()}>
      <Play size={16} />
    </button>
  );
  return (
    <Shell command={command} button={button}>
      {s.kind === "idle" ? null : (
        <div className="cmd-body">
          <div className="cmd-row" role="status">
            <Mark s={s} />
            <span className="cmd-text">
              {s.kind === "starting" ? t("cmd.starting") : null}
              {s.kind === "run" ? <RunText run={s.run} /> : null}
              {s.kind === "ask" ? `${s.ask === "first" ? `${t("cmd.first")} ` : ""}${why(s.codes, t("cmd.unknown"))}` : null}
              {s.kind === "blocked" ? `${t("cmd.blocked")} ${why(s.codes, "")}` : null}
              {s.kind === "note" ? t(`cmd.${s.note}`, { detail: s.detail ?? "" }) : null}
            </span>
            {s.kind === "run" ? (
              <button type="button" className="cmd-show" onClick={() => actions.onShow(s.run.run_id)}>
                {t("cmd.show")}
              </button>
            ) : null}
          </div>
          {s.kind === "run" && s.run.tail.length ? <pre className="cmd-out">{s.run.tail.join("\n")}</pre> : null}
          {s.kind === "ask" ? (
            <div className={`cmd-actions${s.ask === "always" ? " perm-level-danger" : ""}`}>
              <button type="button" className="perm-btn perm-allow sm" onClick={() => go(s.codes)}>
                {t(s.ask === "always" ? "cmd.anyway" : "cmd.go")}
              </button>
              <button type="button" className="perm-btn perm-ghost sm" onClick={() => runs.cancel(id)}>
                {t("common.cancel")}
              </button>
            </div>
          ) : null}
          {s.kind === "run" && s.run.ended && !s.run.ended.stopped && s.run.ended.code !== 0 ? (
            <div className="cmd-actions">
              <button type="button" className="perm-btn perm-ghost sm" onClick={() => actions.onFix(s.run)}>
                {t("cmd.fix")}
              </button>
            </div>
          ) : null}
        </div>
      )}
    </Shell>
  );
}

function Mark({ s }: { s: CardState }) {
  if (s.kind === "ask") return <WaitMark />;
  if (s.kind === "starting" || (s.kind === "run" && !s.run.ended)) return <span className="steps-ring" aria-hidden="true" />;
  if (s.kind === "run" && !s.run.ended!.stopped)
    return s.run.ended!.code === 0 ? (
      <span className="cmd-dot ok" aria-hidden="true">
        <Check size={10} strokeWidth={3} />
      </span>
    ) : (
      <span className="cmd-dot bad" aria-hidden="true">
        <X size={10} strokeWidth={3} />
      </span>
    );
  return <Ban size={14} className="cmd-ban" aria-hidden="true" />;
}

/** `5s`, `3m 20s`. */
const secs = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

function RunText({ run }: { run: CommandRun }) {
  const t = useT();
  const [now, setNow] = useState(Date.now);
  const live = !run.ended;
  useEffect(() => {
    if (!live) return;
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, [live]);
  if (!run.ended) return <>{t("cmd.running", { time: secs(now - run.started_at) })}</>;
  if (run.ended.stopped) return <>{t("cmd.stopped", { time: secs(run.ended.ms) })}</>;
  return <>{run.ended.code === 0 ? t("cmd.done", { time: secs(run.ended.ms) }) : t("cmd.bad", { time: secs(run.ended.ms), code: run.ended.code })}</>;
}
