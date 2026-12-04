import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import { SettingRow } from "./SettingRow";

/** Injected from apps/studio/package.json by electron.vite.config (undefined in unit tests). */
const STUDIO_VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";

/** Settings → About: Studio version and whether the core answers (`core.status`, answered by main). */
export function AboutSection() {
  const t = useT();
  const [core, setCore] = useState<"checking" | "ok" | "down">("checking");
  const [n, setN] = useState(0);

  useEffect(() => {
    let live = true;
    setCore("checking");
    (async () => {
      try {
        const r = (await window.silence.rpc("core.status")) as { running?: boolean };
        if (live) setCore(r?.running ? "ok" : "down");
      } catch {
        if (live) setCore("down");
      }
    })();
    return () => {
      live = false;
    };
  }, [n]);

  return (
    <>
      <SettingRow id="about" label="5ilence Studio" desc={t("about.studioDesc")}>
        <span className="set-value">{STUDIO_VERSION}</span>
      </SettingRow>
      <SettingRow id="about-engine" label={t("about.engine")} desc={t("about.engineDesc")}>
        <span className={`set-status ${core}`}>
          {core === "checking" ? t("src.checking") : core === "ok" ? t("about.engineOk") : t("about.engineDown")}
        </span>
        <button type="button" className="btn-light" onClick={() => setN((x) => x + 1)} disabled={core === "checking"}>
          {t("src.checkAgain")}
        </button>
      </SettingRow>
    </>
  );
}
