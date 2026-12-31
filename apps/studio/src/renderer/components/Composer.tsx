import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Infinity as InfinityIcon,
  List,
  Minus,
  Plus,
  Search,
  Sparkles,
  Square,
  TriangleAlert,
  MessageCircle,
  X,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type ReactNode,
} from "react";
import { UsageRing } from "./UsageRing";
import { modelName, modelTitle, pickerRows } from "../theme/modelsPrefs";
import { MODE_LABEL, looksLikeEditRequest, type SessionMode } from "../modes";
import type { CliId, ContextUsage, ModelInfo, ReviewerPick } from "../types";
import { ReviewersEditor } from "./ReviewersEditor";
import { contextLevel, contextPct, contextTip, fmtTok } from "../contextUsage";
import { ContextPanel } from "./ContextPanel";
import { fitMenu } from "../fitMenu";
import { mentionImage, withoutImage } from "../imageNumbers";
import { IMAGE_TYPES, dragHasImage, imageFilesFrom, imagesFromFiles, tooMuch } from "../pastedImages";
import { DraftImages } from "./ImageRow";
import { ImageLightbox, type LightboxState } from "./ImageLightbox";
import { AUTO_SLOTS, fmtUsd, type SlotSpend } from "../autoConfig";
import { aiCan, aiName, useAis, whyNotSend } from "../ais";
import { useT, type T } from "../i18n";
import {
  effortOptions,
  placeSubmenu,
  recommendedEffort,
  type Effort,
} from "../effort";

export type { SessionMode };

/** Work modes. */
const MODES = [
  { id: "Ask", title: "Ask", mode: "ask", desc: "mode.askDesc", note: "mode.askNote", Icon: MessageCircle },
  { id: "Agent", title: "Agent", mode: "agent", desc: "mode.agentDesc", note: "mode.agentNote", Icon: InfinityIcon },
  { id: "Plan", title: "Plan", mode: "plan", desc: "mode.planDesc", note: "mode.planNote", Icon: List },
] as const;

/** "Claude Opus 5.5" → "Opus 5.5" for the compact trigger; other names unchanged. */
export function shortModelName(name: string) {
  return name.replace(/^Claude\s+/i, "");
}

const modeLabel = (mode: SessionMode) => MODES.find((m) => m.mode === mode)?.id ?? "Agent";

/** Hover card of a model row; "auto" describes the default of the chat's AI (`cli`: its name). */
export function modelTip(id: string, models: ModelInfo[], t: T, cli: string) {
  if (id === "auto") return { body: t("cli.defaultTip", { cli }), kicker: cli, name: t("model.default") };
  const m = models.find((x) => x.id === id);
  if (!m) return null;
  const bits = [t("model.tipContext", { n: fmtTok(m.context_window) })];
  if (m.tools) bits.push(t("model.tipTools"));
  if (m.vision) bits.push(t("model.tipVision"));
  return { body: bits.join(" · "), kicker: m.provider_label || "Model", name: modelTitle(m) };
}

/** Wait before a hovered row opens its submenu, and before leaving it closes or switches one. */
const SUB_OPEN_MS = 100;
const SUB_SWITCH_MS = 300;

