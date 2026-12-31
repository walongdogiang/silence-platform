import { useEffect, useRef, useState } from "react";
import { aiName, isGone, useAis } from "../../ais";
import { usualPick, type ChatPick } from "../../chatPick";
import { effortOptions, normalizeEffort, type Effort } from "../../effort";
import { useT } from "../../i18n";
import { AUTO_REVIEWS, type Prefs } from "../../prefs";
import { isStaleModel } from "../../reviewers";
import type { CliId, ModelInfo, ReviewStats, RoleId, RoleListResult, RolePick } from "../../types";
import { ReviewersEditor, useModels } from "../ReviewersEditor";
import { Segmented, SettingRow, Switch } from "./SettingRow";

const say = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Settings → AI roles (T-413): which AI writes, reviews and looks things up. The first two are Studio's; the others the core keeps. */
export function RolesSection(props: { prefs: Prefs; onPrefs: (next: Prefs) => void }) {
  const t = useT();
  const p = props.prefs;
  const set = (patch: Partial<Prefs>) => props.onPrefs({ ...p, ...patch });
  const { table, error, save } = useRoles();
  const row = (role: RoleId) => <RolePicker role={role} pick={table?.roles[role]} ready={!!table} onChange={(pick) => save(role, pick)} />;
  return (
    <>
      <p className="set-row-desc">{t("roles.intro")}</p>
      {error ? <p className="set-row-desc accounts-error" role="alert">{t(error.saving ? "roles.saveFailed" : "roles.loadFailed", { why: error.why })}</p> : null}
      {table?.broken ? <p className="set-row-desc accounts-error" role="alert">{t("roles.broken")}</p> : null}
      <SettingRow id="chat-new-pick" label={t("chat.newPick")} desc={t("chat.newPick.desc")} wide>
        <NewChatPick value={p.newChatPick} onChange={(newChatPick) => set({ newChatPick })} />
      </SettingRow>
      <SettingRow id="chat-new-reviewers" label={t("chat.newReviewers")} desc={t("chat.newReviewers.desc")} badge={t("set.costBadge")} wide>
        <ReviewersEditor value={p.newChatReviewers} onChange={(newChatReviewers) => set({ newChatReviewers })} writer={p.newChatPick.cli} />
      </SettingRow>
      <SettingRow id="chat-review" label={t("chat.review")} desc={t("chat.review.desc")}>
        <Segmented label={t("chat.review")} value={p.autoReview} onChange={(autoReview) => set({ autoReview })} options={AUTO_REVIEWS.map((v) => ({ id: v, label: t(`chat.review.${v}`) }))} />
      </SettingRow>
      <SettingRow id="role-review" label={t("roles.review")} desc={t("roles.review.desc")} wide>
        {row("review")}
      </SettingRow>
      <SettingRow id="role-research" label={t("roles.research")} desc={t("roles.research.desc")} wide>
        {row("research")}
      </SettingRow>
      {table?.roles.research ? <AutoResearch pick={table.roles.research} onChange={(pick) => save("research", pick)} /> : null}
      <SettingRow id="chat-review-stats" label={t("chat.review.stats")} desc={t("chat.review.stats.desc")} wide>
        <ReviewStatsView />
      </SettingRow>
    </>
  );
}

/** Whether the AI of a chat may use the one for research by itself (T-414). Only with an AI picked: that is who gets the code. */
export function AutoResearch(props: { pick: RolePick; onChange: (pick: RolePick) => void }) {
  const t = useT();
  return (
    <SettingRow id="role-research-auto" label={t("roles.auto")} desc={t("roles.auto.desc", { ai: aiName(props.pick.cli) })}>
      <Switch label={t("roles.auto")} checked={props.pick.auto === true} onChange={(auto) => props.onChange({ ...props.pick, auto })} />
    </SettingRow>
  );
}

