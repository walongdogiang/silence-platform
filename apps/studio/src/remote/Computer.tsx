// The computer at the top of the home screen (T-327.6): whether it is connected, how much goes on there, and one button that ends all of it.
import { Square } from "lucide-react";
import { useState } from "react";
import type { ConnState, RemoteClient } from "./client";
import { t } from "./i18n";
import { errorText } from "./jobErrors";
import { Sheet } from "./Sheet";

/** `core.stop_all` (`StopAllResult` of `packages/protocol`). */
export interface StopAll {
  chats: { stopped: number; failed: string[] };
  job: "none" | "stopped" | "failed";
  held: number;
}

/** What came of it, in one or two sentences. `name`: of a chat. */
export function stopAllText(r: StopAll, name: (id: string) => string): string {
  const left = [...r.chats.failed.map(name), ...(r.job === "failed" ? [t("all.job")] : [])];
  const any = r.chats.stopped > 0 || r.job === "stopped" || r.held > 0;
  return [
    left.length ? t("all.failed", { names: left.join(", ") }) : t(any ? "all.stopped" : "all.nothing"),
    ...(r.held ? [t(r.held === 1 ? "all.held1" : "all.held", { n: r.held })] : []),
  ].join(" ");
}

export function Computer({ client, conn, wait, run, name, onStopped }: { client: RemoteClient; conn: ConnState; wait: number; run: number; name: (id: string) => string; onStopped: () => void }) {
  const on = conn === "open";
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"" | "sure" | "stopping">("");
  const [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);
  const stop = async () => {
    setStep("stopping");
    try {
      const r = await client.call<StopAll>("core.stop_all");
      setSaid({ text: stopAllText(r, name), bad: r.chats.failed.length > 0 || r.job === "failed" });
    } catch (e) {
      setSaid({ text: errorText(e), bad: true });
    }
    setStep("");
    onStopped();
  };
  return (
    <>
      <button
        className={`laptop ${conn}`}
        aria-haspopup="dialog"
        onClick={() => {
          setSaid(null);
          setStep((s) => (s === "stopping" ? s : ""));
          setOpen(true);
        }}
      >
        <span className="led" role="img" aria-label={t(`conn.${conn}`)} />
        {t(on ? "conn.computer" : "conn.offline")}
      </button>
      {open && (
        <Sheet title={t(on ? "all.on" : "all.off")} onClose={() => setOpen(false)}>
          {step === "sure" ? <p>{t("all.sure")}</p> : <p className="muted">{t("all.now", { wait, run })}</p>}
          {said && (
            <p className={said.bad ? "err" : ""} role="status">
              {said.text}
            </p>
          )}
          <div className="actions">
            <button className="with-icon" disabled={!on || step === "stopping"} onClick={() => (step === "sure" ? void stop() : (setSaid(null), setStep("sure")))}>
              <Square className="c-stop" size={14} fill="currentColor" aria-hidden />
              {t(step === "stopping" ? "stopping" : "all.stop")}
            </button>
            {step === "sure" && <button onClick={() => setStep("")}>{t("cancel")}</button>}
          </div>
        </Sheet>
      )}
    </>
  );
}
