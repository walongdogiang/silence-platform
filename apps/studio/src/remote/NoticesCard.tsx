import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ConnState, RemoteClient } from "./client";
import { inTheWay, type NoticeState, phoneFacts, syncNotices, testNotice, turnOff, turnOn } from "./notices";

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface NoticesState {
  state: NoticeState | null;
  key: string;
  error: string;
  set: (state: NoticeState, error?: string) => void;
}

/** Looked at again after every reconnect and when the app comes back (the user may have been in the phone's settings). */
export function useNotices(client: RemoteClient, conn: ConnState): NoticesState {
  const [s, setS] = useState<{ state: NoticeState | null; key: string; error: string }>({ state: null, key: "", error: "" });
  useEffect(() => {
    if (conn !== "open") return;
    let gone = false;
    const look = async () => {
      if (document.visibilityState !== "visible") return;
      const way = inTheWay(phoneFacts());
      if (way) return setS({ state: way, key: "", error: "" });
      try {
        const r = await syncNotices((m, p) => client.call(m, p));
        if (!gone) setS((old) => ({ ...r, error: old.state === r.state ? old.error : "" }));
      } catch (e) {
        if (!gone) setS((old) => ({ state: old.state ?? "off", key: old.key, error: said(e) }));
      }
    };
    void look();
    document.addEventListener("visibilitychange", look);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", look);
    };
  }, [client, conn]);
  const set = useCallback((state: NoticeState, error = "") => setS((old) => ({ ...old, state, error })), []);
  return { ...s, set };
}

const SHORT: Record<NoticeState, string> = { insecure: "Off", home_screen: "Off", unsupported: "Off", denied: "Blocked", off: "Off", other: "On another phone", on: "On" };

/** `folded`: one line that opens; it opens itself when something is wrong and never closes itself. */
export function NoticesCard({ client, token, notices, folded }: { client: RemoteClient; token: string; notices: NoticesState; folded: boolean }) {
  const { state, key, error, set } = notices;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const fold = useRef<HTMLDetailsElement>(null);
  const wrong = state !== "on" || error !== "";
  useEffect(() => {
    if (wrong && fold.current) fold.current.open = true;
  }, [wrong]);
  const call = <T,>(m: string, p?: unknown) => client.call<T>(m, p);
  /** `work` starts inside the tap. */
  const run = (work: Promise<NoticeState>) => {
    setBusy(true);
    setNote("");
    work.then((next) => set(next), (e: unknown) => set(state ?? "off", said(e))).finally(() => setBusy(false));
  };
  if (!state) return null;

  const on = (
    <button className="primary" disabled={busy || !key} onClick={() => run(turnOn(call, key))}>
      Turn on
    </button>
  );
  const copyCode = () =>
    void navigator.clipboard.writeText(token).then(
      () => setNote("Copied. Paste it in the app on your home screen."),
      () => setNote("Could not copy. Copy the code from Studio → Settings → Phone instead."),
    );
  const body = (
    <>
      {state === "insecure" && <p>Notices need the https address that tailscale serve gives your computer. Open the app through that address.</p>}
      {state === "home_screen" && (
        <>
          <p>iPhone allows notices only for apps on the home screen:</p>
          <ol>
            <li>Copy the pairing code. It is a key to your computer: paste it only in this app.</li>
            <li>In Safari tap Share, then Add to Home Screen.</li>
            <li>Open 5ilence from the home screen and paste the code.</li>
          </ol>
          <div className="actions">
            <button onClick={copyCode}>Copy pairing code</button>
          </div>
        </>
      )}
      {state === "unsupported" && <p>This browser has no notices. Try Chrome on Android, or Safari on an iPhone with iOS 16.4 or later.</p>}
      {state === "denied" && <p>Notices of this app are blocked. Allow them for 5ilence in the settings of your phone or browser, then come back here.</p>}
      {state === "off" && (
        <>
          <p>Get a notice when a chat waits for you for a minute, and when a job is done, needs you or failed. It says only that, not which one or what it did.</p>
          <div className="actions">{on}</div>
        </>
      )}
      {state === "other" && (
        <>
          <p>Another phone or browser gets the notices now. Turning them on here ends them there.</p>
          <div className="actions">{on}</div>
        </>
      )}
      {state === "on" && (
        <>
          <p>On for this phone. No notice can come while the computer is off or 5ilence is closed, so silence does not mean that a job is still running.</p>
          <div className="actions">
            <button
              disabled={busy}
              onClick={() =>
                run(
                  testNotice(call).then((why) => {
                    if (why) throw new Error(why);
                    setNote("Sent. It should show in a few seconds, also with the screen locked.");
                    return "on" as const;
                  }),
                )
              }
            >
              Send a test
            </button>
            <button disabled={busy} onClick={() => run(turnOff(call).then(() => "off" as const))}>
              Turn off
            </button>
          </div>
        </>
      )}
      {note && <p className="muted" role="status">{note}</p>}
      {error && <p className="err" role="alert">That did not work: {error}</p>}
    </>
  );
  return folded ? (
    <section aria-label="Notices">
      <details className="more" ref={fold}>
        <summary>
          <ChevronRight size={18} aria-hidden />
          <span>Notices</span>
          <span className="muted">{SHORT[state]}</span>
        </summary>
        {body}
      </details>
    </section>
  ) : (
    <section className="card" aria-label="Notices">
      <h3>Notices</h3>
      {body}
    </section>
  );
}
