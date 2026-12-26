import { Smartphone } from "lucide-react";
import { useState } from "react";
import { type MsgKey, useT } from "../i18n";
import type { WaitingMessage } from "../types";

const HELD = { stopped: "waiting.stopped", failed: "waiting.failed", plan: "waiting.plan", closed: "waiting.closed", off: "waiting.off" } as const satisfies Record<NonNullable<WaitingMessage["held"]>["why"], MsgKey>;

/**
 * Above the message box: what the phone sent to this chat and has not gone out yet (T-327.6). It goes by itself when the turn is over;
 * one that was held needs a click. `running`: a turn runs that they wait for.
 */
export function WaitingMessages(props: { messages: WaitingMessage[]; running: boolean; onSend: (id: string) => Promise<unknown>; onRemove: (id: string) => Promise<unknown> }) {
  const t = useT();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const act = (id: string, call: (id: string) => Promise<unknown>) => {
    setBusy(id);
    setError("");
    void call(id)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(""));
  };
  return (
    <section className="phone-waiting" aria-label={t("waiting.title")}>
      {props.messages.map((m) => (
        <div key={m.id} className="quota-bar">
          <Smartphone size={14} strokeWidth={1.75} aria-hidden />
          <span className="quota-bar-text">
            <span className="phone-waiting-said">
              {m.text} {m.images ? t("remote.promptImages", { n: m.images }) : ""}
            </span>
            <span>{t(m.held ? HELD[m.held.why] : props.running ? "waiting.next" : "waiting.slot")}</span>
          </span>
          <span className="quota-bar-actions">
            {m.held ? (
              <button type="button" className="ghost" disabled={busy !== ""} onClick={() => act(m.id, props.onSend)}>
                {t("waiting.send")}
              </button>
            ) : null}
            <button type="button" className="ghost" disabled={busy !== ""} onClick={() => act(m.id, props.onRemove)}>
              {t("waiting.remove")}
            </button>
          </span>
        </div>
      ))}
      {error ? (
        <p role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
