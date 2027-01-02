import { Unplug } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { isChecking, useChecks } from "../addedAis";
import { aiName, useAis } from "../ais";
import { useT } from "../i18n";
import type { CliId } from "../types";
import { PlainText } from "./settings/PlainText";

/** For a bar that goes away by itself once the AI can be used: with the focus on nothing, Esc would deny a waiting card. */
export function useFocusBack(onFocusLost: () => void) {
  const bar = useRef<HTMLDivElement>(null);
  const lost = useRef(onFocusLost);
  lost.current = onFocusLost;
  useLayoutEffect(() => {
    const el = bar.current;
    return () => {
      if (el?.contains(document.activeElement)) lost.current();
    };
  }, []);
  return bar;
}

/**
 * Above the message box of a chat whose AI was removed (T-367.3) or has to be checked first (T-367.8): nothing goes out until the user
 * picks another one, or the AI is found in order in Settings.
 */
export function GoneAiBar(props: { cli: CliId; onSwitch: (cli: CliId) => void; onSettings: () => void; onFocusLost: () => void }) {
  const t = useT();
  const { ais, added } = useAis();
  const checks = useChecks();
  const bar = useFocusBack(props.onFocusLost);
  const ai = added.find((a) => a.id === props.cli);
  return (
    <div ref={bar} className="quota-bar" role="status">
      <Unplug size={14} aria-hidden />
      <span className="quota-bar-text">
        {!ai ? t("cli.gone", { cli: aiName(props.cli) }) : isChecking(ai, checks) ? t("cli.checking", { cli: ai.name }) : ai.again ? <PlainText text={ai.again} /> : t("cli.check", { cli: ai.name })}
      </span>
      <span className="quota-bar-actions">
        {ai ? <button type="button" className="ghost" onClick={props.onSettings}>{t("cli.openSettings")}</button> : null}
        {ais.map((a) => (
          <button key={a.id} type="button" className="ghost" onClick={() => props.onSwitch(a.id)}>
            {t("quota.switch", { cli: a.name })}
          </button>
        ))}
      </span>
    </div>
  );
}
