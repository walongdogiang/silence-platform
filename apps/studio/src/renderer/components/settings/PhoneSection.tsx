import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { ConfirmDialog } from "../ConfirmDialog";
import { type Remote, RemotePanel } from "../RemotePanel";
import { SettingRow, Switch } from "./SettingRow";

/** `phone.settings` / `phone.set` (T-280.7, T-280.14). */
type PhoneMay = { projects: Array<{ id: string; name: string; folder: string }>; chats: boolean; approve: boolean; pin: "none" | "set" | "locked"; broken?: true };

/** Settings → Phone (T-015.3): the Remote control panel (T-345), then what the phone may do. */
export function PhoneSection({ workspace, remote }: { workspace: string; remote: Remote }) {
  const t = useT();
  const s = remote.status;
  return (
    <>
      <div className="set-row phone-remote" data-setting="phone-access">
        <RemotePanel remote={remote} />
      </div>
      {s?.enabled && s.push ? (
        <SettingRow id="phone-notices" label={t("phone.notices")} desc={`${t(s.push.on ? "phone.notices.on" : "phone.notices.off")}${s.push.error ? ` ${t("phone.notices.error", { error: s.push.error })}` : ""}`}>
          {null}
        </SettingRow>
      ) : null}
      {s?.enabled ? <PhoneMayDo workspace={workspace} /> : null}
    </>
  );
}

const sameFolder = (a: string, b: string) => a.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase() === b.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();

/** What the phone may do beyond looking (T-280.7): give jobs in chosen projects, write in chats, push with a PIN (T-280.14). */
function PhoneMayDo({ workspace }: { workspace: string }) {
  const t = useT();
  const [may, setMay] = useState<PhoneMay | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const call = (method: "phone.settings" | "phone.set", params?: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    window.silence
      .rpc(method, params)
      .then((r) => setMay(r as PhoneMay))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };
  useEffect(() => call("phone.settings"), []);
  const alert = error ? (
    <p className="set-row-desc" role="alert">
      {error}
    </p>
  ) : null;
  if (!may) return alert;
  if (may.broken)
    return (
      <>
        <SettingRow id="phone-jobs" label={t("phone.jobs")} desc={<span role="alert">{t("phone.broken")}</span>}>
          <button type="button" className="btn-light" disabled={busy} onClick={() => call("phone.set", { reset: true })}>
            {t("phone.reset")}
          </button>
        </SettingRow>
        {alert}
      </>
    );
  const name = workspace.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  const open = workspace !== "" && !may.projects.some((p) => sameFolder(p.folder, workspace));
  return (
    <>
      <SettingRow id="phone-jobs" wide label={t("phone.jobs")} desc={t("phone.jobs.desc")}>
        <div className="phone-projects">
          {may.projects.length ? (
            <ul>
              {may.projects.map((p) => (
                <li key={p.id}>
                  <strong>{p.name}</strong>
                  <code>{p.folder}</code>
                  <button type="button" className="icon-btn" disabled={busy} title={t("phone.jobs.remove", { name: p.name })} aria-label={t("phone.jobs.remove", { name: p.name })} onClick={() => call("phone.set", { remove: p.id })}>
                    <X size={14} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : workspace ? null : (
            <p className="set-row-desc">{t("phone.jobs.none")}</p>
          )}
          {open ? (
            <button type="button" className="btn-light" disabled={busy} onClick={() => call("phone.set", { allow: workspace })}>
              {t("phone.jobs.allow", { name })}
            </button>
          ) : null}
          {alert}
        </div>
      </SettingRow>
      <SettingRow id="phone-chats" label={t("phone.chats")} desc={t("phone.chats.desc")}>
        <Switch checked={may.chats} label={t("phone.chats")} onChange={(v) => !busy && call("phone.set", { chats: v })} />
      </SettingRow>
      <SettingRow id="phone-approve" label={t("phone.approve")} desc={t("phone.approve.desc")}>
        <Switch checked={may.approve} label={t("phone.approve")} onChange={(v) => !busy && call("phone.set", { approve: v })} />
      </SettingRow>
      <PhonePin state={may.pin} onSet={setMay} />
    </>
  );
}

/** What became of it is the last line of a tall row, often below the edge of Settings. */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

/** The PIN is readable while it is typed: this is the user's own computer, and a slip would only show on the phone. */
function PhonePin({ state, onSet }: { state: PhoneMay["pin"]; onSet: (may: PhoneMay) => void }) {
  const t = useT();
  const [pin, setPin] = useState("");
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const change = async (params: { pin: string } | { remove_pin: true }) => {
    setBusy(true);
    setSaid(null);
    try {
      onSet((await window.silence.rpc("phone.set", params)) as PhoneMay);
      setPin("");
      setSaid({ ok: true, text: t("pin" in params ? "phone.pin.saved" : "phone.pin.removed") });
      // Its button is gone with the PIN, and Esc needs the focus inside Settings.
      if ("remove_pin" in params) field.current?.focus();
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      setSaid({ ok: false, text: `${why.charAt(0).toUpperCase()}${why.slice(1)}.` });
    }
    setBusy(false);
  };
  return (
    <SettingRow
      id="phone-pin"
      label={t("phone.pin")}
      desc={
        <>
          {t("phone.pin.desc")} <span role={state === "locked" ? "alert" : undefined}>{t(`phone.pin.${state}`)}</span>
          {said ? (
            <div ref={intoView} role={said.ok ? "status" : "alert"} className={said.ok ? undefined : "phone-pin-bad"}>
              {said.text}
            </div>
          ) : null}
        </>
      }
    >
      <form
        className="phone-pin"
        onSubmit={(e) => {
          e.preventDefault();
          if (pin.length >= 6 && !busy) void change({ pin });
        }}
      >
        <input ref={field} className="set-input" inputMode="numeric" autoComplete="off" spellCheck={false} maxLength={12} aria-label={t("phone.pin")} placeholder={t("phone.pin.hint")} value={pin} onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, ""))} />
        <button type="submit" className="btn-light" disabled={busy || pin.length < 6}>
          {t(state === "none" ? "phone.pin.do" : "phone.pin.change")}
        </button>
        {state === "none" ? null : (
          <button type="button" className="btn-light danger" onClick={() => !busy && setAsking(true)}>
            {t("phone.pin.remove")}
          </button>
        )}
      </form>
      {asking ? (
        <ConfirmDialog
          title={t("phone.pin.remove.title")}
          body={t("phone.pin.remove.body")}
          confirmLabel={t("phone.pin.remove.do")}
          danger
          onResult={(ok) => {
            setAsking(false);
            if (ok) void change({ remove_pin: true });
          }}
        />
      ) : null}
    </SettingRow>
  );
}
