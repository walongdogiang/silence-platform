// Settings of this phone (T-327.2). What the phone may do is chosen in Studio and only told here.
import { useEffect, useRef, useState } from "react";
import type { RemoteClient } from "./client";
import { type Lang, LANGS, setLang, t, useLang } from "./i18n";
import { type Look, look, onPhoneLook, setLook } from "./look";
import { NoticesCard, type NoticesState } from "./NoticesCard";
import { phoneFacts, tellWorker } from "./notices";

export function Settings({ client, notices, mayWrite, mayApprove, onUnpair }: { client: RemoteClient; notices: NoticesState; mayWrite: boolean; mayApprove: boolean; onUnpair: () => void }) {
  const [now, setNow] = useState<Look>(look);
  const spoken = useLang();
  // The phone went over to its evening look while this is open.
  useEffect(() => onPhoneLook(() => setNow(look())), []);
  // Notices that work take one line. Decided once per visit, so that nothing moves away under the finger.
  const folded = useRef<boolean | null>(null);
  if (folded.current === null && notices.state) folded.current = notices.state === "on" && !notices.error;
  return (
    <main className="page">
      <div className="setting">
        <span id="look">{t("set.look")}</span>
        <div className="pick" role="group" aria-labelledby="look">
          {(["light", "dark"] as const).map((l) => (
            <button key={l} aria-pressed={now === l} onClick={() => (setLook(l), setNow(l))}>
              {t(l === "light" ? "set.light" : "set.dark")}
            </button>
          ))}
        </div>
      </div>
      <div className="setting">
        <span id="lang">{t("set.lang")}</span>
        <div className="pick" role="group" aria-labelledby="lang">
          {(Object.keys(LANGS) as Lang[]).map((l) => (
            <button key={l} lang={l} aria-pressed={spoken === l} onClick={() => (setLang(l), void tellWorker())}>
              {LANGS[l]}
            </button>
          ))}
        </div>
      </div>
      {folded.current !== null && <NoticesCard client={client} notices={notices} folded={folded.current} />}
      <details className="more">
        <summary>
          <span>{t("set.rights")}</span>
        </summary>
        <dl className="rights">
          <dt>{t("set.tap")}</dt>
          <dd>
            {t(mayWrite ? "set.write" : "set.writeOff")} {t(mayApprove ? "set.approve" : "set.approveOff")}
          </dd>
          <dt>{t("set.pin")}</dt>
          <dd>{t("set.pinWhat")}</dd>
          <dt>{t("set.computer")}</dt>
          <dd>{t("set.computerWhat")}</dd>
        </dl>
        <p className="muted small">{t("set.where")}</p>
      </details>
      {phoneFacts().ios && (
        <details className="more">
          <summary>
            <span>{t("set.vpn")}</span>
          </summary>
          <p>{t("set.vpnHow")}</p>
        </details>
      )}
      <Unpair onUnpair={onUnpair} />
    </main>
  );
}

function Unpair({ onUnpair }: { onUnpair: () => void }) {
  const [step, setStep] = useState<"" | "sure" | "leaving">("");
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (step === "sure") card.current?.scrollIntoView({ block: "nearest" });
  }, [step]);
  if (!step)
    return (
      <button className="link danger" onClick={() => setStep("sure")}>
        {t("unpair.open")}
      </button>
    );
  return (
    <section ref={card} className="card" role="alertdialog" aria-label={t("unpair.title")}>
      <h3>{t("unpair.title")}</h3>
      <p>{t("unpair.body")}</p>
      <div className="actions">
        <button
          className="danger"
          disabled={step === "leaving"}
          onClick={() => {
            setStep("leaving");
            onUnpair();
          }}
        >
          {t(step === "leaving" ? "unpair.doing" : "unpair.do")}
        </button>
        <button disabled={step === "leaving"} onClick={() => setStep("")}>
          {t("common.cancel")}
        </button>
      </div>
    </section>
  );
}
