import { Unplug } from "lucide-react";
import { aiName, useAis } from "../ais";
import { useT } from "../i18n";
import type { CliId } from "../types";

/** Above the message box of a chat whose AI is no longer in 5ilence (T-367.3): nothing goes out until the user picks another one. */
export function GoneAiBar(props: { cli: CliId; onSwitch: (cli: CliId) => void }) {
  const t = useT();
  const { ais } = useAis();
  return (
    <div className="quota-bar" role="status">
      <Unplug size={14} strokeWidth={1.75} aria-hidden />
      <span className="quota-bar-text">{t("cli.gone", { cli: aiName(props.cli) })}</span>
      <span className="quota-bar-actions">
        {ais.map((a) => (
          <button key={a.id} type="button" className="ghost" onClick={() => props.onSwitch(a.id)}>
            {t("quota.switch", { cli: a.name })}
          </button>
        ))}
      </span>
    </div>
  );
}
