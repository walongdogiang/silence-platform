import { History, X } from "lucide-react";
import { useState } from "react";
import { aiName } from "../ais";
import { cacheNotice, plainModel, useCacheNow } from "../cacheNotice";
import { fmtTok } from "../contextUsage";
import { useT } from "../i18n";
import { modelName } from "../theme/modelsPrefs";
import type { CacheState, CliId, ModelInfo } from "../types";

/** What the user closed, for as long as the app runs: a notice comes back only after another answer in that chat. */
const closed = new Set<string>();

/** Above the message box when the next message makes the AI read a long chat again (T-387). Says it only: sending works as always. */
export function CacheBar(props: { chat: string; cli: CliId; cache?: CacheState; model: string; models: ModelInfo[]; onModel: (id: string) => void; onSummarize?: () => void }) {
  const t = useT();
  const [, redraw] = useState(0);
  const { cache } = props;
  const now = useCacheNow(cache);
  const notice = cacheNotice(cache, props.model, now, props.models.find((m) => m.is_default)?.id);
  const key = `${props.chat} ${notice?.why} ${cache?.at}`;
  if (!cache || !notice || closed.has(key)) return null;
  const before = cache.model ? props.models.find((m) => plainModel(m.id) === cache.model)?.id : "auto";
  return (
    <div className="quota-bar" role="status">
      <History size={14} aria-hidden />
      <span className="quota-bar-text">{t(`cache.${notice.why}`, { n: fmtTok(notice.tokens), ai: aiName(props.cli) })}</span>
      <span className="quota-bar-actions">
        {notice.why === "model" && before ? (
          <button type="button" className="ghost" onClick={() => props.onModel(before)}>
            {before === "auto" ? t("composer.useAuto") : t("cache.back", { model: modelName(props.models.find((m) => m.id === before)!) })}
          </button>
        ) : null}
        {notice.why === "expired" && props.onSummarize ? (
          <button type="button" className="ghost" onClick={props.onSummarize}>
            {t("cache.summarize")}
          </button>
        ) : null}
        <button type="button" className="ghost icon" aria-label={t("cache.hide")} title={t("cache.hide")} onClick={() => redraw((n) => (closed.add(key), n + 1))}>
          <X size={12} />
        </button>
      </span>
    </div>
  );
}
