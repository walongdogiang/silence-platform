import { CircleAlert, CircleCheck, CircleSlash, LoaderCircle, ThumbsDown, ThumbsUp } from "lucide-react";
import { useState } from "react";
import { useT } from "../i18n";
import { cliName, companyOf, consentAsk, reviewReason, reviewTitle, type ReviewLine } from "../reviewView";
import type { ReviewItem } from "../types";

/**
 * Automatic review card (T-103.8, docs/frontend/chat.md "Review card"): who reviewed, each finding with
 * what the agent did (fixed / dropped, test red or green, test changed), "not checked" risks, Right /
 * Wrong per finding (`review.feedback`), and a one-time question before another company gets the code.
 */
export function ReviewCard(props: {
  line: ReviewLine;
  sessionId: string;
  /** The chat's AI (the writer). */
  cli?: string;
  consent?: Partial<Record<string, boolean>>;
  onConsent?: (cli: string, on: boolean) => void;
}) {
  const t = useT();
  const l = props.line;
  const busy = l.phase === "running" || l.phase === "fixing";
  const ask = props.onConsent ? consentAsk(l, props.cli, props.consent ?? {}) : null;
  const icon = busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : l.phase === "skipped" || l.phase === "failed" ? <CircleSlash size={15} aria-hidden="true" /> : l.findings?.length ? <CircleAlert size={15} aria-hidden="true" /> : <CircleCheck size={15} aria-hidden="true" />;
  return (
    <section className={`review-card review-${l.phase}`} aria-label={t("review.label")} aria-busy={busy}>
      <header>
        {icon}
        <strong>{reviewTitle(l, t)}</strong>
        {l.reason ? <span className="review-meta">{reviewReason(l.reason, t)}</span> : null}
      </header>
      {l.fallback && l.reviewer ? <p className="review-note">{t("review.sameCli", { who: cliName(l.reviewer), why: t(`review.fallback.${l.fallback}` as never) })}</p> : null}
      {l.findings?.length ? (
        <ul className="review-findings">
          {l.findings.map((f) => (
            <Finding key={f.n} f={f} reviewId={l.id} sessionId={props.sessionId} done={l.phase === "done"} />
          ))}
        </ul>
      ) : null}
      {l.raw ? (
        <details className="review-raw">
          <summary>{t("review.raw")}</summary>
          <pre>{l.raw}</pre>
        </details>
      ) : null}
      {ask ? (
        <div className="review-consent" role="group">
          <p>{t("review.consent", { who: cliName(ask), company: companyOf(ask) })}</p>
          <button type="button" className="primary" onClick={() => props.onConsent!(ask, true)}>
            {t("review.consent.allow")}
          </button>
          <button type="button" onClick={() => props.onConsent!(ask, false)}>
            {t("review.consent.no")}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function Finding(props: { f: ReviewItem; reviewId: string; sessionId: string; done: boolean }) {
  const t = useT();
  const f = props.f;
  const [marked, setMarked] = useState<"right" | "wrong" | null>(null);
  const [failed, setFailed] = useState(false);
  const mark = (verdict: "right" | "wrong") => {
    setFailed(false);
    window.silence
      ?.rpc("review.feedback", { session_id: props.sessionId, review_id: props.reviewId, n: f.n, verdict })
      .then(() => setMarked(verdict))
      .catch(() => setFailed(true));
  };
  const outcome = f.decision === "accepted" ? t("review.accepted") : f.decision === "rejected" ? t("review.rejected") : f.decision === "unknown" ? t("review.unknown") : null;
  const test = f.test_result === "red" ? t("review.testRed") : f.test_result === "green" ? t("review.testGreen") : null;
  return (
    <li className={`review-finding level-${f.level}${f.decision ? ` ${f.decision}` : ""}`}>
      <div className="review-finding-head">
        <span className="review-level">{t(f.level === "bug" ? "review.level.bug" : "review.level.risk")}</span>
        <code>
          {f.file}
          {f.line ? `:${f.line}` : ""}
        </code>
        {outcome ? <span className="review-outcome">{test ? `${outcome} · ${test}` : outcome}</span> : null}
      </div>
      <p>{f.scenario}</p>
      {f.reason ? <p className="review-reason">{f.reason}</p> : null}
      {f.tampered ? <p className="review-tampered">{t("review.tampered")}</p> : null}
      {f.test ? (
        <details>
          <summary>{t("review.test")}</summary>
          <pre>{f.test.code}</pre>
          <code>{f.test.command}</code>
        </details>
      ) : null}
      {props.done ? (
        <div className="review-feedback">
          {marked ? (
            <span className="muted">{t(marked === "right" ? "review.markedRight" : "review.markedWrong")}</span>
          ) : (
            <>
              <button type="button" className="icon-btn" aria-label={t("review.right")} title={t("review.right")} onClick={() => mark("right")}>
                <ThumbsUp size={13} />
              </button>
              <button type="button" className="icon-btn" aria-label={t("review.wrong")} title={t("review.wrong")} onClick={() => mark("wrong")}>
                <ThumbsDown size={13} />
              </button>
              {failed ? <span className="muted">!</span> : null}
            </>
          )}
        </div>
      ) : null}
    </li>
  );
}
