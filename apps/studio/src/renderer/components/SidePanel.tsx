import { AlertTriangle, ExternalLink, FileDiff, FolderTree, Globe, Maximize2, Minimize2, MonitorPlay, PanelRight, Plus, SquareTerminal, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode, type Ref } from "react";
import { shortcutLabel, withKeys, type MenuCmd } from "../appMenu";
import { useT, type MsgKey } from "../i18n";
import type { OwnTab, PaneTab } from "../paneByChat";
import type { CommandRun } from "../runs";
import { SoftScroll } from "./SoftScroll";
import { isLocalUrl } from "../procs";
import { shortUrl, type BrowserView } from "../browserView";
import { clampPaneWidth, PANE_DEFAULT } from "../paneLayout";
import { ColumnGrip } from "./ColumnGrip";

const TOOL: Record<Exclude<PaneTab, "home">, { label: MsgKey; icon: LucideIcon; cmd?: MenuCmd }> = {
  changes: { label: "panel.changes", icon: FileDiff, cmd: "toggleChanges" },
  preview: { label: "panel.preview", icon: Globe, cmd: "togglePreview" },
  terminal: { label: "panel.terminal", icon: SquareTerminal, cmd: "terminal" },
  files: { label: "panel.files", icon: FolderTree, cmd: "toggleFiles" },
  output: { label: "panel.output", icon: SquareTerminal },
  browser: { label: "panel.browser", icon: MonitorPlay },
};
const TOOLS = ["changes", "preview", "terminal", "files"] as const;

/**
 * Pane column: outermost right column of the shell, with the tools (T-372.4). A tab is there only for what was opened;
 * `home` lists the tools. The AI's browser has a tab while the AI uses one, and never opens the pane by itself.
 */
