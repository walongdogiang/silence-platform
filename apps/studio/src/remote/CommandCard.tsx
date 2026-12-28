// A command the AI gives the user, on the phone (T-394): the phone never runs one itself. Run asks the AI to, in an ordinary message, so it
// goes through the permissions of the chat like every command of the AI.
import { Check, Copy, Play } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";
import { canRun } from "../renderer/commandBlock";
import { t } from "./i18n";

/** Sends the message; null: nothing can be sent now. */
export const RunContext = createContext<((command: string) => void) | null>(null);

export function CommandCard({ command }: { command: string }) {
  const run = useContext(RunContext);
  const [asks, setAsks] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const i = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(i);
  }, [copied]);
  // Which shell runs it is the AI's business: it knows the computer.
  const can = run !== null && canRun(command, false);
  return (
    <div className="cmd">
      <div className="cmd-line">
        <code>{command}</code>
        {can && (
          <button type="button" className="icon" aria-label={t("cmd.run")} aria-expanded={asks} onClick={() => setAsks(!asks)}>
            <Play size={18} aria-hidden />
          </button>
        )}
        {navigator.clipboard && (
          <button type="button" className="icon" aria-label={t(copied ? "cmd.copied" : "cmd.copy")} onClick={() => void navigator.clipboard.writeText(command).then(() => setCopied(true))}>
            {copied ? <Check size={18} aria-hidden /> : <Copy size={18} aria-hidden />}
          </button>
        )}
      </div>
      {can && asks && (
        <div className="cmd-ask">
          <p>{t("cmd.ask")}</p>
          <div className="actions">
            <button
              type="button"
              className="primary"
              onClick={() => {
                setAsks(false);
                run(command);
              }}
            >
              {t("cmd.run")}
            </button>
            <button type="button" onClick={() => setAsks(false)}>
              {t("cancel")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
