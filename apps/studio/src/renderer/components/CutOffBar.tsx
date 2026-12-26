import { Plug } from "lucide-react";
import { cliLabel } from "../errorCopy";
import { useT } from "../i18n";
import type { CliId } from "../types";

/** Above the message box of a chat whose last turn was cut off when 5ilence went away (T-359). Any message goes on in the chat; the button sends one. */
export function CutOffBar(props: { cli: CliId; onContinue: () => void }) {
  const t = useT();
  return (
    <div className="quota-bar cut-off-bar" role="status">
      <Plug size={14} strokeWidth={1.75} aria-hidden />
      <span className="quota-bar-text">{t("cut.text", { cli: cliLabel(props.cli) })}</span>
      <span className="quota-bar-actions">
        <button type="button" className="perm-btn perm-allow sm" title={t("cut.tip")} onClick={props.onContinue}>
          {t("cut.continue")}
        </button>
      </span>
    </div>
  );
}