/** The core's table. A choice shows at once; one that could not be saved goes back to what the core has. */
function useRoles() {
  const [table, setTable] = useState<RoleListResult | null>(null);
  const [error, setError] = useState<{ why: string; saving?: true } | null>(null);
  /** Only the answer to the last call counts: an earlier one does not know the later choice. */
  const last = useRef(0);
  const call = async (method: "role.list" | "role.set", params: Record<string, unknown>) => {
    const n = ++last.current;
    try {
      const r = (await window.silence?.rpc(method, params)) as RoleListResult;
      if (n === last.current && r) setTable(r);
      return true;
    } catch (e) {
      if (n === last.current) setError({ why: say(e), ...(method === "role.set" ? { saving: true as const } : {}) });
      return n !== last.current;
    }
  };
  useEffect(() => {
    void call("role.list", {});
    return () => void (last.current = Infinity);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const save = async (role: RoleId, pick: RolePick | null) => {
    setError(null);
    setTable((now) => {
      const { [role]: _old, ...rest } = now?.roles ?? {};
      return { ...now, roles: pick ? { ...rest, [role]: pick } : rest };
    });
    if (!(await call("role.set", { role, pick }))) await call("role.list", {});
  };
  return { table, error, save };
}

/** The row of the picker for a model as the core keeps it: `opus` is `claude-opus@cli` there (core: `studioId`; back: main `toCoreModel`). */
export function pickerId(model: string, list: ReadonlyArray<{ id: string }>): string {
  const old = `claude-${model}@cli`;
  return !list.some((m) => m.id === model) && list.some((m) => m.id === old) ? old : model;
}

/** AI, model and thinking level of one role. No pick: the chat's own AI, with the chat's model. */
export function RolePicker(props: { role: RoleId; pick?: RolePick; ready: boolean; onChange: (pick: RolePick | null) => void }) {
  const t = useT();
  const { ais } = useAis();
  const saved = props.pick;
  const what = t(`roles.${props.role}`);
  const gone = !!saved && isGone(saved.cli);
  const able = !!saved && !!ais.find((a) => a.id === saved.cli)?.features.model;
  const models = useModels(able ? [saved.cli] : [])[saved?.cli ?? ""];
  const list = models ?? [];
  const pick = saved?.model ? { ...saved, model: pickerId(saved.model, list) } : saved;
  // A saved model or level that is not offered (still loading, or dropped by the AI) stays shown.
  const rows = !pick?.model || list.some((m) => m.id === pick.model) ? list : [...list, { id: pick.model, label: pick.model } as ModelInfo];
  const offered = models ? effortOptions(pick?.model ?? "auto", list) : [];
  const efforts = !pick?.effort || offered.includes(pick.effort) ? offered : [...offered, pick.effort];
  const change = (cli: CliId, model: string, effort: Effort) => props.onChange({ cli, ...(model !== "auto" ? { model } : {}), ...(effort !== "auto" ? { effort } : {}), ...(saved?.auto && saved.cli === cli ? { auto: true } : {}) });
  if (!props.ready) return <p className="muted">{t("roles.loading")}</p>;
  return (
    <>
      <span className="field new-pick">
        <select aria-label={`${what}: ${t("roles.ai")}`} value={pick?.cli ?? ""} onChange={(e) => (e.target.value ? change(e.target.value, "auto", "auto") : props.onChange(null))}>
          <option value="">{t("roles.same")}</option>
          {gone ? <option value={saved.cli}>{aiName(saved.cli)}</option> : null}
          {ais.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        {pick && able ? (
          <select aria-label={`${what}: ${t("chat.newPick.model")}`} value={pick.model ?? "auto"} onChange={(e) => change(pick.cli, e.target.value, normalizeEffort(pick.effort ?? "auto", e.target.value, list))}>
            <option value="auto">{t("model.default")}</option>
            {rows.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label || m.id}
              </option>
            ))}
          </select>
        ) : null}
        {pick && able && efforts.length ? (
          <select aria-label={`${what}: ${t("chat.newPick.effort")}`} value={pick.effort ?? "auto"} onChange={(e) => change(pick.cli, pick.model ?? "auto", e.target.value as Effort)}>
            <option value="auto">{t("effort.auto")}</option>
            {efforts.map((e) => (
              <option key={e} value={e}>
                {t(`effort.${e}`)}
              </option>
            ))}
          </select>
        ) : null}
      </span>
      {gone ? (
        <p className="reviewer-stale" role="alert">{t("roles.gone", { ai: aiName(saved.cli) })}</p>
      ) : pick?.model && isStaleModel(models, pick.model) ? (
        <p className="reviewer-stale" role="alert">{t("roles.stale", { ai: aiName(pick.cli), model: pick.model })}</p>
      ) : null}
      {pick && !gone ? <p className="set-row-desc">{t("roles.sends", { ai: aiName(pick.cli) })}</p> : null}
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
          return <li key={dir}>{t("chat.review.stats.line", { writer: aiName(writer), reviewer: aiName(reviewer), reviews: d.reviews, findings: d.findings, accepted: d.accepted, wrong: d.marked_wrong })}</li>;
        })}
      </ul>
    </div>
  );
}

/**
 * "Writes the code": what a new chat starts on (T-132): AI, then that AI's models (`models.list {cli}`)
 * and thinking levels. Changing the AI starts on its own default model.
 */
export function NewChatPick(props: { value: ChatPick; onChange: (next: ChatPick) => void; models?: ModelInfo[] }) {
  const t = useT();
  const { ais } = useAis();
  const v = usualPick(props.value);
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
        options={ais.map((c) => ({ id: c.id, label: c.name }))}
      />
      <select aria-label={t("chat.newPick.model")} value={v.model} onChange={(e) => props.onChange({ ...v, model: e.target.value, effort: normalizeEffort(v.effort, e.target.value, models) })}>
        <option value="auto">{t("model.default")}</option>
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
