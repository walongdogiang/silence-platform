import { Smartphone } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "../i18n";
import { askText, deviceKey, isWaiting, needsUser, panelState, type RemoteSet, type RemoteStatus } from "../remote";
import { PairingQr } from "./settings/PairingQr";
import { Switch } from "./settings/SettingRow";
import { WaitMark } from "./WaitMark";

export type Remote = {
  status: RemoteStatus | null;
  error: string;
  set: (p: RemoteSet) => void;
  answer: (id: string, allow: boolean) => void;
  look: () => void;
};

/** What the core says about the phone's access: it tells of each change (`remote_changed`, from main). `onAsk`: a phone waits for Allow; null: not any more. */
export function useRemote(coreOn: boolean, onAsk: (s: RemoteStatus["asking"] | null) => void): Remote {
  const [status, setStatus] = useState<RemoteStatus | null>(null);
  const [error, setError] = useState("");
  const told = useRef("");
  const ask = useRef(onAsk);
  ask.current = onAsk;

  const take = useCallback((s: RemoteStatus) => {
    setStatus(s);
    const id = s.asking?.id ?? "";
    if (id === told.current) return;
    told.current = id;
    ask.current(s.asking ?? null);
  }, []);
  const call = useCallback(
    (method: string, params?: unknown) => {
      setError("");
      window.silence.rpc(method, params).then(
        (r) => take(r as RemoteStatus),
        (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
      );
    },
    [take],
  );
  /** Asked now and then; a core that is just starting again is no news here. */
  const look = useCallback(() => void window.silence?.rpc("remote.status").then((r) => take(r as RemoteStatus), () => undefined), [take]);

  useEffect(
    () =>
      window.silence?.onEvent((payload) => {
        const { remote_changed: s } = payload as { remote_changed?: RemoteStatus };
        if (s) take(s);
      }),
    [take],
  );
  useEffect(() => {
    if (coreOn) look();
  }, [coreOn, look]);

  const set = useCallback((p: RemoteSet) => call("remote.set", p), [call]);
  const answer = useCallback((id: string, allow: boolean) => call("remote.answer", { id, allow }), [call]);
  return { status, error, set, answer, look };
}

const DOWNLOAD = "https://tailscale.com/download";
const LOOK_MS = 3_000;
/** A click that was on its way to another button when the question came is no answer to it. */
const TOO_SOON_MS = 500;

/** The switch, what is going on, and the one thing to do next. The same in the title bar's popover and in Settings → Phone. */
export function RemotePanel({ remote }: { remote: Remote }) {
  const t = useT();
  const { status: s, error, set, look } = remote;
  const box = useRef<HTMLDivElement>(null);
  const waiting = s !== null && isWaiting(s);
  useEffect(() => {
    if (!waiting) return;
    const every = window.setInterval(look, LOOK_MS);
    return () => window.clearInterval(every);
  }, [waiting, look]);

  const state = s && panelState(s);
  // Each state has buttons of its own (`key` below), so Enter on "Cancel" never becomes Enter on "Allow". The focus stays here when
  // the button that had it is gone: with the focus on nothing, Esc would refuse a card in the chat.
  const inside = useRef(false);
  useLayoutEffect(() => {
    if (inside.current && document.activeElement === document.body) box.current?.focus();
  }, [state, s?.asking?.id]);
  // "Allow HTTPS" before Tailscale has given its link: the page opens when the link is there.
  const wantsLink = useRef(false);
  const link = s?.net?.url;
  useEffect(() => {
    if (state !== "https" && state !== "working") wantsLink.current = false;
    if (!link || !wantsLink.current) return;
    wantsLink.current = false;
    void window.silence.openExternal(link);
  }, [link, state]);
  const askedAt = useRef(0);
  useLayoutEffect(() => {
    askedAt.current = Date.now();
  }, [s?.asking?.id]);

  return (
    <div
      ref={box}
      className="remote"
      tabIndex={-1}
      onFocus={() => (inside.current = true)}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) inside.current = false;
      }}
    >
      <div className="remote-head">
        <span>{t("remote.title")}</span>
        <Switch checked={s?.enabled === true} label={t("remote.title")} onChange={(v) => s && set({ enabled: v })} />
      </div>
      <div role="status">
        {s && state ? (
          <div key={state === "ask" ? s.asking!.id : state} className="remote-body">
            <Body s={s} remote={remote} askedAt={askedAt} onWantLink={() => (wantsLink.current = true)} />
          </div>
        ) : null}
      </div>
      {error ? (
        <p className="remote-err" role="alert">
          {t("remote.failed", { error })}
        </p>
      ) : null}
    </div>
  );
}

