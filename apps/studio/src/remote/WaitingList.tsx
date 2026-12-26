// Messages from here that have not gone out yet (T-327.6): under the conversation, where they will stand once they have.
import { Clock, X } from "lucide-react";
import { useState } from "react";
import type { WaitingMsg } from "./chatState";
import type { RemoteClient } from "./client";
import { t } from "./i18n";
import { errorText, problemText } from "./jobErrors";

/** `running`: a turn runs that they wait for. */
export function waitingLine(m: WaitingMsg, running: boolean): string {
  if (!m.held) return t(running ? "wait.next" : "wait.slot");
  return m.held.why === "failed" && m.held.code ? t("wait.why", { why: problemText(m.held.code) }) : t(`wait.${m.held.why}`);
}

export const imagesText = (n: number): string => t(n === 1 ? "chat.images1" : "chat.images", { n });

export function WaitingList({ client, chat, on, mayWrite, running, messages, onDone }: { client: RemoteClient; chat: string; on: boolean; mayWrite: boolean; running: boolean; messages: WaitingMsg[]; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  if (!messages.length) return error ? <p className="err">{error}</p> : null;
  const act = async (method: "session.waiting_send" | "session.waiting_remove", id: string) => {
    setBusy(id);
    setError("");
    try {
      const { ok } = await client.call<{ ok: boolean }>(method, { session_id: chat, id });
      if (!ok) setError(t("wait.gone"));
    } catch (e) {
      setError(errorText(e));
    }
    await onDone();
    setBusy("");
  };
  const remove = (m: WaitingMsg, name: string) => (
    <button className={m.held ? "" : "icon"} disabled={!on || busy !== ""} onClick={() => void act("session.waiting_remove", m.id)} aria-label={t("wait.removeOne", { text: name })}>
      {m.held ? t("wait.remove") : <X size={18} aria-hidden />}
    </button>
  );
  return (
    <section className="waiting" aria-label={t("wait.title")}>
      {messages.map((m) => {
        const name = m.text || imagesText(m.images ?? 1);
        return (
          <div key={m.id} className="waits">
            <div className="bubble">
              {m.text}
              {m.images ? <span className="with-images">{imagesText(m.images)}</span> : null}
            </div>
            <div className="says">
              <p className="muted small">
                {!m.held && <Clock size={14} aria-hidden />} {waitingLine(m, running)}
              </p>
              {!m.held && remove(m, name)}
            </div>
            {m.held && (
              <div className="actions">
                {mayWrite && (
                  <button disabled={!on || busy !== ""} onClick={() => void act("session.waiting_send", m.id)}>
                    {t("wait.send")}
                  </button>
                )}
                {remove(m, name)}
              </div>
            )}
          </div>
        );
      })}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
