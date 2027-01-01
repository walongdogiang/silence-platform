import { CircleAlert, CircleCheck, CircleSlash, LoaderCircle, ThumbsDown, ThumbsUp } from "lucide-react";
import { useState } from "react";
import { aiName } from "../ais";
import { useT } from "../i18n";
import { reviewerLines, reviewerName, reviewReason, reviewTitle, type ReviewLine } from "../reviewView";
import type { ReviewItem } from "../types";

/**
 * Automatic review card (T-103.8, T-133, docs/frontend/chat.md "Review card"): who reviewed (each AI +
 * model, and how it went when there were several), each finding with its reviewer and what the agent did
 * (fixed / dropped, test red or green, test changed), "not checked" risks, Right / Wrong per finding
 * (`review.feedback`).
 */
export function ReviewCard(props: { line: ReviewLine; sessionId: string }) {
  const t = useT();
  const l = props.line;
  const busy = l.phase === "running" || l.phase === "fixing";
  const lines = reviewerLines(l, t);
  const many = lines.length > 0;
  const raws = (l.reviewers ?? []).filter((r) => r.raw);
  const icon = busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : l.phase === "skipped" || l.phase === "failed" ? <CircleSlash size={15} aria-hidden="true" /> : l.findings?.length ? <CircleAlert size={15} aria-hidden="true" /> : <CircleCheck size={15} aria-hidden="true" />;
  return (
    <section className={`review-card review-${l.phase}`} aria-label={t("review.label")} aria-busy={busy}>
      <header>
        {icon}
        <strong>{reviewTitle(l, t)}</strong>
        {l.reason ? <span className="review-meta">{reviewReason(l.reason, t)}</span> : null}
      </header>
      {many ? (
        <ul className="review-reviewers">
          {lines.map((r) => (
            <li key={r.key} className={`reviewer-${r.phase}`}>
              <b>{r.name}</b> <span className="muted">{r.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {l.fallback && l.reviewer ? <p className="review-note">{t("review.sameCli", { who: aiName(l.reviewer), why: t(`review.fallback.${l.fallback}` as never) })}</p> : null}
      {l.refused ? <p className="review-note">{t("review.refused", { n: l.refused })}</p> : null}
      {l.findings?.length ? (
        <ul className="review-findings">
          {l.findings.map((f) => (
            <Finding key={f.n} f={f} reviewId={l.id} sessionId={props.sessionId} done={l.phase === "done"} by={many && f.by ? reviewerName(f.by) : undefined} />
          ))}
        </ul>
      ) : null}
      {raws.length
        ? raws.map((r) => (
            <details key={`${r.cli}:${r.model}`} className="review-raw">
              <summary>{many ? `${t("review.raw")} · ${reviewerName(r)}` : t("review.raw")}</summary>
              <pre>{r.raw}</pre>
            </details>
          ))
        : l.raw ? (
            <details className="review-raw">
              <summary>{t("review.raw")}</summary>
              <pre>{l.raw}</pre>
            </details>
          ) : null}
    </section>
  );
}

function Finding(props: { f: ReviewItem; reviewId: string; sessionId: string; done: boolean; /** Reviewer name, when the card has several. */ by?: string }) {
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
        {props.by ? <span className="review-by">{t("review.by", { who: props.by })}</span> : null}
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
              <button type="button" className="perm-btn perm-ghost sm" onClick={() => mark("right")}>
                <ThumbsUp size={13} aria-hidden /> {t("review.right")}
              </button>
              <button type="button" className="perm-btn perm-ghost sm" onClick={() => mark("wrong")}>
                <ThumbsDown size={13} aria-hidden /> {t("review.wrong")}
              </button>
              {failed ? <span className="muted">!</span> : null}
            </>
          )}
        </div>
      ) : null}
    </li>
  );
}
