import { useT } from "../../i18n";
import type { Appearance } from "../../theme/appearance";
import type { Prefs } from "../../prefs";
import { Segmented, SettingRow, Switch } from "./SettingRow";
import { MAX_CONCURRENT } from "../../prefs";

/** Settings → General: turns at once, startup, closing to the tray. Reset lives in Appearance. The UI is English only (T-117). */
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
      <SettingRow id="restore-tabs" label={t("gen.restore")} desc={t("gen.restore.desc")}>
        <Switch
          label={t("gen.restore")}
          checked={props.prefs.restoreSession}
          onChange={(restoreSession) => props.onPrefs({ ...props.prefs, restoreSession })}
        />
      </SettingRow>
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
