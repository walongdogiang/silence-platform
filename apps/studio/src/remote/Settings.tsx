// Settings of this phone (T-327.2). What the phone may do is chosen in Studio and only told here.
import { useEffect, useRef, useState } from "react";
import type { RemoteClient } from "./client";
import { type Look, look, onPhoneLook, setLook } from "./look";
import { NoticesCard, type NoticesState } from "./NoticesCard";

export function Settings({ client, token, notices, mayWrite, mayApprove, onUnpair }: { client: RemoteClient; token: string; notices: NoticesState; mayWrite: boolean; mayApprove: boolean; onUnpair: () => void }) {
  const [now, setNow] = useState<Look>(look);
  // The phone went over to its evening look while this is open.
  useEffect(() => onPhoneLook(() => setNow(look())), []);
  // Notices that work take one line. Decided once per visit, so that nothing moves away under the finger.
  const folded = useRef<boolean | null>(null);
  if (folded.current === null && notices.state) folded.current = notices.state === "on" && !notices.error;
  return (
    <main className="page">
      <div className="setting">
        <span id="look">Look</span>
        <div className="pick" role="group" aria-labelledby="look">
          {(["light", "dark"] as const).map((l) => (
            <button key={l} aria-pressed={now === l} onClick={() => (setLook(l), setNow(l))}>
              {l === "light" ? "Light" : "Dark"}
            </button>
          ))}
        </div>
      </div>
      {folded.current !== null && <NoticesCard client={client} token={token} notices={notices} folded={folded.current} />}
      <details className="more">
        <summary>
          <span>What this phone may do</span>
        </summary>
        <dl className="rights">
          <dt>One tap</dt>
          <dd>
            {mayWrite ? "Send messages, answer questions, stop chats and jobs." : "Stop chats and jobs. Messages to chats are off."} {mayApprove ? "Allow or deny commands." : "Deny commands; allowing them is off."}
          </dd>
          <dt>With the PIN</dt>
          <dd>Send a job's result to GitHub.</dd>
          <dt>On the computer only</dt>
          <dd>Allow a change of a file and what this phone cannot show, take a plan, skip all questions, type in the terminal.</dd>
        </dl>
        <p className="muted small">Change this in Studio: Settings, Phone.</p>
      </details>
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
        Unpair this phone…
      </button>
    );
  return (
    <section ref={card} className="card" role="alertdialog" aria-label="Unpair this phone?">
      <h3>Unpair this phone?</h3>
      <p>This removes the code from this phone. The code keeps working until you make a new one in Studio. Notices on this phone end too.</p>
      <div className="actions">
        <button
          className="danger"
          disabled={step === "leaving"}
          onClick={() => {
            setStep("leaving");
            onUnpair();
          }}
        >
          {step === "leaving" ? "Unpairing…" : "Unpair"}
        </button>
        <button disabled={step === "leaving"} onClick={() => setStep("")}>
          Cancel
        </button>
      </div>
    </section>
  );
}
