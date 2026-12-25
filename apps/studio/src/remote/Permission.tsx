// A step of a chat that waits for a yes or no (T-327.4), on the home screen and in the chat. The core says whether it may be
// allowed from here (`computer`) and asks itself again when it is.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type PermissionReq, permissionText } from "./chatState";
import { riskTitle, t } from "./i18n";
import { errorText } from "./jobErrors";
import { NeedIcon } from "./marks";

const COMPUTER = { blocked: "step.blocked", edit: "step.edit", tool: "step.tool", folder: "step.folder", text: "step.text" } as const satisfies Record<NonNullable<PermissionReq["computer"]>, string>;

export interface PermissionCardProps {
  req: PermissionReq;
  /** The name of the chat, where it is not on the screen already. */
  from?: string;
  /** Connected. */
  on: boolean;
  /** The user lets this phone allow steps (Studio → Settings → Phone). */
  mayApprove: boolean;
  onAnswer: (decision: "allow_once" | "deny") => Promise<unknown>;
  /** Changes when the card moves on the screen. */
  moved?: string;
  children?: ReactNode;
}

/** A card that takes the place of another must not get the tap that was meant for that one. */
const SETTLE_MS = 600;

export function PermissionCard({ req, from, on, mayApprove, onAnswer, moved, children }: PermissionCardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    setSettled(false);
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [moved]);
  const say = (decision: "allow_once" | "deny") => {
    setBusy(true);
    setError("");
    // It stays off after an answer that arrived: the card goes away by itself.
    onAnswer(decision).catch((e: unknown) => alive.current && (setError(errorText(e)), setBusy(false)));
  };
  const what = permissionText(req);
  const why = req.computer ? t(COMPUTER[req.computer] ?? COMPUTER.blocked) : mayApprove ? "" : t("step.off");
  return (
    <section className="card ask" aria-label={t("step.waiting")}>
      <NeedIcon />
      <div>
        <h3>{riskTitle(req.risk?.code, req.reason) || t("step.ask", { name: req.name })}</h3>
        {from && <p className="muted small">{from}</p>}
        {what && <code className={`what${why ? " short" : ""}`}>{what}</code>}
        {req.folder && <p className="muted small">{t("step.in", { folder: req.folder })}</p>}
        {why && <p className="muted small">{why}</p>}
        <div className="actions">
          {!why && (
            <button className="primary" disabled={!on || busy || !settled} onClick={() => say("allow_once")}>
              {t("step.allow")}
            </button>
          )}
          <button disabled={!on || busy} onClick={() => say("deny")}>
            {t("step.deny")}
          </button>
          {children}
        </div>
        {error && (
          <p className="err" role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