function Body({ s, remote: { set, answer }, askedAt, onWantLink }: { s: RemoteStatus; remote: Remote; askedAt: { current: number }; onWantLink: () => void }) {
  const t = useT();
  const say = (text: ReactNode) => <p>{text}</p>;
  const main = (label: string, onClick: () => void) => (
    <button type="button" className="btn-solid" onClick={onClick}>
      {label}
    </button>
  );
  const other = (label: string, onClick: () => void) => (
    <button type="button" className="btn-light" onClick={onClick}>
      {label}
    </button>
  );
  const does = (...buttons: ReactNode[]) => <div className="remote-actions">{buttons.map((b, i) => <span key={i}>{b}</span>)}</div>;
  const again = () => set({ connect: true });
  const why = s.net?.error;
  const state = panelState(s);

  switch (state) {
    case "off":
      return say(t("remote.off"));
    case "working":
      return say(t("remote.working"));
    case "ask": {
      const a = s.asking!;
      return (
        <div className="remote-ask">
          <p>{askText(a.device, t)}</p>
          <strong className="remote-number">{a.number}</strong>
          <p>{t("remote.ask.same")}</p>
          {s.paired_at === undefined ? null : <p>{t(s.device && s.device !== "other" ? "remote.ask.replaces" : "remote.ask.replacesOther", { device: t(deviceKey(s.device)) })}</p>}
          {does(
            other(t("remote.deny"), () => answer(a.id, false)),
            main(t("remote.allow"), () => Date.now() - askedAt.current > TOO_SOON_MS && answer(a.id, true)),
          )}
        </div>
      );
    }
    case "port":
      return <>{say(t("remote.port", { error: s.error ?? "" }))}{does(main(t("remote.again"), again))}</>;
    case "missing":
      return <>{say(t("remote.missing"))}{does(main(t("remote.get"), () => (void window.silence.openExternal(DOWNLOAD), again())))}</>;
    case "signed_out":
    case "approval":
      return <>{say(t(state === "approval" ? "remote.approval" : "remote.signIn"))}{does(main(t("remote.openTailscale"), () => set({ open_tailscale: true })))}</>;
    case "https": {
      const url = s.net?.url;
      return (
        <>
          {say(why && !url ? t("remote.refused", { error: why }) : t("remote.https"))}
          {does(main(t(why && !url ? "remote.again" : "remote.allowHttps"), url ? () => void window.silence.openExternal(url) : () => (onWantLink(), again())))}
        </>
      );
    }
    case "taken":
    case "public":
      return <>{say(t(state === "taken" ? "remote.taken" : "remote.public"))}{does(main(t("remote.again"), again))}</>;
    case "net_off":
    case "not_served":
      return <>{say(why ? t("remote.refused", { error: why }) : t(state === "net_off" ? "remote.netOff" : "remote.notServed"))}{does(main(t(why ? "remote.again" : "remote.turnOn"), again))}</>;
    case "net_error":
      return <>{say(t("remote.netError", { error: why ?? "" }))}{does(main(t("remote.again"), again))}</>;
    case "pairing":
      return (
        <>
          {s.address ? <PairingQr text={s.address} label={t("remote.qr", { address: s.address })} size={156} /> : null}
          <p className="remote-center">{t("remote.scan")}</p>
          {s.net && !s.net.phone ? <p className="remote-center">{t("remote.scan.tailscale")}</p> : null}
          {does(other(t("common.cancel"), () => set({ pairing: false })))}
        </>
      );
    case "none":
      return <>{say(t("remote.none"))}{does(main(t("remote.connect"), () => set({ pairing: true })))}</>;
    case "paired":
      return (
        <>
          <p>
            <span className={`remote-dot${s.connected ? " on" : ""}`} aria-hidden />
            {t(s.connected ? "remote.connected" : "remote.away", { device: t(deviceKey(s.device)) })}
          </p>
          {does(
            other(t("remote.disconnect"), () => set({ unpair: true })),
            other(t("remote.another"), () => set({ pairing: true })),
          )}
        </>
      );
  }
}

/** The title bar's button and its popover. It opens by itself when a phone asks (`open` is the app's; `onUse`: the user clicked in it), and never takes the focus then. */
export function RemoteButton({ remote, open, onOpen, onUse }: { remote: Remote; open: boolean; onOpen: (v: boolean) => void; onUse: () => void }) {
  const t = useT();
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const s = remote.status;
  const state = s && panelState(s);
  const asking = state === "ask";

  useLayoutEffect(() => {
    if (open) setTop((btn.current?.getBoundingClientRect().bottom ?? 0) + 6);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const mine = (n: EventTarget | null) => n instanceof Node && Boolean(pop.current?.contains(n) || btn.current?.contains(n));
    const onDown = (e: MouseEvent) => {
      // A question stays until it is answered or closed on purpose: the click may have been meant for the chat.
      if (!asking && !mine(e.target)) onOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !mine(document.activeElement)) return;
      e.preventDefault();
      e.stopPropagation();
      onOpen(false);
      btn.current?.focus();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, asking, onOpen]);

  const dot = state && needsUser(state) ? "warn" : s?.connected ? "on" : "";
  const says = asking ? t("remote.button.ask") : dot === "warn" ? t("remote.button.warn") : s?.connected ? t("remote.button.on") : t("remote.title");
  return (
    <>
      <button ref={btn} type="button" className={`chrome-icon chrome-remote ${open ? "on" : ""}`} aria-haspopup="dialog" aria-expanded={open} title={says} aria-label={says} onClick={() => (open || remote.look(), onOpen(!open))}>
        <Smartphone size={15} />
        {asking ? <span className="chrome-remote-ask"><WaitMark size={13} /></span> : dot ? <span className={`chrome-remote-dot ${dot}`} aria-hidden /> : null}
      </button>
      {open
        ? createPortal(
            <div ref={pop} className="remote-pop" role="dialog" aria-label={t("remote.title")} style={{ top }} onClickCapture={onUse}>
              <RemotePanel remote={remote} />
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
