import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import type { Appearance } from "../../theme/appearance";
import type { Prefs } from "../../prefs";
import { Segmented, SettingRow, Switch } from "./SettingRow";
import { MAX_CONCURRENT } from "../../prefs";

/** Settings → General: turns at once, going on after a usage limit, startup, closing to the tray. Reset lives in Appearance. The UI is English only (T-117). */
export function GeneralSection(props: {
  appearance: Appearance;
  onAppearance: (next: Appearance) => void;
  prefs: Prefs;
  onPrefs: (next: Prefs) => void;
}) {
  const t = useT();

  return (
    <>
      <SettingRow id="max-concurrent" label={t("gen.concurrent")} desc={t("gen.concurrent.desc")}>
        <Segmented
          label={t("gen.concurrent")}
          value={String(props.prefs.maxConcurrent)}
          onChange={(v) => props.onPrefs({ ...props.prefs, maxConcurrent: Number(v) })}
          options={MAX_CONCURRENT.map((n) => ({ id: String(n), label: String(n) }))}
        />
      </SettingRow>
      <SettingRow id="auto-continue" label={t("gen.autoContinue")} desc={t("gen.autoContinue.desc")}>
        <Switch
          label={t("gen.autoContinue")}
          checked={props.prefs.autoContinue}
          onChange={(autoContinue) => props.onPrefs({ ...props.prefs, autoContinue })}
        />
      </SettingRow>
      <SettingRow id="open-last-chat" label={t("gen.restore")} desc={t("gen.restore.desc")}>
        <Switch
          label={t("gen.restore")}
          checked={props.prefs.openLastChat}
          onChange={(openLastChat) => props.onPrefs({ ...props.prefs, openLastChat })}
        />
      </SettingRow>
      <StartupRow />
      <SettingRow id="close-to-tray" label={t("gen.tray")} desc={t("gen.tray.desc")}>
        <Switch
          label={t("gen.tray")}
          checked={props.prefs.closeToTray}
          onChange={(closeToTray) => props.onPrefs({ ...props.prefs, closeToTray })}
        />
      </SettingRow>
    </>
  );
}

/** Start with Windows (T-349): Windows keeps the setting, so it is asked each time and shown as Windows has it. */
function StartupRow() {
  const t = useT();
  /** `undefined`: not answered yet; `null`: this Studio cannot. */
  const [state, setState] = useState<{ on: boolean } | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void Promise.resolve(window.silence?.startup?.() ?? null).then(
      (r) => live && setState(r),
      () => live && setState(null),
    );
    return () => {
      live = false;
    };
  }, []);
  async function change(on: boolean) {
    const now = await window.silence.startup!(on).catch(() => null);
    if (now) setState(now);
    setFailed(now?.on !== on);
  }
  return (
    <SettingRow id="start-with-windows" label={t("gen.startup")} desc={t(state === null ? "gen.startup.cannot" : failed ? "gen.startup.failed" : "gen.startup.desc")}>
      {state ? <Switch label={t("gen.startup")} checked={state.on} onChange={(on) => void change(on)} /> : null}
    </SettingRow>
  );
}
