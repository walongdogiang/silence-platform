import { useEffect, useState } from "react";
import { normalizeEffort, effortOptions, type Effort } from "../../effort";
import type { ChatPick } from "../../chatPick";
import { useT } from "../../i18n";
import { AUTO_REVIEWS, RESPONSE_STYLES, TRANSCRIPT_VIEWS, type Prefs } from "../../prefs";
import { cliName } from "../../reviewView";
import type { CliId, ModelInfo, ReviewStats } from "../../types";
import { CLIS } from "../Composer";
import { Segmented, SettingRow, Switch } from "./SettingRow";

/** Settings → Chat: how agent turns are shown and how chats get their names. */
export function ChatSection(props: { prefs: Prefs; onPrefs: (next: Prefs) => void }) {
  const t = useT();
  const p = props.prefs;
  const set = (patch: Partial<Prefs>) => props.onPrefs({ ...p, ...patch });
  return (
    <>
      <SettingRow id="chat-new-pick" label={t("chat.newPick")} desc={t("chat.newPick.desc")} wide>
        <NewChatPick value={p.newChatPick} onChange={(newChatPick) => set({ newChatPick })} />
      </SettingRow>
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

/**
 * Settings → Chat → "Default for new chats" (T-132): AI, then that AI's models (`models.list {cli}`)
 * and thinking levels. Changing the AI starts on its own default model.
 */
export function NewChatPick(props: { value: ChatPick; onChange: (next: ChatPick) => void; models?: ModelInfo[] }) {
  const t = useT();
  const v = props.value;
  const [loaded, setLoaded] = useState<ModelInfo[]>([]);
  useEffect(() => {
    if (props.models) return;
    let live = true;
    setLoaded([]);
    void window.silence
      ?.rpc("models.list", { cli: v.cli })
      .then((r) => live && setLoaded((r as { models?: ModelInfo[] }).models ?? []))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [v.cli, props.models]);
  const models = props.models ?? loaded;
  const aiName = CLIS.find((c) => c.id === v.cli)?.name ?? v.cli;
  const options = effortOptions(v.model, models);
  const efforts = v.effort === "auto" || options.includes(v.effort) ? options : [...options, v.effort];
  // A saved model the list does not have yet (still loading, or dropped) stays selectable.
  const rows = models.some((m) => m.id === v.model) || v.model === "auto" ? models : [...models, { id: v.model, label: v.model } as ModelInfo];
  return (
    <span className="field new-pick">
      <Segmented
        label={t("chat.newPick.ai")}
        value={v.cli}
        onChange={(cli: CliId) => props.onChange(cli === v.cli ? v : { cli, model: "auto", effort: "auto" })}
        options={CLIS.map((c) => ({ id: c.id, label: c.name }))}
      />
      <select aria-label={t("chat.newPick.model")} value={v.model} onChange={(e) => props.onChange({ ...v, model: e.target.value, effort: normalizeEffort(v.effort, e.target.value, models) })}>
        <option value="auto">{v.cli === "claude" ? t("model.default") : t("cli.defaultModel", { cli: aiName })}</option>
        {rows.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label || m.id}
          </option>
        ))}
      </select>
      <select aria-label={t("chat.newPick.effort")} value={v.effort} onChange={(e) => props.onChange({ ...v, effort: e.target.value as Effort })}>
        <option value="auto">{t("effort.auto")}</option>
        {efforts.map((e) => (
          <option key={e} value={e}>
            {t(`effort.${e}`)}
          </option>
        ))}
      </select>
    </span>
  );
}
