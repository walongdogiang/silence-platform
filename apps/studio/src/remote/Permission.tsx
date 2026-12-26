// A step of a chat that waits for a yes or no (T-327.4), on the home screen and in the chat. The core says whether it may be
// allowed from here (`computer`) and asks itself again when it is.
import { Maximize2 } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Counts, FullScreen, isLong, PatchStart, wholePatch } from "./Changes";
import { type PermissionReq, permissionText } from "./chatState";
import { riskTitle, t } from "./i18n";
import { errorText } from "./jobErrors";
import { NeedIcon } from "./marks";

const COMPUTER = { blocked: "step.blocked", edit: "step.edit", tool: "step.tool", folder: "step.folder", text: "step.text", runs: "step.runs", secret: "step.secret", long: "step.long", hidden: "step.hidden" } as const satisfies Record<NonNullable<PermissionReq["computer"]>, string>;

export interface PermissionCardProps {
  req: PermissionReq;
  /** The name of the chat, where it is not on the screen already. */
  from?: string;
  /** Connected. */
  on: boolean;
  /** The user lets this phone allow steps (Studio → Settings → Phone). */
  mayApprove: boolean;
  /** `shown`: it changes a file, and the whole change was on the screen (T-327.7). */
  onAnswer: (decision: "allow_once" | "deny", shown?: true) => Promise<unknown>;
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
  const [full, setFull] = useState(false);
  const { change } = req;
  const patch = useMemo(() => (change?.patch ? wholePatch(change.patch, { added: change.added, removed: change.removed }) : null), [change?.patch]);
  const say = (decision: "allow_once" | "deny") => {
    setBusy(true);
    setError("");
    // It stays off after an answer that arrived: the card goes away by itself.
    onAnswer(decision, change && decision === "allow_once" ? true : undefined).catch((e: unknown) => alive.current && (setError(errorText(e)), setBusy(false)));
  };
  const what = permissionText(req);
  // A change that does not add up is not shown, and so not allowed.
  const why = req.computer ? t(COMPUTER[req.computer] ?? COMPUTER.blocked) : change && !patch ? t("step.edit") : mayApprove ? "" : t("step.off");
  const long = patch !== null && isLong(patch);
  const deny = (
    <button disabled={!on || busy} onClick={() => say("deny")}>
      {t("step.deny")}
    </button>
  );
  const problem = error && (
    <p className="err" role="alert">
      {error}
    </p>
  );
  return (
    <section className="card ask" aria-label={t("step.waiting")}>
      <NeedIcon />
      <div>
        <h3>{riskTitle(req.risk?.code, req.reason) || t("step.ask", { name: req.name })}</h3>
        {from && <p className="muted small">{from}</p>}
        {what && <code className={`what${why ? " short" : ""}`}>{what}</code>}
        {req.folder && <p className="muted small">{t("step.in", { folder: req.folder })}</p>}
        {change && (
          <p className="small">
            {change.kind !== "modified" && `${t(`step.${change.kind}`)} · `}
            <Counts added={change.added} removed={change.removed} />
          </p>
        )}
        {patch && (
          <div className="patch">
            <PatchStart patch={patch} />
          </div>
        )}
        {why && <p className="muted small">{why}</p>}
        <div className="actions">
          {long ? (
            <button className={why ? "" : "primary"} onClick={() => setFull(true)}>
              <Maximize2 size={16} aria-hidden /> {t(why ? "edits.full" : "step.all")}
            </button>
          ) : (
            !why && <Allow key={moved} off={!on || busy} onAllow={() => say("allow_once")} />
          )}
          {deny}
          {children}
        </div>
        {!full && problem}
      </div>
      {full && patch && (
        <FullScreen path={what} patch={patch} all onClose={() => setFull(false)}>
          <div className="actions">
            {!why && <Allow off={!on || busy} onAllow={() => say("allow_once")} />}
            {deny}
          </div>
          {problem}
        </FullScreen>
      )}
    </section>
  );
}

/** Off for a moment when it comes on the screen. */
function Allow({ off, onAllow }: { off: boolean; onAllow: () => void }) {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <button className="primary" disabled={off || !settled} onClick={onAllow}>
      {t("step.allow")}
    </button>
  );
}
