import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import { AUTO_REVIEWS, RESPONSE_STYLES, TRANSCRIPT_VIEWS, type Prefs } from "../../prefs";
import { cliName } from "../../reviewView";
import type { ReviewStats } from "../../types";
import { Segmented, SettingRow, Switch } from "./SettingRow";

/** Settings → Chat: how agent turns are shown and how chats get their names. */
export function ChatSection(props: { prefs: Prefs; onPrefs: (next: Prefs) => void }) {
  const t = useT();
  const p = props.prefs;
  const set = (patch: Partial<Prefs>) => props.onPrefs({ ...p, ...patch });
  return (
    <>
      <SettingRow id="chat-view" label={t("chat.view")} desc={t("chat.view.desc")}>
        <Segmented
          label={t("chat.view")}
          value={p.transcript}
          onChange={(transcript) => set({ transcript })}
          options={TRANSCRIPT_VIEWS.map((v) => ({ id: v, label: t(`chat.view.${v}`) }))}
        />
      </SettingRow>
      <SettingRow id="chat-style" label={t("chat.style")} desc={t("chat.style.desc")}>
        <Segmented
          label={t("chat.style")}
          value={p.responseStyle}
          onChange={(responseStyle) => set({ responseStyle })}
          options={RESPONSE_STYLES.map((v) => ({ id: v, label: t(`chat.style.${v}`) }))}
        />
      </SettingRow>
      <SettingRow id="chat-title" label={t("chat.autoTitle")} desc={t("chat.autoTitle.desc")} badge={t("set.costBadge")}>
        <Switch label={t("chat.autoTitle")} checked={p.autoTitle} onChange={(autoTitle) => set({ autoTitle })} />
      </SettingRow>
      <SettingRow id="chat-review" label={t("chat.review")} desc={t("chat.review.desc")} badge={t("set.costBadge")}>
        <Segmented label={t("chat.review")} value={p.autoReview} onChange={(autoReview) => set({ autoReview })} options={AUTO_REVIEWS.map((v) => ({ id: v, label: t(`chat.review.${v}`) }))} />
      </SettingRow>
      <SettingRow id="chat-review-consent" label={t("chat.review.consent")} desc={t("chat.review.consent.desc")}>
        <Switch
          label={t("chat.review.consent")}
          checked={p.reviewConsent.codex === true && p.reviewConsent.claude === true}
          onChange={(on) => set({ reviewConsent: { ...p.reviewConsent, claude: on, codex: on } })}
        />
      </SettingRow>
      <SettingRow id="chat-review-stats" label={t("chat.review.stats")} desc={t("chat.review.stats.desc")} wide>
        <ReviewStatsView />
      </SettingRow>
    </>
  );
}

/** Totals from `review.stats` (TS core); nothing when the core is off. */
function ReviewStatsView() {
  const t = useT();
  const [s, setS] = useState<ReviewStats | null>(null);
  useEffect(() => {
    let live = true;
    void window.silence
      ?.rpc("review.stats", {})
      .then((r) => live && setS(r as ReviewStats))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (!s) return null;
  if (!s.reviews && !s.failed) return <p className="muted">{t("chat.review.stats.none")}</p>;
  return (
    <div className="review-stats">
      <p>{t("chat.review.stats.total", { reviews: s.reviews, failed: s.failed, findings: s.findings, accepted: s.accepted, rejected: s.rejected, tampered: s.tampered, right: s.marked_right, wrong: s.marked_wrong })}</p>
      <ul>
        {Object.entries(s.by_direction).map(([dir, d]) => {
          const [writer, reviewer] = dir.split("→");
          return <li key={dir}>{t("chat.review.stats.line", { writer: cliName(writer), reviewer: cliName(reviewer), reviews: d.reviews, findings: d.findings, accepted: d.accepted, wrong: d.marked_wrong })}</li>;
        })}
      </ul>
    </div>
  );
}
