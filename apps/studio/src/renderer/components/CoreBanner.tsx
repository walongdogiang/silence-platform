import { RotateCw, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useT } from "../i18n";

/** The core is down (T-155): from main's `core_state` event or `core.status`. */
export interface CoreDown {
  restarting: boolean;
  code?: number;
}

/**
 * Above the message box while the core process is down: it is being restarted by itself, or the user
 * restarts it here (`core.restart`, answered by main). Chats, files and settings need the core.
 */
export function CoreBanner(props: { down: CoreDown; onRestart: () => Promise<void> }) {
  const t = useT();
  const [clicked, setClicked] = useState(false);
  const { restarting, code } = props.down;
  const busy = restarting || clicked;
  const text = restarting
    ? code !== undefined
      ? t("core.restarting", { code })
      : t("core.restartingNoCode")
    : code !== undefined
      ? t("core.stopped", { code })
      : t("core.notRunning");
  return (
    <div className="quota-bar core-banner" role="alert">
      <TriangleAlert size={14} strokeWidth={1.75} aria-hidden />
      <span className="quota-bar-text">{text}</span>
      {restarting ? null : (
        <span className="quota-bar-actions">
          <button
            type="button"
            className="ghost"
            disabled={busy}
            onClick={() => {
              setClicked(true);
              void props.onRestart().finally(() => setClicked(false));
            }}
          >
            <RotateCw size={12} strokeWidth={1.75} aria-hidden /> {busy ? t("core.restartBusy") : t("core.restart")}
          </button>
        </span>
      )}
    </div>
  );
}
