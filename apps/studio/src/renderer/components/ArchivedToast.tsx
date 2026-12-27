import { Archive, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";

/** How long the notice stays while the user can see it (ms). */
export const ARCHIVED_MS = 8000;
const TICK_MS = 250;

/**
 * Chats went to Archived by themselves (T-351.4), maybe the open one: say so, and offer the way back. The time does not
 * run while the window is hidden, so who comes back to 5ilence still reads it.
 */
export function ArchivedToast(props: { titles: string[]; onOpen?: () => void; onClose: () => void }) {
  const t = useT();
  const left = useRef(ARCHIVED_MS);
  const [held, setHeld] = useState(false);
  const close = useRef(props.onClose);
  close.current = props.onClose;
  const count = props.titles.length;

  useEffect(() => {
    left.current = ARCHIVED_MS;
  }, [count]);
  useEffect(() => {
    if (held) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      left.current -= TICK_MS;
      if (left.current <= 0) close.current();
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [held]);

  return (
    <div
      className="app-toast undo-toast archived-toast"
      role="status"
      aria-live="polite"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <Archive size={14} strokeWidth={2} className="app-toast-ico undo-toast-ico" aria-hidden />
      <span className="archived-toast-text">
        {count === 1 ? t("history.autoArchived", { title: props.titles[0]! }) : t("history.autoArchivedMany", { count })}
      </span>
      {props.onOpen ? (
        <button type="button" className="undo-toast-btn" onClick={props.onOpen}>
          {t("history.openArchived")}
        </button>
      ) : null}
      <button type="button" className="undo-toast-close" title={t("common.close")} aria-label={t("common.close")} onClick={props.onClose}>
        <X size={13} aria-hidden />
      </button>
    </div>
  );
}
