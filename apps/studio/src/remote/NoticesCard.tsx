import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ConnState, RemoteClient } from "./client";
import { t } from "./i18n";
import { errorText } from "./jobErrors";
import { inTheWay, type NoticeState, phoneFacts, syncNotices, testNotice, turnOff, turnOn } from "./notices";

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
        if (!gone) setS((old) => ({ state: old.state ?? "off", key: old.key, error: errorText(e) }));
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

const SHORT = { insecure: "notices.off", home_screen: "notices.off", unsupported: "notices.off", denied: "notices.blocked", off: "notices.off", other: "notices.other", on: "notices.on" } as const satisfies Record<NoticeState, string>;

/** `folded`: one line that opens; it opens itself when something is wrong and never closes itself. */
export function NoticesCard({ client, notices, folded }: { client: RemoteClient; notices: NoticesState; folded: boolean }) {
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
    work.then((next) => set(next), (e: unknown) => set(state ?? "off", errorText(e))).finally(() => setBusy(false));
  };
  if (!state) return null;

  const on = (
    <button className="primary" disabled={busy || !key} onClick={() => run(turnOn(call, key))}>
      {t("notices.turnOn")}
    </button>
  );
  const body = (
    <>
      {state === "insecure" && <p>{t("notices.insecureHow")}</p>}
      {state === "home_screen" && <p>{t("notices.homeHow")}</p>}
      {state === "unsupported" && <p>{t("notices.unsupportedHow")}</p>}
      {state === "denied" && <p>{t("notices.deniedHow")}</p>}
      {state === "off" && (
        <>
          <p>{t("notices.offHow")}</p>
          <div className="actions">{on}</div>
        </>
      )}
      {state === "other" && (
        <>
          <p>{t("notices.otherHow")}</p>
          <div className="actions">{on}</div>
        </>
      )}
      {state === "on" && (
        <>
          <p>{t("notices.onHow")}</p>
          <div className="actions">
            <button
              disabled={busy}
              onClick={() =>
                run(
                  testNotice(call).then((why) => {
                    if (why) throw new Error(why);
                    setNote(t("notices.sent"));
                    return "on" as const;
                  }),
                )
              }
            >
              {t("notices.test")}
            </button>
            <button disabled={busy} onClick={() => run(turnOff(call).then(() => "off" as const))}>
              {t("notices.turnOff")}
            </button>
          </div>
        </>
      )}
      {note && <p className="muted" role="status">{note}</p>}
      {error && <p className="err" role="alert">{t("notices.failed", { error })}</p>}
    </>
  );
  return folded ? (
    <section aria-label={t("notices.title")}>
      <details className="more" ref={fold}>
        <summary>
          <ChevronRight size={18} aria-hidden />
          <span>{t("notices.title")}</span>
          <span className="muted">{t(SHORT[state])}</span>
        </summary>
        {body}
      </details>
    </section>
  ) : (
    <section className="card" aria-label={t("notices.title")}>
      <h3>{t("notices.title")}</h3>
      {body}
    </section>
  );
}
