import { List, Minus, PanelLeft, PanelRight, Square, X } from "lucide-react";
import { withKeys } from "../appMenu";
import { useT } from "../i18n";

/**
 * Top right corner of the window (T-372.5): the buttons of the two right columns, then − □ ×. Drawn once by App on top of whatever
 * column is the outermost, which leaves `--corner-w` free in its head. With the tools open, their own head has the buttons.
 */
export function WindowCorner(props: {
  /** Details of the open chat; `disabled`: no chat with a message is open. */
  details: { open: boolean; disabled: boolean; onToggle: () => void };
  toolsOpen: boolean;
  onTools: () => void;
  /** × closes the window: to the tray when that setting is on. */
  onClose: () => void;
}) {
  const t = useT();
  const { details } = props;
  return (
    <div className="corner">
      {props.toolsOpen ? null : (
        <>
          <button
            type="button"
            className={`chrome-icon ${details.open ? "on" : ""}`}
            aria-pressed={details.open}
            title={withKeys(t(details.open ? "shell.hideDetails" : "shell.showDetails"), "toggleDetails")}
            disabled={details.disabled}
            onClick={details.onToggle}
          >
            <List size={18} />
          </button>
          <button type="button" className="chrome-icon" title={withKeys(t("shell.tools"), "togglePanel")} onClick={props.onTools}>
            <PanelRight size={18} />
          </button>
        </>
      )}
      <div className="win-btns">
        <button type="button" onClick={() => void window.silence?.window.minimize()} title={t("shell.minimize")} aria-label={t("shell.minimize")}>
          <Minus size={16} strokeWidth={2.4} aria-hidden />
        </button>
        <button type="button" onClick={() => void window.silence?.window.maximize()} title={t("shell.maximize")} aria-label={t("shell.maximize")}>
          <Square size={11} aria-hidden />
        </button>
        <button type="button" className="x" onClick={props.onClose} title={withKeys(t("common.close"), "closeWindow")} aria-label={t("common.close")}>
          <X size={12} aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** Shows the chat list again. With the list away, its dot is the only sign that another chat waits, so it stands in whatever head is on the left. */
export function ShowChats(props: { waiting: number; onShow: () => void }) {
  const t = useT();
  return (
    <button type="button" className="chrome-icon show-chats" data-show-chats="" title={withKeys(props.waiting ? t("shell.showAgentsWaiting", { n: props.waiting }) : t("shell.showAgents"), "toggleAgents")} onClick={props.onShow}>
      <PanelLeft size={18} />
      {props.waiting ? <span className="chrome-dot" aria-hidden /> : null}
    </button>
  );
}
