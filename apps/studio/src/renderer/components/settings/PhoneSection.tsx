import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import { PairingQr } from "./PairingQr";
import { SettingRow, Switch } from "./SettingRow";

/** `remote.status` / `remote.set` of the core (T-014). */
type RemoteStatus = { enabled: boolean; listening: boolean; port: number; error?: string; token?: string; push?: { on: boolean; error?: string } };

/** `phone.settings` / `phone.set` (T-280.7). */
type PhoneMay = { projects: Array<{ id: string; name: string; folder: string }>; chats: boolean; broken?: true };

const BASE_KEY = "silence.remote.base";

/** The address the phone opens (`tailscale serve` name), without a trailing slash; "" when not a http(s) URL. */
export function normalizeBase(input: string): string {
  const s = input.trim().replace(/\/+$/, "");
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    if (u.username || u.password || u.search || u.hash) return "";
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return "";
  }
}

/** Pairing link: the token sits in the fragment, which never reaches a server or proxy log (T-015.2). */
export function pairingLink(base: string, token: string): string {
  return `${base}/#k=${encodeURIComponent(token)}`;
}

function loadBase(): string {
  try {
    return localStorage.getItem(BASE_KEY) ?? "";
  } catch {
    return "";
  }
}

/**
 * Settings → Phone (T-015.3): turn remote access on or off, set the address the phone opens, make a pairing
 * code. The code comes from the core once (`remote.set`) and lives only in this component's state.
 */
export function PhoneSection(props: { workspace: string }) {
  const t = useT();
  const [status, setStatus] = useState<RemoteStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [base, setBase] = useState(loadBase);
  const [token, setToken] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState("");

  useEffect(() => {
    let live = true;
    window.silence
      ?.rpc("remote.status")
      .then((r) => live && setStatus(r as RemoteStatus))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!confirming) return;
    const tm = window.setTimeout(() => setConfirming(false), 4000);
    return () => window.clearTimeout(tm);
  }, [confirming]);

  async function set(params: { enabled?: boolean; rotate?: boolean }) {
    setBusy(true);
    setError("");
    try {
      const r = (await window.silence.rpc("remote.set", params)) as RemoteStatus;
      setStatus(r);
      if (r.token) setToken(r.token);
      if (r.enabled === false) setToken(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const normBase = normalizeBase(base);
  const link = token && normBase ? pairingLink(normBase, token) : "";
  const statusText = !status
    ? error || t("phone.status.loading")
    : status.enabled
      ? status.listening
        ? t("phone.status.on", { port: status.port })
        : t("phone.status.error", { error: status.error ?? "" })
      : t("phone.status.off");

  const copy = (what: "link" | "code", text: string) =>
    void navigator.clipboard
      .writeText(text)
      .then(() => setCopied(what))
      .catch(() => setCopied(""));

  return (
    <>
      <SettingRow id="phone-access" label={t("phone.access")} desc={<span role="status">{statusText}</span>}>
        <Switch checked={Boolean(status?.enabled)} label={t("phone.access")} onChange={(v) => !busy && void set({ enabled: v })} />
      </SettingRow>
      <SettingRow id="phone-address" label={t("phone.address")} desc={base.trim() && !normBase ? t("phone.address.bad") : t("phone.address.desc")}>
        <input
          className="set-input"
          value={base}
          placeholder="https://my-pc.tail1234.ts.net"
          spellCheck={false}
          onChange={(e) => {
            setBase(e.target.value);
            try {
              localStorage.setItem(BASE_KEY, e.target.value.trim());
            } catch {
              /* storage blocked: typed again next time */
            }
          }}
        />
      </SettingRow>
      {status?.enabled && status.push ? (
        <SettingRow
          id="phone-notices"
          label={t("phone.notices")}
          desc={`${t(status.push.on ? "phone.notices.on" : "phone.notices.off")}${status.push.error ? ` ${t("phone.notices.error", { error: status.push.error })}` : ""}`}
        >
          {null}
        </SettingRow>
      ) : null}
      {status?.enabled ? <PhoneMayDo workspace={props.workspace} /> : null}
      <SettingRow id="phone-pair" label={t("phone.pair")} desc={t("phone.pair.desc")}>
        <button
          type="button"
          className={`btn-light${confirming ? " danger" : ""}`}
          disabled={busy || !status}
          onClick={() => {
            if (!confirming) return setConfirming(true);
            setConfirming(false);
            void set({ enabled: true, rotate: true });
          }}
        >
          {confirming ? t("phone.pair.confirm") : t("phone.pair.button")}
        </button>
      </SettingRow>
      {token ? (
        <SettingRow id="phone-code" wide label={t("phone.code")} desc={t("phone.code.desc")}>
          <div className="phone-code">
            {link ? <PairingQr text={link} label={t("phone.qr")} /> : null}
            {link ? <code className="phone-link">{link}</code> : <p className="set-row-desc">{t("phone.code.noAddress")}</p>}
            <div className="phone-code-actions">
              {link ? (
                <button type="button" className="btn-light" onClick={() => copy("link", link)}>
                  {copied === "link" ? t("phone.copied") : t("phone.copyLink")}
                </button>
              ) : null}
              <button type="button" className="btn-light" onClick={() => copy("code", token)}>
                {copied === "code" ? t("phone.copied") : t("phone.copyCode")}
              </button>
              <button type="button" className="btn-light" onClick={() => (setToken(null), setCopied(""))}>
                {t("phone.code.hide")}
              </button>
            </div>
          </div>
        </SettingRow>
      ) : null}
      {error && status ? <p className="set-row-desc" role="alert">{error}</p> : null}
    </>
  );
}

const sameFolder = (a: string, b: string) => a.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase() === b.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();

/** What the phone may do beyond looking (T-280.7): give jobs in chosen projects, write in chats. */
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
    </>
  );
}
