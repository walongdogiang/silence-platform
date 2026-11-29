import { useCallback, useEffect, useState } from "react";
import { useT, type T } from "../../i18n";
import { SettingRow } from "./SettingRow";

/** `profile.status` from the core (roadmap 1.7, T-091). `available: false` = the core is not running. */
export type ProfileFile = { path: string; lines: number; loaded: boolean };
export type SkillLink = { name: string; state: "linked" | "missing" | "conflict" };
export type ProfileStatus = {
  available?: false;
  home?: string;
  profile?: ProfileFile | null;
  projectName?: string;
  skills?: string[];
  /** How ~/.silence reaches Claude CLI (`~/.claude/CLAUDE.md` import, `~/.claude/skills/` links). */
  cli?: { claudeMd: string; importLine: string; profileImported: boolean; skillsDir: string; skills: SkillLink[] } | null;
  warnings?: string[];
};

type Load = { state: "loading" } | { state: "ok"; status: ProfileStatus } | { state: "error"; message: string };

/** One line of description for the profile: where it is and whether Claude CLI gets it. */
export function fileText(t: T, f: ProfileFile | null | undefined, expected: string, imported?: boolean): string {
  if (!f) return t("profile.missing", { path: expected });
  if (!f.loaded) return t(f.lines ? "profile.notLoaded" : "profile.empty", { path: f.path });
  return t(imported === false ? "profile.notLinked" : "profile.loaded", { path: f.path, n: f.lines });
}

/** The skills line: names, and which ones Claude CLI does not get yet. */
export function skillsText(t: T, s: ProfileStatus, expected: string): string {
  const names = s.skills ?? [];
  if (!names.length) return t("profile.noSkillsAt", { path: expected });
  const bad = (s.cli?.skills ?? []).filter((k) => k.state !== "linked").map((k) => k.name);
  if (!bad.length) return t("profile.skillsLinked", { skills: names.join(", ") });
  return t("profile.skillsNotLinked", { skills: names.join(", "), bad: bad.join(", ") });
}

const join = (home: string, ...parts: string[]) => [home.replace(/[\\/]+$/, ""), ...parts].join(home.includes("\\") ? "\\" : "/");

/**
 * Settings → Profile: what `~/.silence` gives every chat (profile, personal skills), whether Claude
 * CLI loads them (T-091: the core links them into `~/.claude`), and any warning. Read-only: the
 * files are edited in `~/.silence` itself.
 */
export function ProfileView(props: { load: Load; onReload?: () => void }) {
  const t = useT();
  const reload = props.onReload ? (
    <button type="button" className="btn-light" onClick={props.onReload} disabled={props.load.state === "loading"}>
      {t("profile.reload")}
    </button>
  ) : null;

  if (props.load.state === "loading") return <SettingRow id="profile-main" label={t("profile.main")} desc={t("profile.loading")} />;
  if (props.load.state === "error") {
    return (
      <SettingRow id="profile-main" label={t("profile.main")} desc={<span role="status">{props.load.message}</span>}>
        {reload}
      </SettingRow>
    );
  }
  const s = props.load.status;
  if (s.available === false || !s.home) {
    return <SettingRow id="profile-main" label={t("profile.main")} desc={t("profile.coreOff")} />;
  }
  const home = s.home;
  return (
    <>
      <SettingRow id="profile-main" label={t("profile.main")} desc={fileText(t, s.profile, join(home, "profile.md"), s.cli?.profileImported)}>
        {reload}
      </SettingRow>
      <SettingRow id="profile-skills" label={t("profile.skills")} desc={skillsText(t, s, join(home, "plugin", "skills"))} />
      {s.warnings?.length ? (
        <SettingRow
          id="profile-warnings"
          label={t("profile.warnings")}
          desc={
            <ul role="status">
              {s.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          }
        />
      ) : null}
      <p className="set-row-desc">{t("profile.note")}</p>
    </>
  );
}

export function ProfileSection(props: { workspace: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const fetchStatus = useCallback(() => {
    let live = true;
    setLoad({ state: "loading" });
    window.silence
      ?.rpc("profile.status", props.workspace ? { workspace: props.workspace } : {})
      .then((r) => live && setLoad({ state: "ok", status: r as ProfileStatus }))
      .catch((e: unknown) => live && setLoad({ state: "error", message: e instanceof Error ? e.message : String(e) }));
    return () => {
      live = false;
    };
  }, [props.workspace]);
  useEffect(() => fetchStatus(), [fetchStatus]);
  return <ProfileView load={load} onReload={() => void fetchStatus()} />;
}
