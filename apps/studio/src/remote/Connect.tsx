// The first screen of a phone that is not paired (T-345): Connect, then the number to compare with the computer's.
import { useEffect, useMemo, useRef, useState } from "react";
import { type Key, t } from "./i18n";
import { phoneFacts } from "./notices";
import { ask, type AskRefusal, cancelAsking, isAsking, phoneKind, wasRefused } from "./pairing";

const store = window.localStorage;
const AGAIN_MS = 1_500;
/** While the number is shown: a phone that was asleep, or its network gone for a moment, is no reason to give up. */
const MAX_LOST = 6;
const NO = { closed: "pair.closed", busy: "pair.busy", denied: "pair.denied", expired: "pair.expired" } as const satisfies Record<AskRefusal, Key>;

/** Comes from the computer, which may be out of reach (T-309): then its place stays empty, not a broken picture. */
const Logo = ({ size }: { size: number }) => <img src="icon-192.png" alt="" width={size} height={size} onError={(e) => (e.currentTarget.style.visibility = "hidden")} />;

export function Connect({ onPaired }: { onPaired: (key: string) => void }) {
  const inBrowser = useMemo(() => ((f) => f.ios && !f.standalone)(phoneFacts()), []);
  const [error, setError] = useState<Key | null>(() => (wasRefused(store) ? "pair.refused" : null));
  /** An iPhone's browser shares nothing with the app on the home screen, so the pairing belongs there. */
  const [steps, setSteps] = useState(() => inBrowser && !isAsking(store) && !wasRefused(store));
  const [busy, setBusy] = useState(false);
  const [number, setNumber] = useState<number | null>(null);
  /** Changes when the user gives up or the page goes: what was on its way then counts no more. */
  const round = useRef(0);

  const go = async (resumed: boolean) => {
    const mine = ++round.current;
    setBusy(true);
    setError(null);
    let shown = false;
    let lost = 0;
    const end = (e: Key | null) => {
      setBusy(false);
      setNumber(null);
      setError(e);
    };
    while (mine === round.current) {
      try {
        const r = await ask(store, phoneKind(navigator.userAgent, navigator.maxTouchPoints));
        if ("key" in r) return onPaired(r.key); // also when the user has just pressed Cancel: the computer has let it in
        if (mine !== round.current) return;
        // A question of an earlier visit that is long over is nothing to tell of.
        if ("refused" in r) return end(resumed && !shown && r.refused === "closed" ? null : NO[r.refused]);
        setNumber(r.number);
        shown = true;
        lost = 0;
      } catch {
        if (mine !== round.current) return;
        if (!shown || ++lost >= MAX_LOST) return end("pair.noAnswer");
      }
      await new Promise((done) => setTimeout(done, AGAIN_MS));
    }
  };
  useEffect(() => {
    if (isAsking(store)) void go(true);
    return () => void round.current++;
  }, []);

  if (steps)
    return (
      <main className="pair">
        <Logo size={72} />
        <h1>{t("pair.homeTitle")}</h1>
        <ol>
          <li>{t("pair.step1")}</li>
          <li>{t("pair.step2")}</li>
        </ol>
        <button className="link" onClick={() => setSteps(false)}>
          {t("pair.here")}
        </button>
      </main>
    );
  if (number !== null)
    return (
      <main className="pair">
        <h1>{t("pair.number")}</h1>
        <strong className="number" role="status">
          {number}
        </strong>
        <p>{t("pair.allow")}</p>
        <div className="actions">
          <button
            onClick={() => {
              round.current++;
              setBusy(false);
              setNumber(null);
              void cancelAsking(store).then((key) => key && onPaired(key));
            }}
          >
            {t("common.cancel")}
          </button>
        </div>
      </main>
    );
  return (
    <main className="pair">
      <Logo size={72} />
      <h1>5ilence</h1>
      <p>{t("pair.what")}</p>
      {error && (
        <p className="err" role="alert">
          {t(error)}
        </p>
      )}
      <div className="actions">
        <button className="primary" disabled={busy} onClick={() => void go(false)}>
          {t(busy ? "pair.doing" : "pair.do")}
        </button>
      </div>
    </main>
  );
}
