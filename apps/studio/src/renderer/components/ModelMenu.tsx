// The menu of the AI · model · effort button: AIs on the left, the models of the picked one on the right, effort and review
// under both. Spec: docs/frontend/composer.md → "Model và Effort".
import { ChevronLeft, ChevronRight, Search, Sparkles, TriangleAlert } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { aiName, useAis } from "../ais";
import { fmtTok } from "../contextUsage";
import { effortOptions, placeSubmenu, recommendedEffort, type Effort } from "../effort";
import { useT, type T } from "../i18n";
import { modelName, modelTitle, pickerRows } from "../theme/modelsPrefs";
import type { CliId, ModelInfo, ReviewerPick } from "../types";
import { MenuCheck } from "./MenuCheck";
import type { Limit } from "./QuotaRing";
import { ReviewersEditor } from "./ReviewersEditor";

/** Wait before Review opens under the pointer, and before it closes when the pointer goes elsewhere. */
const SUB_OPEN_MS = 100;
const SUB_SWITCH_MS = 300;
/** Width of the menu with two columns; under SLIM the AIs get a thinner one, under NARROW they stand above the models. */
const WIDE = 520;
const SLIM = 440;
const NARROW = 340;
const TIP_W = 220;

/** "Claude Opus 5.5" → "Opus 5.5" for the compact trigger; other names unchanged. */
export function shortModelName(name: string) {
  return name.replace(/^Claude\s+/i, "");
}

/** Hover card of a model row; "auto" describes the default of the AI (`cli`: its name). */
export function modelTip(id: string, models: ModelInfo[], t: T, cli: string) {
  if (id === "auto") return { body: t("cli.defaultTip", { cli }), kicker: cli, name: t("model.default") };
  const m = models.find((x) => x.id === id);
  if (!m) return null;
  const bits = [t("model.tipContext", { n: fmtTok(m.context_window) })];
  if (m.tools) bits.push(t("model.tipTools"));
  if (m.vision) bits.push(t("model.tipVision"));
  return { body: bits.join(" · "), kicker: m.provider_label || "Model", name: modelTitle(m) };
}

type Row = { cli?: CliId; id: string; name: string; source?: string; off?: string | true };

/** The rows of one AI: its default first, then its models. */
function rowsOf(cli: CliId | undefined, models: ModelInfo[], selected: string, t: T): Row[] {
  const { rows, dupes } = pickerRows(models, selected);
  return [
    { cli, id: "auto", name: t("model.default") },
    ...rows.map((m) => ({
      cli,
      id: m.id,
      name: shortModelName(modelName(m)),
      ...(dupes.has(m.id) && m.provider_label ? { source: m.provider_label } : {}),
      ...(m.available === false ? { off: m.unavailable_reason || (true as const) } : {}),
    })),
  ];
}

/** What typing in the search box finds: models of every AI, by the AI's name too. The chat's own AI comes first. */
export function findModels(q: string, cli: CliId | undefined, lists: { cli: CliId | undefined; name: string; models: ModelInfo[] }[], selected: string, t: T): Row[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return [...lists]
    .sort((a, b) => Number(b.cli === cli) - Number(a.cli === cli))
    .flatMap((l) =>
      rowsOf(l.cli, l.models, l.cli === cli ? selected : "auto", t).filter((r) => {
        const text = `${l.name} ${r.name} ${r.id === "auto" ? "" : r.id}`.toLowerCase();
        return words.every((w) => text.includes(w));
      }),
    );
}

/** Is a list that could hold more rows on its way? The chat's own AI (`own`) counts in a search too, or it would say "No matching models". */
export const stillLoading = (searching: boolean, own: boolean, others: (boolean | undefined)[]) => own || (searching && others.some(Boolean));

export type ModelMenuProps = {
  cli?: CliId;
  onCli?: (cli: CliId) => void;
  aiLimit?: (cli: CliId) => Limit;
  models: ModelInfo[];
  modelsLoading?: boolean;
  /** The lists of the other AIs, as far as they were asked; `onAiModels` asks for one. */
  aiModels?: Partial<Record<CliId, ModelInfo[]>>;
  aiModelsLoading?: Partial<Record<CliId, boolean>>;
  onAiModels?: (cli: CliId) => void;
  /** A model of another AI, found by searching. */
  onAiModel?: (cli: CliId, model: string) => void;
  model: string;
  onModel: (id: string) => void;
  effort?: Effort;
  onEffort?: (e: Effort) => void;
  reviewers?: ReviewerPick[];
  onReviewers?: (list: ReviewerPick[]) => void;
};

