import { useEffect, useState } from "react";
import { useT } from "../i18n";
import { acknowledgeBypass, bypassAcknowledged, PERM_MODES, permModeAvailable, type UiPermMode } from "../permissionUi";
import { ConfirmDialog } from "./ConfirmDialog";
import { SettingRow, Switch } from "./settings/SettingRow";

function PermissionModePicker(props: { mode: UiPermMode; onMode: (m: UiPermMode) => void; coreOn: boolean; bypassEnabled: boolean }) {
  const t = useT();
  const modes = PERM_MODES.filter((m) => m.id !== "bypass" || props.bypassEnabled);
  return (
    <>
      <div className="perm-modes" role="radiogroup" aria-label={t("perms.modeLabel")}>
        {modes.map((m) => {
          const ok = permModeAvailable(m.id, props.coreOn, props.bypassEnabled);
          return (
            <label
              key={m.id}
              className={`perm-mode${props.mode === m.id ? " on" : ""}${ok ? "" : " disabled"}${m.id === "bypass" ? " perm-mode-bypass" : ""}`}
              title={ok ? undefined : t("permmenu.needsCore")}
            >
              <input type="radio" name="perm-mode" checked={props.mode === m.id} disabled={!ok} onChange={() => props.onMode(m.id)} />
              <span>
                <strong>{t(m.label)}</strong>
                <em>{t(m.desc)}</em>
              </span>
            </label>
          );
        })}
      </div>
      {props.coreOn ? null : <p className="muted">{t("perms.mode.coreOff")}</p>}
    </>
  );
}

/** "Allow Bypass permissions mode": off by default; turning it on shows a warning the first time. */
function BypassSwitch(props: { on: boolean; onChange: (on: boolean) => void; coreOn: boolean }) {
  const t = useT();
  const [warn, setWarn] = useState(false);
  function toggle(next: boolean) {
    if (next && !bypassAcknowledged()) setWarn(true);
    else props.onChange(next);
  }
  return (
    <>
      <Switch checked={props.on} onChange={toggle} label={t("perms.bypass")} />
      {warn ? (
        <ConfirmDialog
          title={t("perms.bypassWarn.title")}
          body={t("perms.bypassWarn.body")}
          confirmLabel={t("perms.bypassWarn.confirm")}
          danger
          onResult={(ok) => {
            setWarn(false);
            if (!ok) return;
            acknowledgeBypass();
            props.onChange(true);
          }}
        />
      ) : null}
    </>
  );
}

type RuleList = { available?: false; rules?: Array<{ behavior: string; text: string; source: string }>; errors?: string[]; files?: { user: string; project: string }; project?: string };

/** allow / ask / deny rules from the core (`permissions.rules`); edited in the files, read-only here. */
function RulesList(props: { workspace: string }) {
  const t = useT();
  const [list, setList] = useState<RuleList | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!props.workspace) return;
    let live = true;
    setErr("");
    window.silence
      .rpc("permissions.rules", { workspace: props.workspace })
      .then((r) => live && setList(r as RuleList))
      .catch((e) => live && setErr(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [props.workspace]);
  if (!props.workspace) return <p className="muted">{t("perms.openWorkspace")}</p>;
  if (err) return <p className="perm-error" role="alert">{err}</p>;
  if (!list) return <p className="muted">{t("common.loading")}</p>;
  if (list.available === false) return <p className="muted">{t("perms.rules.coreOff")}</p>;
  const sourceLabel = (s: string) =>
    t(
      s === "repo"
        ? "perms.rules.source.repo"
        : s === "project"
          ? "perms.rules.source.project"
          : s === "claude-user"
            ? "perms.rules.source.claudeUser"
            : s === "claude-local"
              ? "perms.rules.source.claudeLocal"
              : "perms.rules.source.user",
    );
  return (
    <>
      {list.rules?.length ? (
        <ul className="perm-list perm-rules">
          {list.rules.map((r, i) => (
            <li key={`${r.source}-${r.behavior}-${r.text}-${i}`}>
              <span>
                <span className={`perm-rule-badge ${r.behavior}`}>{r.behavior}</span> <code>{r.text}</code>
              </span>
              <span className="muted">{sourceLabel(r.source)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{t("perms.rules.none")}</p>
      )}
      {list.errors?.length ? (
        <ul className="perm-reasons" role="alert">
          {list.errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : null}
      {list.files ? <p className="muted">{t("perms.rules.files", { user: list.files.user, project: list.project ?? "", projectFile: list.files.project })}</p> : null}
    </>
  );
}

/** Chế độ quyền, công tắc Bypass và luật quyền của lõi. */
export function PermissionsSection(props: {
  workspace: string;
  mode: UiPermMode;
  onMode: (m: UiPermMode) => void;
  /** The TS core is running (Ask, Bypass and rules need it). */
  coreOn: boolean;
  bypassEnabled: boolean;
  onBypassEnabled: (on: boolean) => void;
  /** To Settings → Tools, where "Always allow" of a shared MCP server is kept (T-379.5). */
  onTools: () => void;
}) {
  const t = useT();
  return (
    <>
      <SettingRow id="perm-mode" label={t("perms.mode")} desc={t("perms.mode.desc")} wide>
        <PermissionModePicker mode={props.mode} onMode={props.onMode} coreOn={props.coreOn} bypassEnabled={props.bypassEnabled} />
      </SettingRow>
      <SettingRow id="perm-bypass" label={t("perms.bypass")} desc={t("perms.bypass.desc")}>
        <BypassSwitch on={props.bypassEnabled} onChange={props.onBypassEnabled} coreOn={props.coreOn} />
      </SettingRow>
      <SettingRow id="perm-rules" label={t("perms.rules")} desc={t("perms.rules.desc")} wide>
        <RulesList workspace={props.workspace} />
      </SettingRow>
      <SettingRow id="perm-shared" label={t("perms.shared")} desc={t("perms.shared.desc")}>
        <button type="button" className="btn-light" onClick={props.onTools}>{t("perms.shared.open")}</button>
      </SettingRow>
    </>
  );
}