export function Composer(props: {
  prompt: string;
  onPrompt: (v: string) => void;
  /** Ảnh dán (data URL). Không truyền `onImages` thì không nhận dán ảnh. */
  images?: string[];
  onImages?: (next: string[]) => void;
  /** Number of the first of them in the chat (T-372.16). */
  imageFrom?: number;
  onSend: () => void;
  /** Answering a permission card with a note: warning border, chip and Cancel; Enter denies and sends. */
  note?: { onCancel: () => void };
  /** Gửi tin hiện tại bằng mode khác (gợi ý khi đang ở mode chỉ đọc mà gõ yêu cầu sửa). */
  onSendAs?: (mode: SessionMode) => void;
  onChip: (chip: string) => void;
  mode: SessionMode;
  /** Permission mode picker shown right after the mode menu (Ask is a permission mode now). */
  permMenu?: ReactNode;
  /** AI of the chat (T-103.5): picker right before the model button. `models` are that AI's (T-132). */
  cli?: CliId;
  onCli?: (cli: CliId) => void;
  /** How much of its limit an AI has used, "" when that is not known (T-372.16). */
  aiLimit?: (cli: CliId) => string;
  /** Project picker of a new chat, first in the row. */
  projectMenu?: ReactNode;
  model: string;
  models: ModelInfo[];
  /** The AI's model list is still being asked (T-140): a "Loading models…" row instead of nothing. */
  modelsLoading?: boolean;
  /** Called when the model menu opens (T-140: App asks again if the list came back empty). */
  onModelMenu?: () => void;
  onModel: (id: string) => void;
  /** Mức suy nghĩ (`session.set_effort`). Không truyền `onEffort` thì ẩn mục Effort. */
  effort?: Effort;
  onEffort?: (e: Effort) => void;
  /** AIs that review this chat's turns (T-133). Without `onReviewers` the Review row is hidden. */
  reviewers?: ReviewerPick[];
  onReviewers?: (next: ReviewerPick[]) => void;
  busy: boolean;
  /** Dừng lượt đang chạy (`session.abort`); nút Stop thay nút gửi khi `busy`. */
  onStop?: () => void;
  disabled: boolean;
  /** `session.context` of the open chat, one entry per AI; missing or [] = no session. */
  context?: ContextUsage[];
  /** The panel opens: numbers may be from before a turn that still runs. */
  onContextOpen?: () => void;
  /** Compact the session of the AI that holds the chat (T-344); `compacting` = under way, `busy` is set too. */
  onCompact?: () => Promise<string | undefined>;
  compacting?: boolean;
  /** The open chat; the Context Usage panel closes when it changes. */
  chatId?: string | null;
  /** Changes with each new draft; one that goes to another project stays the same. */
  draftNo?: number;
  /** Spend of the current session split by Auto slot (shown in the context report). */
  spend?: SlotSpend;
}) {
  const t = useT();
  const [modeOpen, setModeOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const list = useAis();
  /** The AI the next message goes to, which may not have had a turn yet. */
  const cli = props.cli ?? list.default;
  const cliName = props.cli && props.onCli ? aiName(props.cli) : null;
  const [modelQ, setModelQ] = useState("");
  /** Open submenu of the model menu (Effort, Review). */
  const [sub, setSub] = useState<null | "effort" | "review">(null);
  const [subPos, setSubPos] = useState<ReturnType<typeof placeSubmenu> | null>(null);
  const effortRowRef = useRef<HTMLButtonElement>(null);
  const reviewRowRef = useRef<HTMLButtonElement>(null);
  const subMenuRef = useRef<HTMLDivElement>(null);
  /** Hover opens and closes the submenus after a short wait, so the pointer can cross other rows on its way. */
  const subTimer = useRef<{ id: number; to: typeof sub } | null>(null);
  const subByHover = useRef(false);
  /** Reviewers being edited: only a click elsewhere, Esc or another row's click closes them. */
  const subHeld = useRef(false);

  function cancelSubHover() {
    if (subTimer.current) window.clearTimeout(subTimer.current.id);
    subTimer.current = null;
  }

  function openSub(to: "effort" | "review") {
    cancelSubHover();
    subByHover.current = false;
    if (to !== sub) subHeld.current = false;
    setSub(to);
  }

  function hoverSub(target: Node) {
    const to = effortRowRef.current?.contains(target) ? "effort" : reviewRowRef.current?.contains(target) ? "review" : null;
    if (subHeld.current || to === sub || subMenuRef.current?.contains(target)) return cancelSubHover();
    if (to && subTimer.current?.to === to) return;
    cancelSubHover();
    const id = window.setTimeout(() => {
      subTimer.current = null;
      subByHover.current = true;
      setSub(to);
    }, sub ? SUB_SWITCH_MS : SUB_OPEN_MS);
    subTimer.current = { id, to };
  }

  // Submenus: `position: fixed` (escapes the chat pane's overflow clip), placed on the side of
  // the model menu that has room, re-placed on resize.
  useLayoutEffect(() => {
    if (!sub) {
      setSubPos(null);
      return;
    }
    const place = () => {
      const row = sub === "review" ? reviewRowRef.current : effortRowRef.current;
      const panel = subMenuRef.current;
      const menu = row?.closest(".model-menu");
      if (!row || !panel || !menu) return;
      const pos = placeSubmenu(
        menu.getBoundingClientRect(),
        row.getBoundingClientRect(),
        { w: panel.offsetWidth, h: panel.offsetHeight },
        { w: window.innerWidth, h: window.innerHeight },
      );
      // No room beside the menu: it would land under the pointer, so there only a click opens it.
      if (pos.side === "over" && subByHover.current) return setSub(null);
      setSubPos(pos);
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [sub]);
  const [hoverModel, setHoverModel] = useState<string | null>(null);
  const [tipY, setTipY] = useState(0);
  const [showUsage, setShowUsage] = useState(false);
  const usageRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLButtonElement>(null);
  const [picked, setPicked] = useState<string>(modeLabel(props.mode));
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [lightbox, setLightbox] = useState<LightboxState>(null);
  const pickRef = useRef<HTMLInputElement>(null);
  // Ảnh mới nhất: các lần thêm ảnh bất đồng bộ chồng nhau vẫn cộng dồn đúng.
  const imagesRef = useRef<string[]>(props.images ?? []);
  imagesRef.current = props.images ?? [];
  const draftRef = useRef(props.draftNo);
  draftRef.current = props.draftNo;
  /** Files being read, one batch after the other: each counts what the one before added. */
  const adding = useRef(Promise.resolve());
  const [reading, setReading] = useState(0);
  const modeRef = useRef<HTMLDivElement>(null);
  const modelRef = useRef<HTMLDivElement>(null);
  const modelSearchRef = useRef<HTMLInputElement>(null);
  const current = MODES.find((m) => m.id === picked) ?? MODES[1];
  const selected = props.model === "auto" ? null : props.models.find((x) => x.id === props.model);
  const selectedName = selected ? modelName(selected) : null;
  const modelPicker = useMemo(() => {
    const needle = modelQ.trim().toLowerCase();
    const hit = (text: string) => !needle || text.toLowerCase().includes(needle);
    const { rows: usable, dupes } = pickerRows(props.models, props.model);
    const rows = usable.filter((m) => hit(`${modelTitle(m)} ${m.id}`));
    // "Default" (the chat AI's own default model) is always the first row.
    return { showAuto: hit(t("model.default")) || hit("default"), rows, dupes };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelQ, props.models, props.model]);
  const effort = props.effort ?? "auto";
  const effortLevels = effortOptions(props.model, props.models);
  const effortRec = recommendedEffort(props.model, props.models);
  // `auto` sends nothing, so the model runs at its default: show (and check) that level.
  const effortShown: Effort | null = effort === "auto" ? effortRec : effort;
  const showEffort = Boolean(props.onEffort) && effortLevels.length > 0;
  const reviewers = props.onReviewers ? (props.reviewers ?? []) : [];
  const hoverTip = hoverModel && !sub ? modelTip(hoverModel, props.models, t, aiName(cli)) : null;

  useEffect(() => {
    setPicked(modeLabel(props.mode));
  }, [props.mode]);

  useEffect(() => {
    if (!modelOpen) {
      setModelQ("");
      setHoverModel(null);
      setSub(null);
      return;
    }
    subHeld.current = false;
    const id = window.setTimeout(() => modelSearchRef.current?.focus(), 0);
    return () => {
      window.clearTimeout(id);
      cancelSubHover();
    };
  }, [modelOpen]);

  useEffect(() => {
    /* T-220: the Context Usage panel closes like the menus (Esc, a click elsewhere), not only by its own button. */
    if (!modeOpen && !modelOpen && !showUsage) return;
    function onDoc(e: MouseEvent) {
      const t = e.target as Node;
      if (!modeRef.current?.contains(t)) setModeOpen(false);
      if (!modelRef.current?.contains(t)) setModelOpen(false);
      if (!usageRef.current?.contains(t) && !ringRef.current?.contains(t)) {
        setShowUsage(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setModeOpen(false);
        setModelOpen(false);
        setShowUsage(false);
      }
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [modeOpen, modelOpen, showUsage]);

  /* Another chat: its usage is another story, so the panel closes (T-220). */
  useEffect(() => {
    setShowUsage(false);
  }, [props.chatId]);

  function pick(id: (typeof MODES)[number]["id"]) {
    setPicked(id);
    setModeOpen(false);
    props.onChip(id);
  }

  const images = props.images ?? [];
  const imageFrom = props.imageFrom ?? 1;
  const over = tooMuch(images, t);
  const hasText = Boolean(props.prompt.trim());
  const hasInput = hasText || images.length > 0;
  // Model mặc định nằm trong danh sách của AI (T-332); AI không nói (Claude) thì coi như đọc được ảnh.
  const defaultModel = props.models.find((m) => m.is_default);
  const blind = images.length > 0 ? (selected ?? (props.model === "auto" ? defaultModel : undefined)) : undefined;
  const noVision = blind?.vision === false;
  const takesImages = aiCan(cli, "images");
  // A note answers a card and always goes out; what stops a message is said here, or by the bar above for an AI that is gone.
  const blocked = noVision || reading > 0 || over !== null || (!props.note && whyNotSend(cli, images.length) !== null);
  const canSend = !props.busy && !props.disabled && hasInput && !blocked;

  /** Thêm ảnh từ dán / kéo-thả / chọn file: thu nhỏ, kiểm giới hạn, cộng vào danh sách. */
  function addFiles(files: File[]) {
    if (!props.onImages || files.length === 0) return;
    if (!takesImages) return setPasteError(t("composer.noImages", { ai: aiName(cli) }));
    const draft = props.draftNo;
    setReading((n) => n + 1);
    adding.current = adding.current
      .then(async () => {
        const r = await imagesFromFiles(files, imagesRef.current, t);
        if (draftRef.current !== draft) return; // another chat was opened meanwhile, and what was written is gone
        setPasteError(r.error ?? null);
        if (r.images.length) props.onImages?.((imagesRef.current = [...imagesRef.current, ...r.images]));
      })
      .catch(() => setPasteError(t("app.attachFailed")))
      .finally(() => setReading((n) => n - 1));
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (!props.onImages) return;
    const files = imageFilesFrom(e.clipboardData);
    if (files.length === 0) return;
    // Có ảnh: không để trình duyệt dán tên file / chữ rác vào ô.
    e.preventDefault();
    addFiles(files);
  }

  function onDragOver(e: DragEvent<HTMLFormElement>) {
    if (!props.onImages || !dragHasImage(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (!dragging) setDragging(true);
  }

  function onDrop(e: DragEvent<HTMLFormElement>) {
    setDragging(false);
    if (!props.onImages) return;
    const files = imageFilesFrom(e.dataTransfer);
    if (files.length === 0) return;
    e.preventDefault();
    addFiles(files);
  }

  useEffect(() => {
    if (images.length === 0) setPasteError(null);
  }, [images.length, cli]);
  const ctxName = aiName(cli);
  const ctx = props.context?.find((c) => c.cli === cli);

  return (
    <div className="composer-stack">
      {props.compacting && !showUsage ? <p className="ctx-report-note ctx-compacting">{t("compact.running", { ai: ctxName })}</p> : null}
      {showUsage ? (
        <div className="ctx-report" ref={usageRef}>
          <div className="ctx-report-head">
            <b>{t("ctx.title")}</b>
            <button type="button" className="ctx-report-close" title={t("common.close")} onClick={() => setShowUsage(false)}>
              <Minus size={14} />
            </button>
          </div>
          <ContextPanel key={cli} ais={props.context ?? []} cli={cli} busy={props.busy} compacting={props.compacting} onCompact={props.onCompact} />
          {props.spend && props.spend.usd > 0 ? (
            <div className="ctx-spend">
              <p className="ctx-report-note">
                {t("spend.chat", { usd: fmtUsd(props.spend.usd) })}
                {props.spend.baseline > props.spend.usd * 1.01
                  ? t("spend.saved", { usd: fmtUsd(props.spend.baseline - props.spend.usd) })
                  : ""}
              </p>
              <ul className="ctx-report-list">
                {AUTO_SLOTS.filter((sl) => props.spend!.bySlot[sl] > 0).map((sl) => (
                  <li key={sl}>
                    <i className={`slot-dot slot-${sl}`} />
                    <span>{t(`slot.${sl}`)}</span>
                    <em>{fmtUsd(props.spend!.bySlot[sl])}</em>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    <form
      className={`composer${dragging ? " dragging" : ""}${props.note ? " composer-note" : ""}`}
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={onDrop}
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocked) props.onSend();
      }}
    >
      {props.note ? (
        <div className="composer-note-bar" role="status">
          <span className="composer-note-chip">{t("perm.note.chip")}</span>
          <button type="button" onClick={props.note.onCancel}>
            {t("perm.note.cancel")}
          </button>
        </div>
      ) : null}
      {props.onSendAs && props.mode === "ask" && !props.busy && !props.disabled && looksLikeEditRequest(props.prompt) ? (
        <div className="composer-hint" role="status">
          <span>{t("composer.readOnlyHint", { mode: MODE_LABEL[props.mode] })}</span>
          <button type="button" disabled={blocked} onClick={() => props.onSendAs?.("agent")}>
            {t("composer.sendAsAgent")}
          </button>
        </div>
      ) : null}
      {images.length > 0 ? (
        <DraftImages
          images={images}
          from={imageFrom}
          onOpen={(index) => setLightbox({ images, index })}
          onRemove={(i) => {
            const text = withoutImage(props.prompt, imageFrom + i, imageFrom + images.length - 1);
            if (text !== props.prompt) props.onPrompt(text); // else it would count as typing, which answers a waiting card
            props.onImages?.(images.filter((_, j) => j !== i));
          }}
          onMention={(n) => mentionImage(n, props.prompt, props.onPrompt)}
        />
      ) : null}
      {noVision ? (
        <div className="composer-hint" role="status">
          <span>{t("composer.noVision", { model: modelName(blind) })}</span>
          {selected && defaultModel?.vision !== false ? (
            <button type="button" onClick={() => props.onModel("auto")}>
              {t("composer.useAuto")}
            </button>
          ) : null}
        </div>
      ) : images.length > 0 && !takesImages ? (
        <div className="composer-hint" role="status">
          <span>{t("composer.noImagesHave", { ai: aiName(cli) })}</span>
        </div>
      ) : over || reading > 0 ? (
        <div className="composer-hint" role="status">
          <span>{over ?? t("img.adding")}</span>
        </div>
      ) : pasteError ? (
        <div className="composer-hint" role="status">
          <span>{pasteError}</span>
        </div>
      ) : null}
      <input
        ref={pickRef}
        type="file"
        accept={IMAGE_TYPES.join(",")}
        multiple
        hidden
        onChange={(e) => {
          addFiles(Array.from(e.target.files ?? []));
          // Cho chọn lại đúng file đó lần sau.
          e.target.value = "";
        }}
      />
      <textarea
        value={props.prompt}
        onChange={(e) => props.onPrompt(e.target.value)}
        onPaste={onPaste}
        placeholder={props.note ? t("perm.note.placeholder") : t("composer.placeholder")}
        onKeyDown={(e) => {
          if (e.key === "Escape" && props.note) {
            e.preventDefault();
            props.note.onCancel();
          } else if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            if (!blocked) props.onSend();
          }
        }}
      />
      <div className="composer-row">
        <div className="composer-tools">
          {props.onImages ? (
            <button type="button" className="composer-tool" title={takesImages ? t("composer.files") : t("composer.noImages", { ai: aiName(cli) })} aria-label={t("composer.files")} disabled={!takesImages} onClick={() => pickRef.current?.click()}>
              <Plus size={18} />
            </button>
          ) : null}
        </div>
        <div className="composer-tools">
          {props.busy && props.onStop ? (
            <button
              type="button"
              className="send send-stop"
              title={t("composer.stop")}
              aria-label={t("composer.stop")}
              onClick={props.onStop}
            >
              <Square size={13} fill="currentColor" />
            </button>
          ) : (
            <button className="send" disabled={!canSend} type="submit" title="Enter" aria-label={t("composer.send")}>
              <ArrowUp size={16} />
            </button>
          )}
        </div>
      </div>
    </form>
      {/* Settings row under the box (T-139): what to run with, not what to send. */}
      <div className="composer-bar">
        {props.projectMenu}
        <div className="mode-dd" ref={modeRef}>
          <button
            type="button"
            className="mode-trigger"
            aria-haspopup="menu"
            aria-expanded={modeOpen}
            onClick={() => {
              setModeOpen((v) => !v);
              setModelOpen(false);
            }}
          >
            <current.Icon size={14} />
            <span>{current.title}</span>
            <ChevronDown size={12} className={modeOpen ? "mode-chev open" : "mode-chev"} />
          </button>
          {modeOpen ? (
            <div ref={fitMenu} className="mode-menu" role="menu">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="menuitem"
                  className={`mode-item noted${picked === m.id ? " active" : ""}${m.mode ? "" : " disabled"}`}
                  aria-disabled={!m.mode}
                  title={t(m.desc)}
                  onClick={() => m.mode && pick(m.id)}
                >
                  <m.Icon size={14} />
                  <span>
                    {m.title}
                    <small>{t(m.note)}</small>
                  </span>
                  {picked === m.id ? <Check size={13} className="mode-check" /> : <span />}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {props.permMenu}
        <span className="composer-spacer" />
        <div className="mode-dd" ref={modelRef}>
          <button
            type="button"
            className="model-trigger"
            aria-haspopup="menu"
            aria-expanded={modelOpen}
            aria-label={t("model.pick")}
            onClick={() => {
              if (!modelOpen) props.onModelMenu?.();
              setModelOpen((v) => !v);
              setModeOpen(false);
            }}
          >
            {/* One trigger for AI · model · effort (T-139); short model name without the vendor prefix. */}
            <span className="model-trigger-name">
              {cliName ? `${cliName} · ` : ""}
              {props.model === "auto" ? t("model.default") : shortModelName(selectedName ?? props.model)}
              {showEffort && effortShown ? ` · ${t(`effort.${effortShown}`)}` : ""}
              {reviewers.length ? ` · ${t("reviewers.short", { n: reviewers.length })}` : ""}
            </span>
            <ChevronDown size={12} className={modelOpen ? "mode-chev open" : "mode-chev"} />
          </button>
          {modelOpen ? (
            <div
              className="mode-menu model-menu"
              role="menu"
              onMouseOver={(e) => hoverSub(e.target as Node)}
              onMouseLeave={() => {
                setHoverModel(null);
                cancelSubHover();
              }}
            >
              {props.cli && props.onCli ? (
                <>
                  <div className="model-cli" role="group" aria-label={t("cli.pick")} title={t("cli.tip")}>
                    {list.ais.map((c) => {
                      const limit = c.needsVerify ? t("verify.needed") : (props.aiLimit?.(c.id) ?? "");
                      return (
                      <button
                        key={c.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={props.cli === c.id}
                        title={limit ? `${c.name}: ${limit}` : c.name}
                        aria-label={c.name}
                        aria-description={limit || undefined}
                        className={`model-cli-item${props.cli === c.id ? " active" : ""}`}
                        onMouseEnter={() => setHoverModel(null)}
                        onClick={() => {
                          // Stay open: the model list below switches to that AI's models.
                          if (c.id !== props.cli) props.onCli?.(c.id);
                        }}
                      >
                        <span>{c.name}</span>
                        <small className={c.needsVerify ? "warn" : undefined}>{limit}</small>
                        {props.cli === c.id ? <Check size={14} className="mode-check" /> : <span />}
                      </button>
                      );
                    })}
                  </div>
                  <div className="model-sep" />
                </>
              ) : null}
              {hoverTip ? (
                <aside className="model-tip" style={{ top: tipY }} role="tooltip">
                  <p>{hoverTip.body}</p>
                  <div>
                    <small>{hoverTip.kicker}</small>
                    <b>{hoverTip.name}</b>
                  </div>
                </aside>
              ) : null}
              <label className="model-search">
                <Search size={13} />
                <input
                  ref={modelSearchRef}
                  value={modelQ}
                  onChange={(e) => setModelQ(e.target.value)}
                  placeholder={t("model.search")}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.preventDefault();
                    e.stopPropagation();
                  }}
                />
              </label>
              <div className="model-list">
                {modelPicker.showAuto ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={`mode-item model-row model-auto${props.model === "auto" ? " active" : ""}`}
                    onMouseEnter={(e) => {
                      setHoverModel("auto");
                      const menu = (e.currentTarget as HTMLElement).closest(".model-menu");
                      if (menu) {
                        setTipY(e.currentTarget.getBoundingClientRect().top - menu.getBoundingClientRect().top);
                      }
                    }}
                    onClick={() => {
                      props.onModel("auto");
                      setModelOpen(false);
                    }}
                  >
                    <span className="model-auto-label">
                      <span className="model-auto-name">
                        <Sparkles size={13} className="model-auto-icon" aria-hidden="true" />
                        {t("model.default")}
                      </span>
                    </span>
                    {props.model === "auto" ? <Check size={14} className="mode-check" /> : <span />}
                  </button>
                ) : null}
                {modelPicker.rows.map((m) => {
                  const off = m.available === false;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="menuitem"
                      disabled={off}
                      title={off ? m.unavailable_reason : undefined}
                      className={`mode-item model-row${props.model === m.id ? " active" : ""}${off ? " off" : ""}`}
                      onMouseEnter={(e) => {
                        setHoverModel(m.id);
                        const menu = (e.currentTarget as HTMLElement).closest(".model-menu");
                        if (menu) {
                          setTipY(e.currentTarget.getBoundingClientRect().top - menu.getBoundingClientRect().top);
                        }
                      }}
                      onClick={() => {
                        props.onModel(m.id);
                        setModelOpen(false);
                      }}
                    >
                      <span>
                        {shortModelName(modelName(m))}
                        {modelPicker.dupes.has(m.id) && m.provider_label ? (
                          <span className="model-speed"> · {m.provider_label}</span>
                        ) : null}
                      </span>
                      {props.model === m.id ? <Check size={14} className="mode-check" /> : <span />}
                    </button>
                  );
                })}
                {props.modelsLoading && modelPicker.rows.length === 0 && !modelQ ? (
                  <p className="model-empty model-loading" role="status">
                    {t("model.loading")}
                  </p>
                ) : !modelPicker.showAuto && modelPicker.rows.length === 0 ? (
                  <p className="model-empty">{t("model.none")}</p>
                ) : null}
              </div>
              {showEffort ? <div className="model-sep" /> : null}
              {showEffort ? (
                <button
                  type="button"
                  className={`mode-item model-row effort-row${sub === "effort" ? " open" : ""}`}
                  aria-haspopup="menu"
                  aria-expanded={sub === "effort"}
                  ref={effortRowRef}
                  onMouseEnter={() => setHoverModel(null)}
                  onClick={() => openSub("effort")}
                >
                  <span>{t("model.effort")}</span>
                  <span className="effort-value">{t(`effort.${effortShown ?? "auto"}`)}</span>
                  {sub === "effort" && subPos?.side === "left" ? <ChevronLeft size={13} /> : <ChevronRight size={13} />}
                </button>
              ) : null}
              {props.onReviewers ? (
                <>
                  <div className="model-sep" />
                  <button
                    type="button"
                    className={`mode-item model-row effort-row${sub === "review" ? " open" : ""}`}
                    aria-haspopup="menu"
                    aria-expanded={sub === "review"}
                    ref={reviewRowRef}
                    onMouseEnter={() => setHoverModel(null)}
                    onClick={() => openSub("review")}
                  >
                    <span>{t("reviewers.row")}</span>
                    <span className="effort-value">{reviewers.length ? t("reviewers.count", { n: reviewers.length }) : t("reviewers.off")}</span>
                    {sub === "review" && subPos?.side === "left" ? <ChevronLeft size={13} /> : <ChevronRight size={13} />}
                  </button>
                </>
              ) : null}
              {sub === "review" && props.onReviewers ? (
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
                      setSub(null);
                      reviewRowRef.current?.focus();
                    }
                  }}
                >
                  <p className="effort-hint">{t("reviewers.hint")}</p>
                  <ReviewersEditor value={reviewers} onChange={props.onReviewers} writer={props.cli} />
                </div>
              ) : null}
              {sub === "effort" ? (
                <div
                  ref={subMenuRef}
                  className={`effort-menu${subPos ? ` side-${subPos.side}` : ""}`}
                  role="menu"
                  aria-label={t("model.effort")}
                  style={subPos ? { left: subPos.left, top: subPos.top } : { visibility: "hidden", left: 0, top: 0 }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      setSub(null);
                      effortRowRef.current?.focus();
                    }
                  }}
                >
                    <>
                      <p className="effort-hint">
                        {t("model.effortHint")}
                      </p>
                      {effortLevels.map((e) => (
                        <button
                          key={e}
                          type="button"
                          role="menuitemradio"
                          aria-checked={effortShown === e}
                          className={`effort-item${effortShown === e ? " active" : ""}`}
                          onClick={() => {
                            props.onEffort?.(e);
                            setSub(null);
                            setModelOpen(false);
                          }}
                        >
                          <span className="effort-label">
                            {t(`effort.${e}`)}
                            {e === effortRec ? <span className="effort-badge">{t("model.recommended")}</span> : null}
                            {e === "max" ? (
                              <span className="effort-warn">
                                <TriangleAlert size={11} aria-hidden="true" />
                                {t("model.highestUsage")}
                              </span>
                            ) : null}
                          </span>
                          {effortShown === e ? <Check size={16} className="effort-check" /> : <span />}
                        </button>
                      ))}
                    </>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        <button
          type="button"
          ref={ringRef}
          className={`composer-tool ctx-${contextLevel(ctx)}${showUsage ? " on" : ""}`}
          data-tip={contextTip(ctx, ctxName, t)}
          aria-label={t("ctx.show")}
          aria-pressed={showUsage}
          onClick={() => {
            if (!showUsage) props.onContextOpen?.();
            setShowUsage((v) => !v);
          }}
        >
          <UsageRing pct={contextPct(ctx)} />
        </button>
      </div>
    {lightbox ? (
      <ImageLightbox images={lightbox.images} index={lightbox.index} onClose={() => setLightbox(null)} />
    ) : null}
    </div>
  );
}