export function ModelMenu(props: ModelMenuProps & { onClose: () => void }) {
  const t = useT();
  const list = useAis();
  const { cli } = props;
  const withAis = Boolean(cli && props.onCli);
  const [q, setQ] = useState("");
  const [sub, setSub] = useState(false);
  const [subPos, setSubPos] = useState<ReturnType<typeof placeSubmenu> | null>(null);
  const [tip, setTip] = useState<{ cli?: CliId; id: string; y: number } | null>(null);
  const [why, setWhy] = useState<{ text: string; left: number; bottom: number } | null>(null);
  const [room, setRoom] = useState<{ width: number; right: number; tip: boolean }>({ width: WIDE, right: 0, tip: true });
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const reviewRowRef = useRef<HTMLButtonElement>(null);
  const subMenuRef = useRef<HTMLDivElement>(null);
  /** Hover opens and closes Review after a short wait, so the pointer can cross other rows on its way. */
  const subTimer = useRef<{ id: number; to: boolean } | null>(null);
  const subByHover = useRef(false);
  /** Reviewers being edited: only a click elsewhere or Esc closes them. */
  const subHeld = useRef(false);

  function cancelSubHover() {
    if (subTimer.current) window.clearTimeout(subTimer.current.id);
    subTimer.current = null;
  }

  function hoverSub(target: Node) {
    const to = Boolean(reviewRowRef.current?.contains(target));
    if (subHeld.current || to === sub || subMenuRef.current?.contains(target)) return cancelSubHover();
    if (subTimer.current?.to === to) return;
    cancelSubHover();
    const id = window.setTimeout(() => {
      subTimer.current = null;
      subByHover.current = true;
      setSub(to);
    }, sub ? SUB_SWITCH_MS : SUB_OPEN_MS);
    subTimer.current = { id, to };
  }

  // The chat column cuts off what goes past it: the menu hangs from the right end of its button and takes the room there is.
  useLayoutEffect(() => {
    const fit = () => {
      const menu = menuRef.current;
      if (!menu) return;
      const col = menu.closest(".chat-col")?.getBoundingClientRect() ?? { left: 0, right: window.innerWidth };
      const left = col.left + 8;
      const end = menu.parentElement!.getBoundingClientRect().right;
      const right = Math.min(end, col.right - 8);
      const width = Math.min(withAis ? WIDE : 300, right - left);
      setRoom({ width, right: end - right, tip: right - width - left >= TIP_W + 8 });
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [withAis]);

  // Review: `position: fixed` (escapes the column's clip), placed on the side of the menu that has room.
  useLayoutEffect(() => {
    if (!sub) return setSubPos(null);
    const place = () => {
      const row = reviewRowRef.current;
      const panel = subMenuRef.current;
      const menu = menuRef.current;
      if (!row || !panel || !menu) return;
      const pos = placeSubmenu(
        menu.getBoundingClientRect(),
        row.getBoundingClientRect(),
        { w: panel.offsetWidth, h: panel.offsetHeight },
        { w: window.innerWidth, h: window.innerHeight },
      );
      // No room beside the menu: it would land under the pointer, so there only a click opens it.
      if (pos.side === "over" && subByHover.current) return setSub(false);
      setSubPos(pos);
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [sub, room.width]);

  useEffect(() => {
    const id = window.setTimeout(() => searchRef.current?.focus({ preventScroll: true }), 0);
    return () => {
      window.clearTimeout(id);
      cancelSubHover();
    };
  }, []);

  // Searching looks through every AI, so the lists still missing are asked for, once each.
  const searching = Boolean(q.trim());
  const asked = useRef(new Set<CliId>());
  useEffect(() => {
    if (!searching || !withAis) return;
    for (const a of list.ais) {
      if (a.id === cli || !a.installed || props.aiModels?.[a.id]?.length || asked.current.has(a.id)) continue;
      asked.current.add(a.id);
      props.onAiModels?.(a.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching, withAis, cli, list]);

  const modelsOf = (id: CliId | undefined) => (!id || id === cli ? props.models : (props.aiModels?.[id] ?? []));
  const lists = withAis && props.onAiModel ? list.ais.filter((a) => a.installed || a.id === cli).map((a) => ({ cli: a.id as CliId | undefined, name: a.name, models: modelsOf(a.id) })) : [{ cli, name: "", models: props.models }];
  const rows = searching ? findModels(q, cli, lists, props.model, t) : rowsOf(cli, props.models, props.model, t);
  const waiting = stillLoading(searching, Boolean(props.modelsLoading) && props.models.length === 0, [...asked.current].map((id) => props.aiModelsLoading?.[id]));

  const effort = props.effort ?? "auto";
  const levels = effortOptions(props.model, props.models);
  const recommended = recommendedEffort(props.model, props.models);
  // `auto` sends nothing, so the model runs at its default: show (and check) that level.
  const shown = effort === "auto" ? recommended : effort;
  const reviewers = props.reviewers ?? [];
  const hover = tip && !sub && room.tip ? modelTip(tip.id, modelsOf(tip.cli), t, tip.cli ? aiName(tip.cli) : "") : null;
  const mine = cli ? props.aiLimit?.(cli).text : "";

  function pick(r: Row) {
    if (r.cli && r.cli !== cli) props.onAiModel?.(r.cli, r.id);
    else props.onModel(r.id);
    props.onClose();
  }

  function showWhy(e: ReactMouseEvent<HTMLElement>, text: string) {
    const menu = menuRef.current?.getBoundingClientRect();
    const icon = e.currentTarget.getBoundingClientRect();
    if (menu) setWhy({ text, left: Math.max(8, Math.min(icon.left - menu.left - 100, menu.width - 248)), bottom: menu.bottom - icon.top + 4 });
  }

  return (
    <div
      ref={menuRef}
      className={`mode-menu model-menu${withAis ? " two" : ""}${!withAis || room.width >= SLIM ? "" : room.width >= NARROW ? " slim" : " narrow"}`}
      style={{ width: room.width, right: room.right }}
      role="menu"
      onMouseOver={(e) => hoverSub(e.target as Node)}
      onMouseLeave={() => {
        setTip(null);
        cancelSubHover();
      }}
    >
      <div className="model-cols">
        {withAis ? (
          <div className="model-ais" onMouseEnter={() => setTip(null)}>
            <p className="model-head">{t("cli.head")}</p>
            <div className="model-cli" role="group" aria-label={t("cli.pick")}>
              {list.ais.map((c) => {
                const limit = props.aiLimit?.(c.id);
                const said = c.needsVerify ? t("verify.needed") : c.signedOut ? t("accounts.signedOut") : (limit?.text ?? "");
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={cli === c.id}
                    title={c.needsVerify || c.signedOut ? undefined : said ? `${c.name}: ${said}` : t("cli.tip")}
                    aria-label={c.name}
                    aria-description={said || undefined}
                    className={`model-cli-item${cli === c.id ? " active" : ""}`}
                    onClick={() => {
                      // Stay open: the models on the right become that AI's.
                      setQ("");
                      if (c.id !== cli) props.onCli?.(c.id);
                    }}
                  >
                    <span>{c.name}</span>
                    {c.needsVerify || c.signedOut ? (
                      <span className="model-cli-verify" aria-hidden="true" onMouseEnter={(e) => showWhy(e, t(c.needsVerify ? "verify.why" : "signIn.why", { ai: c.name }))} onMouseLeave={() => setWhy(null)}>
                        <TriangleAlert size={15} />
                      </span>
                    ) : limit?.short ? (
                      <small className={`usage-${limit.tone}`}>{limit.short}</small>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
        <div className="model-side">
          <label className="model-search">
            <Search size={13} />
            <input
              ref={searchRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("model.search")}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.preventDefault();
                // The keys stop here, so the menu has to be told.
                if (e.key === "Escape") props.onClose();
                e.stopPropagation();
              }}
            />
          </label>
          {withAis ? <p className="model-head">{searching ? t("cli.all") : `${aiName(cli!)}${mine ? ` · ${mine}` : ""}`}</p> : null}
          <div className="model-list">
            {rows.map((r) => {
              const on = r.cli === cli && r.id === props.model;
              const auto = r.id === "auto";
              return (
                <button
                  key={`${r.cli ?? ""} ${r.id}`}
                  type="button"
                  role="menuitem"
                  disabled={Boolean(r.off)}
                  title={typeof r.off === "string" ? r.off : undefined}
                  className={`mode-item model-row${auto ? " model-auto" : ""}${on ? " active" : ""}${r.off ? " off" : ""}`}
                  onMouseEnter={(e) => setTip({ cli: r.cli, id: r.id, y: e.currentTarget.getBoundingClientRect().top - (menuRef.current?.getBoundingClientRect().top ?? 0) })}
                  onClick={() => pick(r)}
                >
                  <span className={auto ? "model-auto-name" : undefined}>
                    {auto ? <Sparkles size={13} className="model-auto-icon" aria-hidden="true" /> : null}
                    {r.name}
                    {r.source ? <span className="model-speed"> · {r.source}</span> : null}
                  </span>
                  {searching && withAis && r.cli ? <small>{aiName(r.cli)}</small> : null}
                  {on ? <MenuCheck /> : <span />}
                </button>
              );
            })}
            {waiting ? (
              <p className="model-empty model-loading" role="status">
                {t("model.loading")}
              </p>
            ) : rows.length === 0 ? (
              <p className="model-empty">{t("model.none")}</p>
            ) : null}
          </div>
        </div>
      </div>
      {(props.onEffort && levels.length > 0) || props.onReviewers ? (
        <div className="model-foot" onMouseEnter={() => setTip(null)}>
          {props.onEffort && levels.length > 0 ? (
            <div className="effort-bar">
              <span title={t("model.effortHint")}>{t("model.effort")}</span>
              <div className="effort-seg" role="group" aria-label={t("model.effort")}>
                {levels.map((e) => (
                  <button
                    key={e}
                    type="button"
                    role="menuitemradio"
                    aria-checked={shown === e}
                    className={shown === e ? "active" : undefined}
                    title={e === "max" ? t("model.highestUsage") : e === recommended ? t("model.recommended") : undefined}
                    onClick={() => props.onEffort?.(e)}
                  >
                    {t(`effort.${e}`)}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {props.onReviewers ? (
            <button
              type="button"
              className={`mode-item model-row review-row${sub ? " open" : ""}`}
              aria-haspopup="menu"
              aria-expanded={sub}
              ref={reviewRowRef}
              onClick={() => {
                cancelSubHover();
                subByHover.current = false;
                setSub(true);
              }}
            >
              <span>{t("reviewers.row")}</span>
              <span className="review-value">{reviewers.length ? t("reviewers.count", { n: reviewers.length }) : t("reviewers.off")}</span>
              {sub && subPos?.side === "left" ? <ChevronLeft size={13} /> : <ChevronRight size={13} />}
            </button>
          ) : null}
        </div>
      ) : null}
      {hover && tip ? (
        <aside className="model-tip" style={{ top: tip.y }} role="tooltip">
          <p>{hover.body}</p>
          <div>
            <small>{hover.kicker}</small>
            <b>{hover.name}</b>
          </div>
        </aside>
      ) : null}
      {why ? (
        <aside className="model-why" style={{ left: why.left, bottom: why.bottom }} role="tooltip">
          {why.text}
        </aside>
      ) : null}
      {sub && props.onReviewers ? (
        <div
          ref={subMenuRef}
          className={`effort-menu reviewers-menu${subPos ? ` side-${subPos.side}` : ""}`}
          role="dialog"
          aria-label={t("reviewers.row")}
          onMouseDown={() => (subHeld.current = true)}
          onFocus={() => (subHeld.current = true)}
          style={subPos ? { left: subPos.left, top: subPos.top } : { visibility: "hidden", left: 0, top: 0 }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              subHeld.current = false;
              setSub(false);
              reviewRowRef.current?.focus();
            }
          }}
        >
          <p className="effort-hint">{t("reviewers.hint")}</p>
          <ReviewersEditor value={reviewers} onChange={props.onReviewers} writer={cli} />
        </div>
      ) : null}
    </div>
  );
}
