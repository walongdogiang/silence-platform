import { Plus, X } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { aiName, isGone, useAis } from "../ais";
import { effortOptions, type Effort } from "../effort";
import { useT } from "../i18n";
import { addReviewer, isStaleModel, markPartial, MAX_REVIEWERS, removeReviewer, setReviewer } from "../reviewers";
import type { CliId, ModelInfo, ReviewerPick } from "../types";

/** `models.list {cli}` once per AI for this component; `undefined` while loading. */
export function useModels(clis: CliId[]): Partial<Record<CliId, ModelInfo[]>> {
  const [byCli, setByCli] = useState<Partial<Record<CliId, ModelInfo[]>>>({});
  const key = [...new Set(clis)].sort().join(",");
  useEffect(() => {
    let live = true;
    for (const cli of new Set(clis)) {
      if (byCli[cli]) continue;
      void window.silence
        ?.rpc("models.list", { cli })
        .then((r) => {
          const { models = [], source } = r as { models?: ModelInfo[]; source?: string };
          const usable = models.filter((m) => m.available !== false);
          if (live) setByCli((all) => ({ ...all, [cli]: source === "fallback" ? markPartial(usable) : usable }));
        })
        .catch(() => live && setByCli((all) => ({ ...all, [cli]: [] })));
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return byCli;
}

/**
 * The reviewers of a chat, or of new chats in Settings (T-133): up to 3 rows, each an AI with one of its
 * own models (no "Default": a reviewer always names its model) and an optional effort. A new row is
 * added to the list only once its model is picked.
 */
export function ReviewersEditor(props: { value: ReviewerPick[]; onChange: (next: ReviewerPick[]) => void; /** The chat's AI: a new row starts on another one. */ writer?: CliId }) {
  const t = useT();
  const list = props.value;
  const { ais } = useAis();
  /** A reviewer always names its model, so an AI whose model cannot be picked is none. */
  const able = ais.filter((a) => a.features.model);
  const [draft, setDraft] = useState<CliId | null>(null);
  const models = useModels([...list.map((r) => r.cli), ...(draft ? [draft] : [])].filter((cli) => !isGone(cli)));
  const full = list.length >= MAX_REVIEWERS;
  const firstOther = (able.find((a) => a.id !== props.writer) ?? able[0])?.id;
  return (
    <div className="reviewers-editor">
      {list.length === 0 && !draft ? <p className="muted reviewers-none">{t("reviewers.none")}</p> : null}
      {list.map((r, i) => {
        const ms = models[r.cli];
        // A saved model the list does not have (still loading, or dropped by the AI) stays shown.
        const rows = ms?.some((m) => m.id === r.model) ? ms : [...(ms ?? []), { id: r.model, label: r.model } as ModelInfo];
        const efforts = effortOptions(r.model, ms ?? []);
        return (
          <Fragment key={`${r.cli}:${r.model}`}>
          <div className="reviewer-row">
            <span className="reviewer-ai">{aiName(r.cli)}</span>
            <select aria-label={t("reviewers.model", { ai: aiName(r.cli) })} value={r.model} onChange={(e) => props.onChange(setReviewer(list, i, { cli: r.cli, model: e.target.value }))}>
              {rows.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label || m.id}
                </option>
              ))}
            </select>
            {efforts.length ? (
              <select
                aria-label={t("reviewers.effort", { ai: aiName(r.cli) })}
                value={r.effort ?? "auto"}
                onChange={(e) => {
                  const effort = e.target.value as Effort;
                  props.onChange(setReviewer(list, i, { cli: r.cli, model: r.model, ...(effort !== "auto" ? { effort } : {}) }));
                }}
              >
                <option value="auto">{t("effort.auto")}</option>
                {efforts.map((e) => (
                  <option key={e} value={e}>
                    {t(`effort.${e}`)}
                  </option>
                ))}
              </select>
            ) : null}
            <button type="button" className="icon-btn" aria-label={t("reviewers.remove", { ai: aiName(r.cli) })} title={t("reviewers.remove", { ai: aiName(r.cli) })} onClick={() => props.onChange(removeReviewer(list, i))}>
              <X size={13} />
            </button>
          </div>
          {isGone(r.cli) ? (
            <p className="reviewer-stale" role="alert">
              {t("reviewers.gone", { ai: aiName(r.cli) })}
            </p>
          ) : isStaleModel(ms, r.model) ? (
            <p className="reviewer-stale" role="alert">
              {t("reviewers.stale", { ai: aiName(r.cli), model: r.model })}
            </p>
          ) : null}
          </Fragment>
        );
      })}
      {draft ? (
        <div className="reviewer-row reviewer-draft">
          <select aria-label={t("reviewers.ai")} value={draft} onChange={(e) => setDraft(e.target.value as CliId)}>
            {able.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            aria-label={t("reviewers.model", { ai: aiName(draft) })}
            value=""
            disabled={!models[draft]?.length}
            onChange={(e) => {
              if (!e.target.value) return;
              props.onChange(addReviewer(list, { cli: draft, model: e.target.value }));
              setDraft(null);
            }}
          >
            <option value="">{models[draft] ? (models[draft]!.length ? t("reviewers.pickModel") : t("reviewers.noModels")) : t("reviewers.loading")}</option>
            {(models[draft] ?? [])
              .filter((m) => !list.some((r) => r.cli === draft && r.model === m.id))
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label || m.id}
                </option>
              ))}
          </select>
          <button type="button" className="icon-btn" aria-label={t("reviewers.cancel")} title={t("reviewers.cancel")} onClick={() => setDraft(null)}>
            <X size={13} />
          </button>
        </div>
      ) : (
        <button type="button" className="reviewers-add" disabled={full || !firstOther} title={full ? t("reviewers.full", { n: MAX_REVIEWERS }) : undefined} onClick={() => setDraft(firstOther ?? null)}>
          <Plus size={13} />
          {t("reviewers.add")}
        </button>
      )}
    </div>
  );
}