export function SidePanel(props: {
  open: boolean;
  tab: PaneTab;
  tabs: OwnTab[];
  onTab: (t: PaneTab) => void;
  onCloseTab: (t: OwnTab) => void;
  onClose: () => void;
  maximized: boolean;
  /** The AI waits for the user in this chat: the pane must not cover it. */
  maxOff?: boolean;
  onToggleMax: () => void;
  /** `ShowChats`, while the chat list is away and this pane is all there is. */
  lead?: ReactNode;
  width: number;
  /** New width in px while the user drags the left edge. */
  onResize: (width: number) => void;
  termRef: Ref<HTMLDivElement>;
  /** Commands run from cards in this chat (T-394); `run`: the one the terminal shows, "" = the chat's shell. */
  runs: CommandRun[];
  run: string;
  onRun: (run_id: string) => void;
  output: string[];
  onOpenUrl?: (url: string) => void;
  /** What the agent's headless browser shows (`browser` events). */
  browser?: BrowserView | null;
  /** Files changed by the open chat, once known. */
  changed?: number;
  /** Preview tab body; stays mounted so the page survives tab switches. */
  preview: ReactNode;
  changes: ReactNode;
  files: ReactNode;
}) {
  const tr = useT();
  const section = useRef<HTMLElement>(null);
  const closedTab = useRef(false);
  /** What had the focus last in the pane. */
  const focused = useRef<Element | null>(null);
  const shown = [...props.tabs, ...(props.browser ? (["browser"] as const) : [])];
  // A tab closes, or another one comes up by a click or a key, and what had the focus goes away with it: with the focus on
  // nothing, Esc would deny a waiting approval card.
  useEffect(() => {
    const at = document.activeElement;
    const lost = (at === document.body || !at?.checkVisibility()) && focused.current !== null && !focused.current.checkVisibility();
    if (!props.open || !(closedTab.current || lost)) return;
    closedTab.current = false;
    section.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"], .tool-row')?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the pane that closes is App's
  }, [props.tabs, props.tab]);
  const close = (t: OwnTab) => {
    closedTab.current = true;
    props.onCloseTab(t);
  };
  const name = (t: Exclude<PaneTab, "home">) => (TOOL[t].cmd ? withKeys(tr(TOOL[t].label), TOOL[t].cmd) : tr(TOOL[t].label));
  const max = props.maximized ? tr("panel.restore") : tr(props.maxOff ? "panel.maximizeOff" : "panel.maximize");
  return (
    <section ref={section} className={`side-panel${props.open ? "" : " hidden"}`} aria-label={tr("panel.label")} onFocus={(e) => (focused.current = e.target)}>
      {!props.maximized ? (
        <ColumnGrip
          edge="left"
          label={tr("panel.resizeLabel")}
          title={tr("shell.resizeColumn")}
          width={props.width}
          onResize={(w) => props.onResize(clampPaneWidth(w, window.innerWidth))}
          onReset={() => props.onResize(PANE_DEFAULT)}
        />
      ) : null}
      <div className="side-tabs col-head">
        {props.lead}
        <div className="side-tablist">
          <div className="side-tablist-in" role="tablist" aria-label={tr("panel.label")}>
            {shown.map((t) => {
              const Icon = TOOL[t].icon;
              return (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={props.tab === t}
                className={props.tab === t ? "active" : ""}
                aria-label={tr(TOOL[t].label)}
                title={name(t)}
                onClick={() => props.onTab(t)}
                onAuxClick={(e) => e.button === 1 && t !== "browser" && close(t)}
              >
                {/* In a narrow pane the tabs not in use are their icon (styles.css). */}
                <Icon size={16} aria-hidden />
                <span>{tr(TOOL[t].label)}</span>
              </button>
              );
            })}
          </div>
          {props.tab !== "home" && props.tab !== "browser" ? (
            <button type="button" className="side-tab-icon" title={tr(props.tab === "terminal" ? "panel.closeTerminal" : "panel.closeTab", { name: tr(TOOL[props.tab].label) })} onClick={() => close(props.tab as OwnTab)}>
              <X size={14} />
            </button>
          ) : null}
          <button type="button" className="side-tab-icon" aria-pressed={props.tab === "home"} title={tr("panel.openTool")} onClick={() => props.onTab("home")}>
            <Plus size={16} />
          </button>
        </div>
        <button type="button" className="side-tab-icon" title={max} aria-pressed={props.maximized} disabled={props.maxOff && !props.maximized} onClick={props.onToggleMax}>
          {props.maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
        <button type="button" className="side-tab-icon" title={withKeys(tr("panel.close"), "togglePanel")} onClick={props.onClose}>
          <PanelRight size={16} />
        </button>
      </div>
      <div className="side-body">
        {props.tab === "home" ? (
          <div className="tool-home">
            <ul>
              {[...TOOLS, ...(props.browser ? (["browser"] as const) : [])].map((t) => {
                const Icon = TOOL[t].icon;
                const cmd = TOOL[t].cmd;
                return (
                  <li key={t}>
                    <button type="button" className="tool-row" onClick={() => props.onTab(t)}>
                      <Icon size={18} aria-hidden />
                      <span className="tool-name">{tr(TOOL[t].label)}</span>
                      {t === "changes" && props.changed ? <span className="tool-home-note">{tr(props.changed === 1 ? "changed.count1" : "changed.count", { n: props.changed })}</span> : null}
                      {t === "browser" && props.browser ? <span className="tool-home-note">{shortUrl(props.browser.url)}</span> : null}
                      {cmd ? <span className="tool-keys">{shortcutLabel(cmd)}</span> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
        {props.tab === "terminal" && props.runs.length ? (
          <div className="term-runs" role="group" aria-label={tr("cmd.runs")}>
            {[null, ...props.runs].map((r) => (
              <button key={r?.run_id ?? ""} type="button" aria-pressed={props.run === (r?.run_id ?? "")} title={r?.command} onClick={() => props.onRun(r?.run_id ?? "")}>
                {r ? r.command : tr("cmd.shell")}
              </button>
            ))}
          </div>
        ) : null}
        <div className={props.tab === "terminal" ? "term-fill" : "term-fill hidden"} ref={props.termRef} />
        {props.preview}
        {props.open && props.tabs.includes("changes") ? (
          <div className="side-fill" hidden={props.tab !== "changes"}>
            {props.changes}
          </div>
        ) : null}
        {props.open && props.tabs.includes("files") ? (
          <div className="side-fill" hidden={props.tab !== "files"}>
            {props.files}
          </div>
        ) : null}
        {props.tab === "output" ? (
          <SoftScroll className="side-output-scroll" deps={[props.output.length, props.output[props.output.length - 1]]}>
            <pre className="side-output">
              {props.output.length === 0 ? tr("panel.noOutput") : props.output.join("\n")}
            </pre>
          </SoftScroll>
        ) : null}
        {props.tab === "browser" ? <BrowserPane view={props.browser ?? null} onOpen={props.onOpenUrl} /> : null}
      </div>
    </section>
  );
}

/** Browser tab: read-only mirror of the agent's headless browser — address, title, last frame, error counts. */
function BrowserPane(props: { view: BrowserView | null; onOpen?: (url: string) => void }) {
  const tr = useT();
  const v = props.view;
  if (!v) return <p className="hint">{tr("browser.empty")}</p>;
  return (
    <div className="browser-pane">
      <div className="browser-bar">
        <button
          type="button"
          className="browser-url"
          title={isLocalUrl(v.url) ? tr("md.openPreview") : v.url}
          disabled={!isLocalUrl(v.url)}
          onClick={() => props.onOpen?.(v.url)}
        >
          {shortUrl(v.url)}
          {isLocalUrl(v.url) ? <ExternalLink size={12} aria-hidden /> : null}
        </button>
        <span className="browser-title" title={v.title}>
          {v.title}
        </span>
        {v.errors > 0 ? (
          <span className="browser-badge error" title={tr("browser.errorsTip")}>
            <AlertTriangle size={12} aria-hidden /> {tr("browser.errors", { n: v.errors })}
          </span>
        ) : null}
        {v.failed > 0 ? (
          <span className="browser-badge" title={tr("browser.failedTip")}>
            {tr("browser.failed", { n: v.failed })}
          </span>
        ) : null}
      </div>
      <div className="browser-frame">
        {v.frame ? <img src={v.frame} alt={tr("browser.frameAlt", { url: shortUrl(v.url) })} draggable={false} /> : null}
      </div>
    </div>
  );
}
