import { Folder, GitBranch } from "lucide-react";
import { useState } from "react";
import { iconUrl } from "../fileIcons";
import { useT } from "../i18n";
import { CONNECTOR, namesOf, showsInApp, splitOutputs } from "../outputs";
import type { ChatConnector, ChatEnvironment, ChatOutput, PrInfo, SessionOverview } from "../types";
import { anyBackground, BackgroundTasks } from "./BackgroundTasks";
import { ChatChanges, type ChatChangesProps } from "./ChatChanges";
import { OverviewSection } from "./OverviewSection";

/** Files shown before "Show n more". */
const SHOWN = 3;

/** Whether any part of `ChatOverview` has something in it. */
export function hasOverview(overview: SessionOverview | undefined, changes: { prs: PrInfo[]; worktree?: unknown }): boolean {
  return Boolean(changes.prs.length || changes.worktree || overview?.environment || overview?.connectors?.length || overview?.outputs?.files.length || anyBackground(overview?.background));
}

/**
 * The open chat (T-351), in the details column: what changes while it works comes first (its worktree and PRs, what runs in the
 * background, what the AI made), then where it works and its outside tools. A part with nothing in it is not there.
 * Give it `key={chat id}`: what was unfolded in a list belongs to one chat.
 */
export function ChatOverview(props: { overview?: SessionOverview; changes: ChatChangesProps; onOpenOutput: (path: string) => void; onStopTask: (id: string) => Promise<boolean> }) {
  const { environment, connectors = [], outputs, background } = props.overview ?? {};
  if (!hasOverview(props.overview, props.changes)) return null;
  return (
    <div className="chat-overview">
      <ChatChanges {...props.changes} />
      {anyBackground(background) ? <BackgroundTasks background={background} onStop={props.onStopTask} /> : null}
      {outputs?.files.length ? <Outputs files={outputs.files} cut={outputs.cut === true} onOpen={props.onOpenOutput} /> : null}
      {environment ? <Environment env={environment} /> : null}
      {connectors.length ? <Connectors list={connectors} /> : null}
    </div>
  );
}

function Environment({ env }: { env: ChatEnvironment }) {
  const tr = useT();
  const at = env.branch ?? (env.commit ? tr("env.detached", { commit: env.commit }) : "");
  return (
    <OverviewSection storageKey="silence.shell.environmentOpen" title={tr("env.title")} brief={<span>{at || env.name}</span>}>
      <ul>
        <li className="overview-row" title={env.folder}>
          <Folder size={18} aria-hidden="true" />
          <span className="overview-name">{env.name}</span>
        </li>
        {at ? (
          <li className="overview-row" title={at}>
            <GitBranch size={18} aria-hidden="true" />
            <span className="overview-name">{at}</span>
            {env.worktree ? <span className="overview-tag" title={tr("env.worktreeTip")}>{tr("env.worktree")}</span> : null}
          </li>
        ) : null}
      </ul>
    </OverviewSection>
  );
}

function Connectors({ list }: { list: ChatConnector[] }) {
  const tr = useT();
  // The AI has only the way to the core, which reaches a shared server when it is called: "Connected" would promise more.
  const own = list.filter((c) => !c.shared);
  const on = own.filter((c) => c.status === "connected").length;
  const brief = !own.length ? tr("connectors.sharedCount", { count: list.length }) : on || !own.some((c) => c.status === "connecting") ? tr("connectors.count", { count: on }) : tr("connectors.connecting");
  return (
    <OverviewSection storageKey="silence.shell.connectorsOpen" title={tr("connectors.title")} folded brief={<span>{brief}</span>}>
      <ul>
        {list.map((c) => {
          const s = CONNECTOR[c.status];
          return (
            <li key={`${c.shared ? "shared" : "own"}:${c.name}`} className="overview-row">
              <span className={`chat-pr-dot${c.shared && c.status === "connected" ? " off" : s.dot}`} aria-hidden="true" />
              <span className="overview-name" title={c.name}>{c.name}</span>
              <span className="overview-dim keep">{tr(c.shared && c.status === "connected" ? "connectors.shared" : s.label)}</span>
            </li>
          );
        })}
      </ul>
    </OverviewSection>
  );
}

function Outputs({ files, cut, onOpen }: { files: ChatOutput[]; cut: boolean; onOpen: (path: string) => void }) {
  const tr = useT();
  const [all, setAll] = useState(false);
  const [rest, setRest] = useState(false);
  const { view, other } = splitOutputs(files);
  const count = (n: number) => (cut ? `over ${n}` : `${n}`);
  const more = view.length - SHOWN;

  function row(f: ChatOutput) {
    const { name, dir } = namesOf(f.path);
    return (
      <li key={f.path}>
        <button type="button" className="overview-row overview-file" title={showsInApp(f.path) ? f.path : `${f.path} · ${tr("outputs.showInFolder")}`} onClick={() => onOpen(f.path)}>
          <img className="explorer-icon" src={iconUrl(name, false)} alt="" draggable={false} />
          <span className="overview-name">{name}</span>
          {dir ? <span className="overview-dim">{dir}</span> : null}
        </button>
      </li>
    );
  }

  return (
    <OverviewSection storageKey="silence.shell.outputsOpen" title={tr("outputs.title")} brief={<span>{tr(files.length === 1 ? "outputs.file" : "outputs.files", { count: count(files.length) })}</span>}>
      <ul>
        {(all ? view : view.slice(0, SHOWN)).map(row)}
        {more > 0 ? (
          <li>
            <button type="button" className="chat-changes-more" onClick={() => setAll(!all)}>
              {all ? tr("changes.showLess") : tr("changes.showMore", { count: more })}
            </button>
          </li>
        ) : null}
        {other.length ? (
          <li>
            <button type="button" className="chat-changes-more" aria-expanded={rest} onClick={() => setRest(!rest)}>
              {rest ? tr("outputs.hideOther") : tr(other.length === 1 ? "outputs.other" : "outputs.others", { count: count(other.length) })}
            </button>
          </li>
        ) : null}
        {rest ? other.map(row) : null}
      </ul>
    </OverviewSection>
  );
}
