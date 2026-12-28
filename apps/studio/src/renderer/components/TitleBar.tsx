import { ArrowLeft, ArrowRight, Check, FlaskConical, FolderTree, Globe, List, MessageSquare, Minus, Moon, PanelLeft, PanelRight, Settings, Square, X, BarChart3 } from "lucide-react";
import { useEffect, useState } from "react";
import logo from "../assets/logo.png";
import { withKeys, type AppMenu, type MenuCmd, type MenuId } from "../appMenu";
import type { AttentionSummary, ChatDot } from "../attention";
import { AttentionChip } from "./AttentionChip";
import { type Remote, RemoteButton } from "./RemotePanel";
import { useT } from "../i18n";

export function TitleBar(props: {
  wsName: string;
  /** Chats that wait / run / finished unseen in this folder (T-177); the chip hides while all are 0. */
  attention?: AttentionSummary;
  /** Dots of the chats in the chip's list. */
  dots?: Record<string, ChatDot>;
  onOpenChat?: (threadId: string) => void;
  chatHidden: boolean;
  panelOpen: boolean;
  /** Chat list, left column. */
  chatsShown: boolean;
  onToggleChats: () => void;
  /** Project files column. */
  /** Files tab showing in the pane column. */
  filesShown: boolean;
  onToggleFiles: () => void;
  /** Details of the open chat, right column; `disabled`: no chat with a message is open. */
  details: { open: boolean; disabled: boolean; onToggle: () => void };
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onTogglePanel: () => void;
  /** Preview tab showing in the pane column. */
  previewOpen: boolean;
  onTogglePreview: () => void;
  onToggleChatWorkspace: () => void;
  onSettings: () => void;
  /** Evals page (dev checkout only: undefined hides the button). */
  evals?: { open: boolean; running: boolean; progress: string; onToggle: () => void };
  /** Away jobs page (T-280.9); absent when the TS core is not running. `unseen`: jobs that ended and were not opened yet. */
  jobs?: { open: boolean; running: boolean; unseen: number; onToggle: () => void };
  /** Remote control (T-345), right after Away jobs; absent when the TS core is not running. */
  remote?: { remote: Remote; open: boolean; onOpen: (v: boolean) => void; onUse: () => void };
  /** Metrics page (roadmap 1.10); absent when the TS core is not running. */
  metrics?: { open: boolean; onToggle: () => void };
  /** File / View / Go / Chat / Help (T-217, `appMenu.ts → buildMenus`). */
  menus: AppMenu[];
  onCommand: (cmd: MenuCmd) => void;
  /** The × button: close the window (to the tray when that setting is on). */
  onQuit: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState<MenuId | null>(null);
  const chat = !props.chatHidden;

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(null);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div className="app-chrome">
      <div className="chrome-left no-drag">
        <button type="button" className="mark" title="5ilence Studio" aria-label="5ilence Studio">
          <img src={logo} alt="" width={16} height={16} draggable={false} />
        </button>
        <div className="chrome-menu" role="menubar">
          {props.menus.map((m) => (
            <div key={m.id} className="chrome-menu-item" onMouseDown={(e) => e.stopPropagation()}>
              <button
                type="button"
                className={open === m.id ? "on" : ""}
                aria-haspopup="menu"
                aria-expanded={open === m.id}
                onClick={() => setOpen((v) => (v === m.id ? null : m.id))}
              >
                {t(m.label)}
              </button>
              {open === m.id && (
                <div className="chrome-drop" role="menu" aria-label={t(m.label)}>
                  {m.items.map((it, i) =>
                    it === "sep" ? (
                      <div key={`sep-${i}`} className="chrome-sep" role="separator" />
                    ) : (
                      <button
                        key={it.cmd}
                        type="button"
                        role={it.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                        aria-checked={it.checked}
                        disabled={it.disabled}
                        onClick={() => {
                          setOpen(null);
                          props.onCommand(it.cmd);
                        }}
                      >
                        <span className="chrome-check">{it.checked ? <Check size={13} aria-hidden /> : null}</span>
                        <span className="chrome-label">{t(it.label)}</span>
                        {it.keys ? <span className="chrome-keys">{it.keys}</span> : null}
                      </button>
                    ),
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="chrome-nav">
          <button
            type="button"
            className="chrome-icon"
            title={t("shell.back")}
            disabled={!props.canBack}
            onClick={props.onBack}
          >
            <ArrowLeft size={18} />
          </button>
          <button
            type="button"
            className="chrome-icon"
            title={t("shell.forward")}
            disabled={!props.canForward}
            onClick={props.onForward}
          >
            <ArrowRight size={18} />
          </button>
        </div>
      </div>

      <div className="chrome-title">{props.wsName}</div>

      <div className="chrome-right no-drag">
        {props.attention && props.onOpenChat ? <AttentionChip summary={props.attention} dots={props.dots} onOpen={props.onOpenChat} /> : null}
        <button
          type="button"
          className={`chrome-icon ${props.chatsShown ? "on" : ""}`}
          aria-pressed={props.chatsShown}
          title={withKeys(t(props.chatsShown ? "shell.hideAgents" : "shell.showAgents"), "toggleAgents")}
          onClick={props.onToggleChats}
        >
          <PanelLeft size={18} />
        </button>
        <button
          type="button"
          className={`chrome-icon ${props.filesShown ? "on" : ""}`}
          aria-pressed={props.filesShown}
          title={withKeys(t(props.filesShown ? "shell.hideFiles" : "shell.showFiles"), "toggleFiles")}
          onClick={props.onToggleFiles}
        >
          <FolderTree size={18} />
        </button>
        <button
          type="button"
          className={`chrome-icon ${props.details.open ? "on" : ""}`}
          aria-pressed={props.details.open}
          title={withKeys(t(props.details.open ? "shell.hideDetails" : "shell.showDetails"), "toggleDetails")}
          disabled={props.details.disabled}
          onClick={props.details.onToggle}
        >
          <List size={18} />
        </button>
        <button
          type="button"
          className={`chrome-icon ${props.panelOpen ? "on" : ""}`}
          aria-pressed={props.panelOpen}
          title={withKeys(t("shell.togglePanel"), "togglePanel")}
          onClick={props.onTogglePanel}
        >
          <PanelRight size={18} />
        </button>
        <button
          type="button"
          className={`chrome-icon ${props.previewOpen ? "on" : ""}`}
          aria-pressed={props.previewOpen}
          title={withKeys(t("shell.preview"), "togglePreview")}
          onClick={props.onTogglePreview}
        >
          <Globe size={18} />
        </button>
        <button
          type="button"
          className={`chrome-icon ${chat ? "on" : ""}`}
          aria-pressed={chat}
          title={chat ? t("shell.hideChat") : t("shell.showChat")}
          onClick={props.onToggleChatWorkspace}
        >
          <MessageSquare size={18} />
        </button>
        {props.evals ? (
          <button
            type="button"
            className={`chrome-icon chrome-evals ${props.evals.open ? "on" : ""} ${props.evals.running ? "running" : ""}`}
            aria-pressed={props.evals.open}
            title={props.evals.running ? props.evals.progress : t("evals.menu")}
            onClick={props.evals.onToggle}
          >
            <FlaskConical size={18} />
            {props.evals.running ? <span className="chrome-evals-chip">{props.evals.progress}</span> : null}
          </button>
        ) : null}
        {props.jobs ? (
          <button
            type="button"
            className={`chrome-icon chrome-jobs ${props.jobs.open ? "on" : ""} ${props.jobs.running ? "running" : ""}`}
            aria-pressed={props.jobs.open}
            title={props.jobs.running ? t("jobs.buttonRunning") : props.jobs.unseen ? t("jobs.buttonUnseen", { n: props.jobs.unseen }) : t("jobs.button")}
            onClick={props.jobs.onToggle}
          >
            <Moon size={18} />
            {props.jobs.unseen ? <span className="chrome-jobs-dot" aria-hidden /> : null}
          </button>
        ) : null}
        {props.remote ? <RemoteButton {...props.remote} /> : null}
        {props.metrics ? (
          <button
            type="button"
            className={`chrome-icon ${props.metrics.open ? "on" : ""}`}
            aria-pressed={props.metrics.open}
            title={t("metrics.title")}
            onClick={props.metrics.onToggle}
          >
            <BarChart3 size={18} />
          </button>
        ) : null}
        <button type="button" className="chrome-icon" title={withKeys(t("shell.settings"), "settings")} onClick={props.onSettings}>
          <Settings size={18} />
        </button>
        <div className="win-btns">
          <button type="button" onClick={() => void window.silence?.window.minimize()} title={t("shell.minimize")} aria-label={t("shell.minimize")}>
            <Minus size={16} strokeWidth={2.4} aria-hidden />
          </button>
          <button type="button" onClick={() => void window.silence?.window.maximize()} title={t("shell.maximize")} aria-label={t("shell.maximize")}>
            <Square size={11} aria-hidden />
          </button>
          <button type="button" className="x" onClick={props.onQuit} title={withKeys(t("common.close"), "closeWindow")} aria-label={t("common.close")}>
            <X size={12} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}
