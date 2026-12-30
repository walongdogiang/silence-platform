import { ChevronRight, Folder, Plug } from "lucide-react";
import { useRef, useState } from "react";
import { iconUrl } from "../fileIcons";
import { useT } from "../i18n";
import { CONNECTOR, namesOf, showsInApp, splitOutputs } from "../outputs";
import type { RunPhase } from "../runStatus";
import type { StepsLine } from "../steps";
import type { ChatConnector, ChatEnvironment, ChatOutput, PrInfo, SessionOverview } from "../types";
import { useFocusHandOff } from "../useFocusHandOff";
import { anyBackground, BackgroundTasks } from "./BackgroundTasks";
import { ChatChanges, CHANGES_OPEN, type ChatChangesProps } from "./ChatChanges";
import { OverviewSection, savedOpen, saveOpen } from "./OverviewSection";
import { StepsNow } from "./StepsNow";

/** Files shown before "Show n more". */
const SHOWN = 3;

export interface ChatSteps {
  line: StepsLine;
  phase: RunPhase;
}

/** Whether any part of `ChatOverview` has something in it. */
export function hasOverview(overview: SessionOverview | undefined, changes: { prs: PrInfo[]; worktree?: unknown }): boolean {
  return Boolean(changes.prs.length || changes.worktree || overview?.environment || overview?.connectors?.length || overview?.outputs?.files.length || anyBackground(overview?.background));
}

/**
 * The open chat (T-351, T-388), in the details column: what goes on comes first (the step the AI is on, the chat's worktree and PRs,
 * what runs in the background, what the AI made); where it works and its outside tools are a few quiet lines at the end. A part with
 * nothing in it is not there, and what is over and needs nobody takes no line.
 * Give it `key={chat id}`: what was unfolded in a list belongs to one chat.
 */
export function ChatOverview(props: { overview?: SessionOverview; /** Only while a turn runs. */ steps?: ChatSteps; changes: ChatChangesProps; onOpenOutput: (path: string) => void; onStopTask: (id: string) => Promise<boolean>; onFocusLost?: () => void }) {
  /** Unfolded, Changes names the branch of the chat's worktree; folded, nobody else would. */
  const [changesOpen, setChangesOpen] = useState(() => savedOpen(CHANGES_OPEN, true));
  const { environment, connectors = [], outputs, background } = props.overview ?? {};
  if (!props.steps && !hasOverview(props.overview, props.changes)) return null;
  return (
    <div className="chat-overview">
      {props.steps ? <StepsNow {...props.steps} onFocusLost={props.onFocusLost} /> : null}
      <ChatChanges {...props.changes} onToggle={setChangesOpen} />
      {anyBackground(background) ? <BackgroundTasks background={background} onStop={props.onStopTask} onFocusLost={props.onFocusLost} /> : null}
      {outputs?.files.length ? <Outputs files={outputs.files} cut={outputs.cut === true} onOpen={props.onOpenOutput} /> : null}
      {environment || connectors.length ? (
        <div className="overview-foot">
          {environment ? <Environment env={environment} branchAbove={changesOpen ? props.changes.worktree?.w.branch : undefined} /> : null}
          {connectors.length ? <Connectors list={connectors} onFocusLost={props.onFocusLost} /> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Where the chat works. `branchAbove`: the branch Changes already names. */
function Environment({ env, branchAbove }: { env: ChatEnvironment; branchAbove?: string }) {
  const tr = useT();
  const at = env.branch ?? (env.commit ? tr("env.detached", { commit: env.commit }) : "");
  return (
    <section aria-label={tr("env.title")}>
      <div className="overview-row" title={[env.folder, at].filter(Boolean).join(" · ")}>
        <Folder size={18} aria-hidden="true" />
        <span className="overview-name">{at && at !== branchAbove ? `${env.name} · ${at}` : env.name}</span>
        {env.worktree ? <span className="overview-tag" title={tr("env.worktreeTip")}>{tr("env.worktree")}</span> : null}
      </div>
    </section>
  );
}

const CONNECTORS_OPEN = "silence.shell.connectorsOpen";

/** One line that unfolds; a connector that does not work has a line of its own at all times. */
function Connectors({ list, onFocusLost }: { list: ChatConnector[]; onFocusLost?: () => void }) {
  const tr = useT();
  const isBad = (c: ChatConnector) => c.status === "failed" || c.status === "needs_auth";
  const bad = list.filter(isBad);
  const rest = list.filter((c) => !isBad(c));
  return (
    <section aria-label={tr("connectors.title")}>
      <ul>
        {bad.map((c) => (
          <li key={connectorKey(c)} className="overview-row overview-bad">
            <Plug size={18} aria-hidden="true" />
            <span className="overview-name" title={c.name}>{c.name}</span>
            <span className="overview-dim keep">{tr(CONNECTOR[c.status].label)}</span>
          </li>
        ))}
      </ul>
      {rest.length ? <OtherConnectors rest={rest} more={bad.length > 0} onFocusLost={onFocusLost} /> : null}
    </section>
  );
}

const connectorKey = (c: ChatConnector) => `${c.shared ? "shared" : "own"}:${c.name}`;

/** Goes away once none of them works: its button hands the focus on. */
function OtherConnectors({ rest, more, onFocusLost }: { rest: ChatConnector[]; more: boolean; onFocusLost?: () => void }) {
  const tr = useT();
  const [open, setOpen] = useState(() => savedOpen(CONNECTORS_OPEN, false));
  const head = useRef<HTMLButtonElement>(null);
  useFocusHandOff(head, onFocusLost);
  return (
    <>
      <button
        ref={head}
        type="button"
        className={`overview-row overview-more${open ? " open" : ""}`}
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          saveOpen(CONNECTORS_OPEN, !open);
        }}
      >
        <Plug size={18} aria-hidden="true" />
        <span className="overview-name">{tr(more ? (rest.length === 1 ? "connectors.more1" : "connectors.more") : rest.length === 1 ? "connectors.count1" : "connectors.count", { count: rest.length })}</span>
        <ChevronRight size={12} aria-hidden="true" />
      </button>
      {open ? (
        <ul>
          {rest.map((c) => {
            // The AI has only the way to the core, which reaches a shared server when it is called: "Connected" would promise more.
            const shared = c.shared && c.status === "connected";
            return (
              <li key={connectorKey(c)} className="overview-row">
                <span className={`chat-pr-dot${shared ? " off" : CONNECTOR[c.status].dot}`} aria-hidden="true" />
                <span className="overview-name" title={c.name}>{c.name}</span>
                <span className="overview-dim keep">{tr(shared ? "connectors.shared" : CONNECTOR[c.status].label)}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </>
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
