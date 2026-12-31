import { Archive, BarChart3, Database, FileText, FolderOpen, Keyboard, LogOut, Smartphone, type LucideIcon } from "lucide-react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import mountains from "./assets/wallpapers/mountains.webp";
import { SidePanel } from "./components/SidePanel";
import { ChangesTab } from "./components/ChangesTab";
import { FILES_WIDE, FilesTab } from "./components/FilesTab";
import { type ChangesScope, explainPrompt, useChatChanges } from "./chatChanges";
import { PreviewPane } from "./components/PreviewPane";
import { Explorer, type ExplorerBadge } from "./components/Explorer";
import { shownPath } from "./components/DiffCard";
import { DiffPane } from "./components/DiffPane";
import { restoreBackground, restorePlan, restoreWaiting, type LiveMark, type PendingSnapshot } from "./pendingRestore";
import { chatFolder, folderKey, inRoots, readRoot, sameSpelling } from "./chatFolder";
import { useChatOverview } from "./chatOverview";
import { showsInApp } from "./outputs";
import { languageFor } from "./syntax";
import { CHAT_MIN, CHATS, clampColumn, DETAILS, fitDetails, fitPaneWidth, LEGACY_COLUMN_KEYS, leftColumn, loadColumn, loadPaneWidth, PANE_MIN, roomForDetails } from "./paneLayout";
import { closeTab as closePaneTab, LEGACY_PANE_KEYS, loadPaneByChat, PANE_BY_CHAT_KEY, PANE_DEFAULT_STATE, paneFor, savePaneByChat, setPaneFor, showTab, toggleTab, type OwnTab, type PaneState, type PaneTab } from "./paneByChat";
import { CommandContext, CommandRuns, fixMessage, type CommandActions } from "./runs";
import { TerminalBuffers } from "./terminalBuffers";
import { splitTerminalNote, type TerminalStartResult } from "./terminalFollow";
import {
  ChatHistoryPanel,
  HISTORY_KEY,
  chatStarted,
  firstExchange,
  loadThreads,
  previewFrom,
  shownTitle,
  syncThread,
  titleFrom,
} from "./components/ChatHistoryPanel";
import { ChatDetails } from "./components/ChatDetails";
import { ChatPane } from "./components/ChatPane";
import type { QuestionReq } from "./components/QuestionCard";
import { ChatHeader } from "./components/ChatHeader";
import type { ChatDoes, MenuItem } from "./components/chatMenu";
import { ConfirmDialog, type ConfirmRequest } from "./components/ConfirmDialog";
import { limitOf, QuotaRing } from "./components/QuotaRing";
import { SinceLast } from "./components/SinceLast";
import { QuickOpen, type QuickLast } from "./components/QuickOpen";
import { RewindDialog, type RewindChoice, type RewindDialogProps } from "./components/RewindDialog";
import { SummarizeDialog, type SummarizeDialogProps } from "./components/SummarizeDialog";
import { AttachPrDialog } from "./components/AttachPrDialog";
import { mergeRewindState, type RewindPreview, type RewindResult, type Rewound } from "./rewindPlan";
import { MSG_SEARCH_LIMIT, type Reveal, type SearchResult } from "./chatSearch";
import { RepoTrustHost } from "./components/RepoTrustCard";
import { Composer } from "./components/Composer";
import { onAiEvent } from "./addedAis";
import { GoneAiBar } from "./components/GoneAiBar";
import { BusyVeil } from "./components/BusyVeil";
import { GoneFolderBar } from "./components/GoneFolderBar";
import { CacheBar } from "./components/CacheBar";
import { otherAccounts, QuotaBar } from "./components/QuotaBar";
import { WaitingMessages } from "./components/WaitingMessages";
import { CoreBanner, type CoreDown } from "./components/CoreBanner";
import { CutOffBar } from "./components/CutOffBar";
import { withMissing } from "./cutOff";
import { applyQuota, clearCli, clearOnTurn, loadQuota, nextReset, outNow, saveQuota, type QuotaMap } from "./quotaState";
import { folderGone } from "./folderGone";
import { terminalTheme } from "./terminalTheme";
import { ProjectMenu } from "./components/ProjectMenu";
import { projectsOf } from "./projects";
import { applyUse, loadUse, nextExpiry, ringOf, saveUse, usedOnTurn, type UseMap } from "./quotaUse";
import { ImageLightbox, type LightboxState } from "./components/ImageLightbox";
import { TooltipLayer } from "./components/TooltipLayer";
import { UndoToast } from "./components/UndoToast";
import { KeptWorktreeToast, type KeptReason } from "./components/KeptWorktreeToast";
import { isImagePath, readWorkspaceImage } from "./workspaceImages";
import { latestOnly } from "./latestOnly";
import { routeText, type SessionMode } from "./modes";
import { LangContext, translator, type MsgKey } from "./i18n";
import { addSpend, EMPTY_SPEND, loadSpend, saveSpend, type SlotSpend } from "./autoConfig";
import { imagesFromFiles, threadsForStorage } from "./pastedImages";
import { hydrateImages, needsHydrate, pruneImages, putImages, referencedImageIds } from "./imageStore";
import { addCost, markStopping, runPhase, runWait, setRetry, startRun, type RunMeter } from "./runStatus";
import { answerExpired, blockedStep, effectivePermMode, expiredPermText, withExpiredNotes, loadBypassEnabled, loadPermMode, permTarget, ruleSaveFailedText, saveBypassEnabled, savePermMode, takeLegacyAskMode, type UiPermMode } from "./permissionUi";
import type { PermAnswer, WaitingMessage } from "./types";
import { PermModeMenu } from "./components/PermModeMenu";
import { LessonDialog } from "./components/LessonDialog";
import { JobsPage } from "./components/jobs/JobsPage";
import { useJobs } from "./components/jobs/useJobs";
import { MetricsPage } from "./components/MetricsPage";
import { filesText, fixPrompt, keptMark, WorktreeMenu, type MergeOutcome, type WorktreeChangesProps, type WorktreeFile, type WorktreeMode, type WorktreeView } from "./components/Worktree";
import { ChildAiView } from "./components/ChildAiView";
import { type OpenChildAi, useChildAis } from "./childAis";
import { liveLine } from "./liveLines";
import { ExternalSessionView, type ExternalItem, type ExternalLine } from "./components/ExternalSessionView";
import { SettingsDialog } from "./components/settings/SettingsDialog";
import { type SignInBlocked, signInInSettings } from "./components/SignInSteps";
import { loadSettingsSection, type SettingsSection } from "./settingsIndex";
import { normalizeEffort, type Effort } from "./effort";
import { knowsAll, linesOfRecords, openedThread } from "./openedChat";
import { markRemoved, markSaved, savedSince, syncLines, unmarkRemoved, wasRemoved } from "./coreSync";
import { aiName, isGone, OLD_CHAT_AI, getAis, setAis, useAis, whyNotSend } from "./ais";
import { forkPick, needsModelList, promptPick, threadPick, usualPick, withCli, type ChatPick } from "./chatPick";
import { diffFor, type ChatDiff } from "./chatDiff";
import { RemotePopover, useRemote } from "./components/RemotePanel";
import { isReplyOver, withoutClick } from "./replies";
import { putSteps, stepsOfTurn } from "./steps";
import { ShowChats, WindowCorner } from "./components/WindowCorner";
import { askText, needsUser, panelState } from "./remote";
import { planningStep } from "./chatMeta";
import { attachToPrompt, cutParams, markUnsent, summarizedCount, summarizeLines, whyNotCut } from "./messageMenu";
import { appendTurnMeta, sealThoughtMs, upsertThinkingNarrate } from "./turnMeta";
import { againOf, backInBox, mentionImage, namesOwn, nextImage, renumber, NO_DRAFT, numbered, unnumbered, useDraftNumbers } from "./imageNumbers";
import { isLocalUrl } from "./procs";
import { applyBrowser, type BrowserView } from "./browserView";
import type { ChatLine, ChatThread, CheckpointFile, Diff, Perm } from "./models";
import {
  applyAppearance,
  loadAppearance,
  saveAppearance,
  type Appearance,
} from "./theme/appearance";
import type { AccountsListResult, AccountsLoginEvent, AccountView, ChatRecordLite, CliId, ContextUsage, CutOffChat, ModelInfo, OpenedChat, PrAttachResult, PrInfo, ReviewerPick, SessionEvent, SyncedChat } from "./types";
import { prsByThread } from "./prBadge";
import { renaming, useAutoArchive } from "./autoArchive";
import { ArchivedToast } from "./components/ArchivedToast";
import { loadPrefs, savePrefs, type Prefs } from "./prefs";
import { threadReviewers } from "./reviewers";
import { forkSession, type ForkCut, type ForkResult } from "./forkSession";
import { mergeReview } from "./reviewView";
import { pinnedSessionIds, pruneThreads } from "./retention";
import { activityAt } from "./threadActivity";
import { dialogOpen, focusWhenFree } from "./cardFocus";
import { attentionOf, AWAY_MS, chatAttention, chatDots, sinceLast, type AttentionInput, type PendingPerm } from "./attention";
import { CMD_LABEL, commandsFor, MORE, nextNeedingYou, shortcutFor, shortcutLabel, stepChat, type MenuCmd } from "./appMenu";
import { listedIds, useChatList } from "./chatListState";
import { vscodeAvailable } from "./components/VsCodeButton";
import { vscodeTarget } from "./vscodeTarget";

/**
 * A chat that was just deleted. `halt`: what ran in it is being stopped; it is deleted for good only after that, and the
 * time to undo starts then (T-351.5). `sending`: a message on its way, which can move the chat to a new session.
 */
type Deleted = { thread: ChatThread; index: number; wasActive: boolean; halt?: Promise<boolean>; sending?: { sid: string } };

/** Write the pending chat history (if any) to localStorage and clear it. `synced`: it has all the core had (T-381). */
function flushHistory(pending: { current: ChatThread[] | null }, synced: { current: boolean }) {
  const xs = pending.current;
  if (!xs) return;
  pending.current = null;
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(threadsForStorage(xs)));
    if (synced.current) markSaved(Date.now());
  } catch {
    // Out of localStorage quota: keep the previously saved copy rather than crash the app.
  }
}

const MORE_ICON: Partial<Record<MenuCmd, LucideIcon>> = { openFolder: FolderOpen, phone: Smartphone, toggleMetrics: BarChart3, shortcuts: Keyboard, logs: FileText, dataFolder: Database, quit: LogOut };

const OPEN_CHAT_KEY = "silence.shell.openChat";
/** Set while this window lives: a reload goes back to the open chat, whatever Settings say about a start. */
const LIVE_KEY = "silence.shell.live";

/** Whether this start goes back to the chat that was open. */
const goesBack = () => sessionStorage.getItem(LIVE_KEY) !== null || loadPrefs().openLastChat;

/** Chats to open first, best one first; none = a new chat. Until T-372.5 the open chats were tabs. */
function chatsToOpen(): string[] {
  if (!goesBack()) return [];
  const last = localStorage.getItem(OPEN_CHAT_KEY);
  if (last !== null) return [last];
  try {
    const tabs = JSON.parse(localStorage.getItem("silence.shell.openTabs") ?? "[]") as unknown;
    return Array.isArray(tabs) ? tabs.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Bookkeeping of one session's running turn (roadmap 1.11: one per session, several at once). */
type TurnTrack = { startedAt: number; files: CheckpointFile[]; thoughtAt: number; prompt: string; images?: string[]; imageFrom?: number; mode: SessionMode; /** The AI that takes the turn; the user may pick another one meanwhile. */ cli?: CliId };

const samePath = (a: string, b: string) => folderKey(a) === folderKey(b);

/** An archived chat and what Undo gives back besides the chat. */
type PutAway = { id: string; title: string; pinned: boolean; wasActive: boolean };

export function App() {
  const [appearance, setAppearance] = useState<Appearance>(() => loadAppearance());
  const [prefs, setPrefs] = useState<Prefs>(() => loadPrefs());
  /** Latest prefs for the Engine event listener (registered once). */
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  /** UI strings (English only, T-117; App sits above `LangContext`, so no `useT` here). */
  const t = translator(appearance.lang);
  /** Settings dialog: open on `section`; `n` changes on every request so it can re-target. */
  const [settings, setSettings] = useState<{ section: SettingsSection; n: number; ai?: CliId; blocked?: SignInBlocked } | null>(null);
  const openSettings = (section: SettingsSection = loadSettingsSection(), ai?: CliId, blocked?: SignInBlocked) => setSettings({ section, n: Date.now(), ...(ai ? { ai } : {}), ...(blocked ? { blocked } : {}) });
  /** Model row to scroll to + highlight when Settings → Models opens from the picker's Enable. */
  const [focusModel, setFocusModel] = useState<{ id: string; n: number } | null>(null);
  const [activeThreadId, setActiveThreadId] = useState("");
  /** Pane column open/closed and tab per chat (T-099, `silence.shell.paneByChat`); "" = no chat open. */
  const [paneChats, setPaneChats] = useState(() => loadPaneByChat(localStorage.getItem(PANE_BY_CHAT_KEY)));
  const { open: panelOpen, tab: savedTab, tabs: panelTabs } = paneFor(paneChats, activeThreadId);
  /** Chat whose pane the setters change: a ref, so handlers registered once never write to a chat left behind. */
  const paneChatRef = useRef(activeThreadId);
  paneChatRef.current = activeThreadId;
  const updatePane = (fn: (s: PaneState) => PaneState) =>
    setPaneChats((m) => setPaneFor(m, paneChatRef.current, fn(paneFor(m, paneChatRef.current))));
  const setPanelOpen = (v: boolean | ((open: boolean) => boolean)) =>
    updatePane((s) => ({ ...s, open: typeof v === "function" ? v(s.open) : v }));
  const showPane = (tab: PaneTab) => updatePane((s) => showTab(s, tab));
  /** Key or button of one tool: show it, or close the pane when it is on screen already. */
  const togglePane = (tab: PaneTab) => updatePane((s) => toggleTab(s, tab));
  /** Pane column width in px (`silence.shell.paneWidth`); maximize hides the Chat Workspace for a while. */
  const [paneWidth, setPaneWidth] = useState(() => loadPaneWidth(localStorage.getItem("silence.shell.paneWidth"), window.innerWidth));
  const [paneMax, setPaneMax] = useState(false);
  /** Bumped when files may have changed (end of a chat turn, window focus): the Explorer reads git labels again (T-086). */
  const [gitTick, setGitTick] = useState(0);
  /** URL to open in the Preview tab (chat link, Ports); `n` makes repeats count. */
  const [previewReq, setPreviewReq] = useState<{ url: string; n: number } | null>(null);
  /** Loopback link from chat or Ports → Preview tab (main checks the URL again). */
  function openPreview(url: string) {
    setPreviewReq((r) => ({ url, n: (r?.n ?? 0) + 1 }));
    showPane("preview");
  }
  const [outputLog, setOutputLog] = useState<string[]>([]);
  /** What the agent's headless browser shows (Browser tab); null = none open. */
  const [browserView, setBrowserView] = useState<BrowserView | null>(null);
  /** The AI closed its browser: its tab is gone. */
  const panelTab: PaneTab = savedTab === "browser" && !browserView ? "home" : savedTab;
  const paneShows = (tab: PaneTab) => panelOpen && panelTab === tab;
  /** Chat list, left column (Ctrl+B): `silence.shell.chats` (`0` = hidden), width `silence.shell.chatsWidth`. */
  const [historyHidden, setHistoryHidden] = useState(() => localStorage.getItem("silence.shell.chats") === "0");
  const [chatsWidth, setChatsWidth] = useState(() => loadColumn(localStorage.getItem("silence.shell.chatsWidth"), CHATS));
  /** Details of the open chat, right column (Ctrl+Alt+U): `silence.shell.details` (`0` = hidden), width `silence.shell.detailsWidth`. */
  const [detailsOn, setDetailsOn] = useState(() => localStorage.getItem("silence.shell.details") !== "0");
  const [detailsWidth, setDetailsWidth] = useState(() => loadColumn(localStorage.getItem("silence.shell.detailsWidth"), DETAILS));
  /* T-220: the chat list folds while the pane would leave the chat too narrow; showing it by hand
   * keeps it shown until the pane closes. Neither is saved: `historyHidden` stays the user's own choice. */
  const [winWidth, setWinWidth] = useState(() => window.innerWidth);
  const [historyKept, setHistoryKept] = useState(false);
  /** The chat list, as wide as it is shown. */
  const listWith = (shown: boolean) => leftColumn({ window: winWidth, chats: shown ? chatsWidth : 0, pane: panelOpen });
  const historyFolded = panelOpen && !paneMax && !historyHidden && !historyKept && !listWith(!historyHidden).fits;
  const historyOff = historyHidden || historyFolded;
  const left = listWith(!historyOff);
  const paneShown = fitPaneWidth(paneWidth, { window: winWidth, chats: left.chats });

  const [workspace, setWorkspace] = useState(() => localStorage.getItem("silence.shell.workspace") ?? "");
  const [sessionId, setSessionId] = useState("");
  /** `models.list` per AI (T-132): each chat's picker shows its own AI's models. */
  const [modelsByCli, setModelsByCli] = useState<Partial<Record<CliId, ModelInfo[]>>>({});
  /** `models.list` in flight per AI (T-140): agy takes ~5–15 s, so the picker says it is loading. */
  const [modelsLoading, setModelsLoading] = useState<Partial<Record<CliId, boolean>>>({});
  /** Spend per chat thread split by Auto slot (`cost` events); survives Engine restarts. */
  const [spendByThread, setSpendByThread] = useState<Record<string, SlotSpend>>(() => loadSpend());
  const activeThreadRef = useRef("");
  /** Goes up with everything the user opens: a chat still being made then does not take the front (T-372.3). */
  const openSeqRef = useRef(0);
  /** The project at the top of the chat list. Opening a chat in the list does not change it, or its row would run from the pointer. */
  const [topProject, setTopProject] = useState(() => localStorage.getItem("silence.shell.workspace") ?? "");
  /** A chat opened from outside the list: its row is unfolded and scrolled to. */
  const [showInList, setShowInList] = useState<{ id: string; n: number } | null>(null);
  /** The open chat's project folder when it is not on the disk any more: the chat can be read, nothing can be sent. */
  const [goneFolder, setGoneFolder] = useState("");
  const [folderTick, setFolderTick] = useState(0);
  /** The core works on what comes to the screen next (Rewind, Retry, a fork, an outside session): a moment in which nothing else can be opened. */
  const [veil, setVeil] = useState<"" | "rewind.working" | "app.opening">("");
  const modelsRef = useRef<ModelInfo[]>([]);
  // A stored legacy "Ask" permission mode becomes the Ask work mode (with Auto permissions).
  const [mode, setModeState] = useState<SessionMode>(() => (takeLegacyAskMode() ? "ask" : "agent"));
  /** The mode was set or a message sent since this page loaded: a late `session.pending` must not undo it (T-216). */
  const modeSettledRef = useRef(false);
  const setMode = (m: SessionMode) => {
    modeSettledRef.current = true;
    setModeState(m);
  };
  /** Chat modes from `session.pending`, waiting for the chat to be open: the answer can come first. */
  const [restoredModes, setRestoredModes] = useState<NonNullable<PendingSnapshot["modes"]> | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [fileText, setFileText] = useState("");
  /** The file or image being opened: a newer click, or closing the view, drops it (T-282). */
  const [opening] = useState(latestOnly);
  /** Goes up when files on disk changed under the view (code rewind): the open file is read again. */
  const [fileTick, setFileTick] = useState(0);
  /** Line a `file:12` reference asked the changes panel to scroll to. */
  const [reveal, setReveal] = useState<{ path: string; line: number; n: number } | null>(null);
  const revealSeqRef = useRef(0);
  const [prompt, setPrompt] = useState("");
  /** Latest draft for the core event listener (registered once). */
  const promptRef = useRef(prompt);
  promptRef.current = prompt;
  /** Ảnh dán vào composer (data URL), gửi kèm `session.prompt`. */
  const [images, setImages] = useState<string[]>([]);
  const imagesRef = useRef(images);
  imagesRef.current = images;
  /** Ảnh workspace mở từ chip / menu Files / panel Review. */
  const [lightbox, setLightbox] = useState<LightboxState>(null);
  const [lines, setLines] = useState<ChatLine[]>([]);
  const imageNext = useMemo(() => nextImage(lines), [lines]);
  const draftFrom = useDraftNumbers(imageNext, images.length, setPrompt);
  /** Another one with each new draft: images still being read belong to the one they were added to, whatever chat it goes to. */
  const [draftNo, setDraftNo] = useState(0);
  const dropDraft = () => (setPrompt(""), setImages([]), setDraftNo((n) => n + 1));
  /** Setter gốc — handler sự kiện Engine che `setLines` bằng bản định tuyến theo session. */
  const setLinesState = setLines;
  /** Last file diff and the chat it belongs to: another chat (e.g. after deleting this one) never shows it (T-142). */
  const [chatDiff, setChatDiff] = useState<ChatDiff | null>(null);
  const diff = diffFor(chatDiff, sessionId);
  /** Plan cards waiting for Approve, per session (T-177: a background chat's plan counts as waiting too). */
  const [plans, setPlans] = useState<Record<string, string>>({});
  const plansRef = useRef(plans);
  plansRef.current = plans;
  const setPlanFor = (sid: string, md: string | null) =>
    setPlans((all) => {
      if (md === null) {
        if (!(sid in all)) return all;
        const { [sid]: _gone, ...rest } = all;
        return rest;
      }
      return { ...all, [sid]: md };
    });
  /** Pending permission card per session (several chats can run at once, roadmap 1.11). */
  const [perms, setPerms] = useState<Record<string, PendingPerm>>({});
  const setPermFor = (sid: string, p: PendingPerm | null) => {
    const put = (all: Record<string, PendingPerm>) => {
      if (p) return { ...all, [sid]: p };
      if (!(sid in all)) return all;
      const { [sid]: _gone, ...rest } = all;
      return rest;
    };
    // At once: `resync` may be answered before the page is drawn again, and would take a closed card for one still shown (T-372.7).
    permsRef.current = put(permsRef.current);
    setPerms(put);
  };
  /** Pending question card per session (`AskUserQuestion`, TS core). */
  const [questions, setQuestions] = useState<Record<string, QuestionReq>>({});
  const setQuestionFor = (sid: string, q: QuestionReq | null) =>
    setQuestions((all) => {
      if (!q) {
        if (!(sid in all)) return all;
        const { [sid]: _gone, ...rest } = all;
        return rest;
      }
      return { ...all, [sid]: q };
    });
  /** Latest cards, read by the event handler when a turn ends (T-107). */
  const permsRef = useRef(perms);
  permsRef.current = perms;
  const questionsRef = useRef(questions);
  questionsRef.current = questions;
  const [questionBusy, setQuestionBusy] = useState(false);
  const [questionError, setQuestionError] = useState(false);
  const [permBusy, setPermBusy] = useState(false);
  const [permError, setPermError] = useState(false);
  /** Run pulse per running session (roadmap 1.11: several turns can run at once; the core queues). */
  const [runs, setRuns] = useState<Record<string, RunMeter>>({});
  /** Re-render when the next countdown permission card expires, so the titlebar chip stops counting it (T-177). */
  const [attentionNow, setAttentionNow] = useState(() => Date.now());
  useEffect(() => {
    const now = Date.now();
    const next = Math.min(...Object.values(perms).map((p) => (p.expiresAt && p.expiresAt > now ? p.expiresAt : Infinity)));
    if (next === Infinity) return;
    const id = window.setTimeout(() => setAttentionNow(Date.now()), next - now + 50);
    return () => window.clearTimeout(id);
  }, [perms, attentionNow]);
  /** Permission mode the user picked (Auto by default); sent with every turn. docs/security/permissions.md */
  const [permMode, setPermMode] = useState<UiPermMode>(() => loadPermMode());
  /** Settings → Permissions → "Allow Bypass permissions mode" (off by default). */
  const [bypassEnabled, setBypassEnabled] = useState<boolean>(() => loadBypassEnabled());
  /** The TS core answers (`core.status`); every chat needs it, Bypass and rules say so when it is down. */
  const [coreOn, setCoreOn] = useState(false);
  /** PRs the chats opened (T-101), from `pr.list` / `pr.changed`; the history rail draws their badges. */
  const [prs, setPrs] = useState<PrInfo[]>([]);
  /** Bumped by every `pr.changed`: an answer of `pr.list` asked before one is older, and a merged PR is not told again. */
  const prsToldRef = useRef(0);
  /** The core is down (T-155): the core banner shows, with "Restart core" unless it restarts by itself. */
  const [coreDown, setCoreDown] = useState<CoreDown | null>(null);
  /** Main's answer about the core (`core.status`, `core.restart`, `core_state` event). */
  const applyCoreState = (s: { running?: boolean; restarting?: boolean; code?: number } | null) => {
    const running = Boolean(s?.running);
    setCoreOn(running);
    setCoreDown(running ? null : { restarting: Boolean(s?.restarting), ...(typeof s?.code === "number" ? { code: s.code } : {}) });
  };
  /** Chats whose last turn was cut off when 5ilence went away (T-359), by session; gone once something is said in them. */
  const [cuts, setCuts] = useState<Record<string, CutOffChat>>({});
  /** Chats a turn ran in since the core was last asked for them: its answer may be older than that turn. */
  const ranSinceRef = useRef(new Set<string>());
  /** The list on the screen has what the core has (T-381). Before, `sinceRef` is where to look from: as the saved list was found, before this page writes it. */
  const syncedRef = useRef(false);
  const [listSince] = useState(() => savedSince(localStorage.getItem(HISTORY_KEY) !== null, Date.now()));
  const [loadedAt] = useState(() => Date.now());
  /** When a chat was last cut from here, by session: what the core said of it before is no longer so. */
  const cutAtRef = useRef(new Map<string, number>());
  /** The message of a turn that ended in an error, as it was put back in the box. */
  const givenBackRef = useRef<{ sid: string; text: string; images: string[] } | null>(null);
  /** What the phone sent and has not gone out yet, by session (T-327.6). */
  const [waiting, setWaiting] = useState<Record<string, WaitingMessage[]>>({});
  /** Worktree of each core session that runs in one (roadmap 1.11), from `session.create`. */
  const [worktrees, setWorktrees] = useState<Record<string, WorktreeView>>({});
  /** Folder each chat works in, by session (T-082); `""` = the opened folder, missing = not asked yet. */
  const [folders, setFolders] = useState<Record<string, string>>({});
  /** Per-chat worktree switch (Auto / Always / Never), by thread; only matters before the first message. */
  const [wtModes, setWtModes] = useState<Record<string, WorktreeMode>>({});
  /** The empty chat is being made again with another choice: a message sent now would go to the session that is thrown away. */
  const [wtChanging, setWtChanging] = useState(false);
  /** What the open chat's worktree changed and has in conflict (T-372.6). */
  const [wtStatus, setWtStatus] = useState<{ sid: string; files: WorktreeFile[]; commits: number; unmerged: string[] } | null>(null);
  /** By session, "Keep branch": Merge is put away until something changes (`keptMark`). */
  const [wtKept, setWtKept] = useState<Record<string, string>>({});
  /** Sessions whose worktree is being merged or discarded. */
  const [wtBusy, setWtBusy] = useState<Record<string, true>>({});
  /** By session, how the last merge went. `files`: what went in; `diff`: the diff card shown then, whose edit is in the base now, so it loses Undo. */
  const [wtMerges, setWtMerges] = useState<Record<string, { outcome: MergeOutcome; files: WorktreeFile[]; diff: Diff | null }>>({});
  const dropMerge = (sid: string) => setWtMerges(({ [sid]: _old, ...rest }) => rest);
  /** A page in place of the conversation: Metrics (roadmap 1.10) or Away jobs (T-280.9). Opening a chat closes it. */
  const [page, setPage] = useState<"metrics" | "jobs" | null>(null);
  const jobs = useJobs(coreOn, (job) => {
    const np = prefsRef.current;
    if (np.notifyDone || np.flashTaskbar) void window.silence.notifyDone?.(t("jobs.notify", { title: job.title }), { notify: np.notifyDone, flash: np.flashTaskbar }).catch(() => undefined);
  });
  const [remoteOpen, setRemoteOpen] = useState(false);
  const closeRemote = useCallback(() => setRemoteOpen(false), []);
  /** It opened by itself, for a phone that asks: then it goes with the question, unless the user has used it. */
  const remoteAuto = useRef(false);
  const remote = useRemote(coreOn, (asking) => {
    if (!asking) {
      if (remoteAuto.current) setRemoteOpen(false);
      remoteAuto.current = false;
      return;
    }
    // Settings → Phone shows the same panel.
    if (!remoteOpen && !document.querySelector(".set-dialog .remote")) {
      remoteAuto.current = true;
      setRemoteOpen(true);
    }
    const np = prefsRef.current;
    if (np.notifyPermission || np.flashTaskbar) void window.silence.notifyPermission?.(askText(asking.device, t), { notify: np.notifyPermission, flash: np.flashTaskbar }).catch(() => undefined);
  });
  /** Claude desktop / terminal sessions for the history panel, and the one open read-only. */
  const [externalItems, setExternalItems] = useState<ExternalItem[]>([]);
  const [externalView, setExternalView] = useState<ExternalItem | null>(null);
  /** An AI that works for the open chat's AI, read in place of the conversation (T-372.7). */
  const [childOpen, setChildOpen] = useState<OpenChildAi | null>(null);
  const childAis = useChildAis(coreOn);
  /** "Record a lesson" dialog for one turn (roadmap 1.9); null = closed. */
  const [lessonFor, setLessonFor] = useState<{ user: string; answer: string } | null>(null);
  /** What sessions actually get: an unavailable pick (Ask/Bypass without the core) runs as Auto. */
  const permEff = effectivePermMode(permMode, coreOn, bypassEnabled);
  /** Session whose permission card the composer is answering with a note ("Deny with a note"). */
  const [noteFor, setNoteFor] = useState<string | null>(null);
  /** Note to send as the next message once the denied turn has stopped. */
  const pendingNoteRef = useRef<{ sid: string; text: string; images?: string[]; from?: number } | null>(null);

  const termRef = useRef<HTMLDivElement | null>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  /** Terminal output per chat (T-099), replayed into the one xterm when a chat becomes active. */
  const termBufs = useRef(new TerminalBuffers());
  /** Commands run from cards (T-394); the terminal shows one of them, or the chat's shell (""). */
  const [commandRuns] = useState(() => new CommandRuns((method, params) => window.silence.rpc(method, params)));
  const [termRun, setTermRun] = useState("");
  const termRunRef = useRef("");
  termRunRef.current = termRun;
  /** Size of the pane's xterm for a new shell (T-080); 100×16 before the terminal exists. */
  const termSize = () => ({ cols: term.current?.cols || 100, rows: term.current?.rows || 16 });
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  /** Đổi session đang xem và cập nhật ref ngay — sự kiện tới trước lần render kế tiếp không rơi nhầm thread. */
  const switchSession = (id: string) => {
    sessionIdRef.current = id;
    setSessionId(id);
  };
  /** Per-session turn bookkeeping (start time, files of the turn, thinking start, prompt, mode). */
  const tracksRef = useRef(new Map<string, TurnTrack>());
  const threadCli = (sid: string): CliId => threadsRef.current.find((x) => x.sessionId === sid)?.cli ?? OLD_CHAT_AI;
  const trackOf = (sid: string): TurnTrack => {
    let tr = tracksRef.current.get(sid);
    if (!tr) {
      tr = { startedAt: 0, files: [], thoughtAt: 0, prompt: "", mode: "agent" };
      tracksRef.current.set(sid, tr);
    }
    return tr;
  };
  const runsRef = useRef(runs);
  runsRef.current = runs;
  /** Ask the core again for the turns running and the cards waiting (T-213); set by the event effect. */
  const resyncRef = useRef<() => void>(() => undefined);
  /** Chat whose history is being summarized (`session.summarize`, T-103.13): busy like a running turn. */
  const [summarizing, setSummarizing] = useState<string | null>(null);
  /** Chats whose AI compacts its session (`session.compact`, T-344): busy as well. */
  const [compacting, setCompacting] = useState<string[]>([]);
  /** The open chat is running a turn (or a summary); `anyBusy` = some chat is. */
  const busy = Boolean(runs[sessionId]) || summarizing === sessionId || compacting.includes(sessionId);
  const anyBusy = Object.keys(runs).length > 0;
  const run: RunMeter | null = runs[sessionId] ?? null;
  const perm: Perm | null = perms[sessionId] ?? null;
  const question: QuestionReq | null = questions[sessionId] ?? null;
  const plan: string | null = plans[sessionId] ?? null;
  /** Start / update / end the run pulse of one session. */
  const startRunFor = (sid: string, at: number) => setRuns((all) => ({ ...all, [sid]: startRun(at) }));
  const updateRunFor = (sid: string, fn: (m: RunMeter | null) => RunMeter | null) =>
    setRuns((all) => {
      const next = fn(all[sid] ?? null);
      if (!next) {
        const { [sid]: _gone, ...rest } = all;
        return rest;
      }
      return { ...all, [sid]: next };
    });
  const endRunFor = (sid: string) => {
    tracksRef.current.delete(sid);
    updateRunFor(sid, () => null);
  };
  /** A chat that is gone for good (deleted, T-192): drop its run and anything it was still waiting on. */
  const forgetSession = (sid: string) => {
    commandRuns.drop(sid);
    endRunFor(sid);
    setPermFor(sid, null);
    setQuestionFor(sid, null);
    setPlanFor(sid, null);
  };
  /** A session id replaced mid-send (Engine restarted): keep its run and track under the new id. */
  const rekeyRun = (oldId: string, newId: string) => {
    const tr = tracksRef.current.get(oldId);
    if (tr) {
      tracksRef.current.delete(oldId);
      tracksRef.current.set(newId, tr);
    }
    setRuns((all) => {
      if (!(oldId in all)) return all;
      const { [oldId]: m, ...rest } = all;
      return { ...rest, [newId]: m! };
    });
  };
  const lastPromptRef = useRef("");
  /** Thread đã gửi `chat.title` trong phiên này — chống gọi trùng / gọi lại sau lỗi. */
  const titleRequestedRef = useRef(new Set<string>());
  /** Mode của lượt đang chạy (để ghi nhãn mode vào dòng route). */
  const [termEl, setTermEl] = useState<HTMLDivElement | null>(null);
  /** The diff card in the chat was opened: the Changes tab goes to that edit. */
  const [pickLatest, setPickLatest] = useState("");
  const [changesScope, setChangesScope] = useState<ChangesScope>("chat");
  /** The file on screen in the Changes tab. */
  const [changedShown, setChangedShown] = useState<string | null>(null);
  const [threads, setThreads] = useState<ChatThread[]>(() => loadThreads());
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const activeThread = threads.find((x) => x.id === activeThreadId);
  /** The open chat has had a message, even if rewound to empty since (T-156). */
  const activeStarted = lines.length > 0 || Boolean(activeThread?.started);
  const activeStartedRef = useRef(activeStarted);
  activeStartedRef.current = activeStarted;
  /** Pick while no chat is open (T-132); a new chat starts on it, else on the Settings default. */
  const [draftPick, setDraftPick] = useState<ChatPick | null>(null);
  /** AI · model · effort of the open chat (T-132): each chat keeps its own. */
  useAis(); // what is read from the list below is read again when it changes
  const usual = usualPick(prefs.newChatPick);
  const pick = activeThread ? threadPick(activeThread, usual) : usualPick(draftPick ?? usual);
  const { model, effort } = pick;
  /** AI of the open chat (T-103.5). */
  const activeCli: CliId = pick.cli;
  /** It was removed or has to be checked: every way to send asks this first (T-367.3), before anything is cut or taken out of the box. */
  const goneAi = isGone(activeCli);
  const models = modelsByCli[activeCli] ?? [];
  function setPick(next: ChatPick) {
    if (activeThread) patchThread(activeThread.id, next);
    else setDraftPick(next);
  }
  /** AIs that review the open chat (T-133); with no chat open, the list a new chat will start with. */
  const [draftReviewers, setDraftReviewers] = useState<ReviewerPick[] | null>(null);
  /** As they are now: a new chat takes them when its session is there, a while after the click (T-372.5). */
  const draftRef = useRef({ pick: draftPick, reviewers: draftReviewers });
  draftRef.current = { pick: draftPick, reviewers: draftReviewers };
  const reviewers = activeThread ? threadReviewers(activeThread) : (draftReviewers ?? prefs.newChatReviewers);
  function setReviewers(next: ReviewerPick[]) {
    if (activeThread) patchThread(activeThread.id, { reviewers: next });
    else setDraftReviewers(next);
  }
  function setModel(m: string) {
    setPick({ ...pick, model: m, effort: normalizeEffort(pick.effort, m, models) });
  }
  function setEffort(e: Effort) {
    setPick({ ...pick, effort: e });
  }
  /** Which AI is out of quota, for the whole app (T-103.7); `quotaNow` moves on at each reset time. */
  const [quota, setQuota] = useState<QuotaMap>(() => loadQuota());
  /** How much each AI has used, for the ring under the chat list (T-372.15). */
  const [quotaUse, setQuotaUse] = useState<UseMap>(loadUse);
  const [quotaNow, setQuotaNow] = useState(() => Date.now());
  /** Bars the user closed: AI → `at` of the report it closed (a newer report shows the bar again). */
  const [quotaHidden, setQuotaHidden] = useState<Record<string, number>>({});
  useEffect(() => {
    saveQuota(quota);
    saveUse(quotaUse);
    setQuotaNow(Date.now());
  }, [quota, quotaUse]);
  // One reset after the other: each time it fires, the next one is planned (`quotaNow`).
  useEffect(() => {
    const now = Date.now();
    const next = Math.min(nextReset(quota, now) ?? Infinity, nextExpiry(quotaUse, now) ?? Infinity);
    if (next === Infinity) return;
    // setTimeout overflows past ~24.8 days; a later reset is checked again then.
    const id = window.setTimeout(() => setQuotaNow(Date.now()), Math.min(next - now + 500, 2 ** 31 - 1));
    return () => window.clearTimeout(id);
  }, [quota, quotaUse, quotaNow]);
  /** The open chat's AI is out: its other saved accounts, offered in the bar (T-227.2). */
  const [quotaAccounts, setQuotaAccounts] = useState<{ cli: CliId; list: AccountView[] } | null>(null);
  const [accountSwitch, setAccountSwitch] = useState<{ cli: CliId; busy: boolean; error: string } | null>(null);
  const activeOutAt = coreOn ? outNow(quota, activeCli, quotaNow)?.at : undefined;
  const settingsOpen = settings !== null;
  /** Bumped when an added account is saved, which can be after Settings closed. */
  const [accountsAdded, setAccountsAdded] = useState(0);
  useEffect(
    () =>
      window.silence?.onEvent((payload) => {
        if ((payload as { accounts_login?: AccountsLoginEvent }).accounts_login?.status === "done") setAccountsAdded((n) => n + 1);
      }),
    [],
  );
  // The AIs there are (T-367.3): main sends the list when a core comes up and when it changes; a page that was reloaded asks.
  useEffect(
    () =>
      window.silence?.onEvent((payload) => {
        setAis((payload as { ais?: unknown }).ais);
        onAiEvent(payload);
      }),
    [],
  );
  useEffect(() => {
    if (coreOn) void window.silence?.rpc("ai.list").then(setAis, () => undefined);
  }, [coreOn]);
  useEffect(() => {
    setQuotaAccounts(null);
    setAccountSwitch((s) => (s?.busy ? s : null));
    // Read again when Settings closes: an account may have been added there.
    if (activeOutAt === undefined || settingsOpen) return;
    let live = true;
    window.silence
      ?.rpc("accounts.list")
      .then((r) => {
        const c = (r as AccountsListResult).clis.find((x) => x.cli === activeCli);
        if (live && c?.supported) setQuotaAccounts({ cli: activeCli, list: otherAccounts(c, t) });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [activeCli, activeOutAt, settingsOpen, accountsAdded]);
  const onAccountSwitched = (cli: CliId) => {
    setQuota((m) => clearCli(m, cli));
    setQuotaUse((m) => clearCli(m, cli));
    setContextTick((n) => n + 1);
  };
  async function applyAccount(cli: CliId, id: string) {
    setAccountSwitch({ cli, busy: true, error: "" });
    try {
      await window.silence.rpc("accounts.switch", { cli, id });
      onAccountSwitched(cli);
      setAccountSwitch(null);
    } catch (e) {
      setAccountSwitch({ cli, busy: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  /** Sửa `lines` của thread có session `sid`: thread đang mở → state `lines`; thread nền → bản lưu trong `threads`. */
  const linesFor = (sid: string, fn: (xs: ChatLine[]) => ChatLine[]) => {
    if (!sid || sid === sessionIdRef.current) setLines(fn);
    else
      setThreads((xs) =>
        xs.map((x) => {
          if (x.sessionId !== sid) return x;
          const next = fn(x.lines);
          return { ...x, lines: next, updatedAt: activityAt(next, x.updatedAt) };
        }),
      );
  };
  // Id ảnh không còn trong IndexedDB: không hỏi lại mỗi lần `lines` đổi (stream token).
  const missedImagesRef = useRef(new Set<string>());
  /** Folder in which a new chat is being made (T-370): the screen is already the new chat's, and Send waits for its session. "" = none. */
  const [starting, setStartingState] = useState("");
  const startingRef = useRef("");
  /** Which "New chat" is the last one: only that one may say how it went. */
  const startNoRef = useRef(0);
  const setStarting = (dir: string) => {
    startingRef.current = dir;
    setStartingState(dir);
  };
  /** Why no chat could be made, said where the chat would be. */
  const [noChat, setNoChat] = useState<{ dir: string; why: string } | null>(null);
  /** A chat the user archived a moment ago: Undo puts it back as it was (T-372.3). */
  const [undoArc, setUndoArc] = useState<PutAway | null>(null);
  /** Chat vừa xoá, còn hoàn tác được (toast). `index` = chỗ cũ trong danh sách. */
  const [undoDel, setUndoDel] = useState<Deleted | null>(
    null,
  );
  const undoDelRef = useRef(undoDel);
  undoDelRef.current = undoDel;
  /** Chats that just went to Archived by themselves (T-351.4), until the notice closes. */
  const [autoArchived, setAutoArchived] = useState<string[]>([]);
  /** Worktree của chat vừa xoá mà lõi giữ lại vì còn việc dở (T-146). */
  const [keptWt, setKeptWt] = useState<{ title: string; path: string; reason: KeptReason } | null>(null);
  /** Hộp xác nhận chung (thay window.confirm): `askConfirm` trả Promise<boolean>. */
  /** Ctrl+K quick open (T-224). */
  const [quickOpen, setQuickOpen] = useState(false);
  const quickLast = useRef<QuickLast>({ query: "", key: null });
  const [confirmReq, setConfirmReq] = useState<(ConfirmRequest & { resolve: (ok: boolean) => void }) | null>(null);
  function askConfirm(req: ConfirmRequest): Promise<boolean> {
    return new Promise((resolve) => setConfirmReq({ ...req, resolve }));
  }
  const answerConfirm = (ok: boolean) => {
    setConfirmReq((c) => {
      c?.resolve(ok);
      return null;
    });
  };
  /** Rewind dialog (T-103.14): `askRewind` resolves with the user's pick, `null` = cancelled. */
  const [rewindReq, setRewindReq] = useState<(Omit<RewindDialogProps, "onResult"> & { resolve: (c: RewindChoice | null) => void }) | null>(
    null,
  );
  function askRewind(req: Omit<RewindDialogProps, "onResult">): Promise<RewindChoice | null> {
    return new Promise((resolve) => setRewindReq({ ...req, resolve }));
  }
  const answerRewind = useCallback((c: RewindChoice | null) => {
    setRewindReq((r) => {
      r?.resolve(c);
      return null;
    });
  }, []);
  /** Last code rewind of a chat: what it did, and whether "Undo rewind" still works (until the next message). */
  /** The chat in which a button under the answer came too late (T-390), until the next message. */
  const [replyOver, setReplyOver] = useState<string | null>(null);
  const [rewound, setRewound] = useState<Rewound | null>(null);
  /** Message search hit to scroll to once its chat is open (T-180). */
  const [hitReveal, setHitReveal] = useState<Reveal | null>(null);
  /** Bumped by every rewind, undo and turn here: a `session.rewind_state` answer asked before one is stale. */
  const rewindSeqRef = useRef(0);
  /** Hoàn tác chat đang mở: chờ `threads` có lại thread rồi mới mở nó. */
  const reopenRef = useRef("");
  activeThreadRef.current = activeThreadId;
  /** Title of the open chat, for the "agent finished" notice. */
  const threadTitleRef = useRef("");
  threadTitleRef.current = threads.find((x) => x.id === activeThreadId)?.title ?? "";
  const spend = spendByThread[activeThreadId] ?? EMPTY_SPEND;
  /** How full each AI of the open chat is (`session.context`, T-343); `contextTick` asks again. */
  const [contextUsage, setContextUsage] = useState<ContextUsage[]>([]);
  const [contextTick, setContextTick] = useState(0);
  /** The block at the top of the history column (T-351.2): also read again after a rewind, which both counters tell. */
  const overview = useChatOverview({ on: coreOn, sessionId, busy, folder: folders[sessionId], tick: fileTick + contextTick });

  // Is the TS core running? Main answers locally (`core.status`); an old main without it means no.
  useEffect(() => {
    let live = true;
    window.silence
      ?.rpc("core.status", {})
      .then((r) => live && applyCoreState(r as { running?: boolean } | null))
      .catch(() => live && setCoreOn(false));
    return () => {
      live = false;
    };
  }, []);

  // Turns at once (Settings → General) for the core's queue.
  useEffect(() => {
    if (coreOn) void window.silence?.rpc("core.set_limit", { max: prefs.maxConcurrent }).catch(() => undefined);
  }, [coreOn, prefs.maxConcurrent]);
  // What the picker and Settings show for the open chat, sent whenever they change: a turn sent from the phone
  // carries none of them, and must not fall back to the chat's old or default model (T-015).
  const reviewersKey = JSON.stringify(reviewers);
  useEffect(() => {
    if (!coreOn || !sessionId || goneAi) return;
    void window.silence
      ?.rpc("session.turn_defaults", { session_id: sessionId, cli: activeCli, ...promptPick(pick), auto_review: prefs.autoReview, reviewers })
      .catch(() => undefined); // a chat not open in the core (history only) has nothing to update
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `pick` / `reviewers` are new objects each render
  }, [coreOn, sessionId, activeCli, goneAi, pick.model, pick.effort, prefs.autoReview, reviewersKey]);
  // The same for a chat made on the phone (T-327.5): it starts on what a new chat here starts on.
  const usualReviewers = JSON.stringify(prefs.newChatReviewers);
  useEffect(() => {
    if (!coreOn) return;
    void window.silence
      ?.rpc("session.turn_defaults", { cli: usual.cli, ...promptPick(usual), auto_review: prefs.autoReview, reviewers: prefs.newChatReviewers })
      .catch(() => undefined); // an older core
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `usual` is a new object with every change of the settings
  }, [coreOn, usual.cli, usual.model, usual.effort, prefs.autoReview, usualReviewers]);

  // What the open chat's worktree changed: read when it opens, after each turn, and when the user comes back (they may have solved a conflict by hand).
  const [wtTick, setWtTick] = useState(0);
  /** Goes up when a merge or discard starts and ends: an answer asked for before that is about files that are no longer so. */
  const wtGen = useRef(0);
  useEffect(() => {
    const again = () => setWtTick((n) => n + 1);
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, []);
  useEffect(() => {
    if (!coreOn || !sessionId || busy) return;
    let live = true;
    const gen = wtGen.current;
    window.silence
      .rpc("worktree.status", { session_id: sessionId })
      .then((r) => {
        const x = r as { files?: WorktreeFile[]; commits?: number; unmerged?: string[]; worktree?: WorktreeView | null };
        if (!live || gen !== wtGen.current) return;
        // The page was loaded again, or the app started: it does not know the chat's worktree yet.
        const own = x.worktree;
        if (!own) return setWtStatus(null);
        setWorktrees((all) => (all[sessionId] ? all : { ...all, [sessionId]: own }));
        setWtStatus({ sid: sessionId, files: x.files ?? [], commits: x.commits ?? 0, unmerged: x.unmerged ?? [] });
        // New changes after a merge: Merge is back for them.
        if (x.files?.length) setWtMerges((all) => (all[sessionId]?.outcome.ok ? Object.fromEntries(Object.entries(all).filter(([sid]) => sid !== sessionId)) : all));
      })
      .catch(() => live && setWtStatus(null));
    return () => {
      live = false;
    };
  }, [coreOn, sessionId, busy, worktrees[sessionId], wtTick]);
  // A merge that failed is about the files as they were: a new turn changes them.
  useEffect(() => {
    setWtMerges((all) => {
      const keep = Object.entries(all).filter(([sid, m]) => m.outcome.ok || !runs[sid]);
      return keep.length === Object.keys(all).length ? all : Object.fromEntries(keep);
    });
  }, [runs]);

  // "Undo rewind" when a chat is opened again, also after a restart (T-121): the core reads `chat.jsonl`.
  useEffect(() => {
    if (!coreOn || !sessionId || busy) return;
    const sid = sessionId;
    const seq = rewindSeqRef.current;
    let live = true;
    window.silence
      .rpc("session.rewind_state", { session_id: sid })
      .then((r) => {
        if (!live || seq !== rewindSeqRef.current) return;
        const undo = (r as { undo?: { restored: number; removed: number } | null } | null)?.undo ?? null;
        setRewound((cur) => mergeRewindState(cur, sid, undo, (u) => t("rewind.done", u)));
      })
      .catch(() => undefined); // old core, or a chat the core no longer has
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coreOn, sessionId, busy]);

  // Outside Claude sessions for the history panel (core only); refreshed when the workspace changes.
  useEffect(() => {
    if (!coreOn) {
      setExternalItems([]);
      return;
    }
    let live = true;
    window.silence
      .rpc("session.external", { limit: 100 })
      .then((r) => live && setExternalItems(((r as { sessions?: ExternalItem[] }).sessions ?? []) as ExternalItem[]))
      .catch(() => live && setExternalItems([]));
    return () => {
      live = false;
    };
  }, [coreOn, workspace]);

  // The browser belongs to the session: another chat shows nothing until its agent opens a page.
  useEffect(() => setBrowserView(null), [sessionId]);

  // After a page load the selector takes the mode of the first chat opened (T-216), so typed feedback does
  // not run in Agent. Once only: switching chats afterwards leaves the selector as it is.
  useEffect(() => {
    if (!restoredModes || !sessionId || modeSettledRef.current) return;
    modeSettledRef.current = true;
    const open = restoredModes.find((m) => m.session_id === sessionId);
    if (open) setModeState(open.mode);
  }, [restoredModes, sessionId]);

  /** `n` = the last question; its answer counts until the next one or another chat, also when a turn started meanwhile. */
  const contextAsked = useRef({ tick: 0, n: 0 });
  useEffect(() => {
    contextAsked.current.n++;
    setContextUsage([]);
  }, [sessionId]);
  useEffect(() => window.silence?.onEvent((p) => (p as { context_changed?: unknown }).context_changed && setContextTick((n) => n + 1)), []);

  // Asked again when the session, mode, model or AI changes, when a turn ends, when the user comes back, and on `contextTick` (also mid-turn).
  useEffect(() => {
    const asked = contextAsked.current;
    if (!sessionId || !window.silence || (busy && asked.tick === contextTick)) return;
    asked.tick = contextTick;
    const n = ++asked.n;
    const show = (ais: ContextUsage[] = []) => n === asked.n && setContextUsage(ais);
    window.silence.rpc("session.context", { session_id: sessionId }).then((r) => show((r as { ais?: ContextUsage[] }).ais), () => show());
  }, [sessionId, busy, mode, model, activeCli, contextTick, wtTick]);

  useEffect(() => {
    applyAppearance(appearance);
    saveAppearance(appearance);
    if (appearance.theme !== "auto") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => applyAppearance(appearance);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [appearance]);

  useEffect(() => {
    savePrefs(prefs);
  }, [prefs]);

  // Settings → Dữ liệu → Giữ lịch sử chat: dọn một lần khi mở Studio (chat đã ghim luôn giữ).
  useEffect(() => {
    const days = prefs.retentionDays;
    if (!days) return;
    const { removed } = pruneThreads(threads, days, Date.now());
    if (removed.length) {
      const gone = new Set(removed.map((t) => t.id));
      setThreads((xs) => xs.filter((t) => !gone.has(t.id)));
    }
    void window.silence
      ?.rpc("session.prune", { older_than_days: days, keep: pinnedSessionIds(threads) })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once at startup
  }, []);

  useEffect(() => {
    if (!panelOpen) {
      opening.cancel(); // a file still being read does not open the pane again
      setPaneMax(false);
      setHistoryKept(false);
    }
  }, [panelOpen]);

  useEffect(() => {
    const onResize = () => setWinWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    localStorage.setItem(PANE_BY_CHAT_KEY, savePaneByChat(paneChats));
  }, [paneChats]);

  useEffect(() => {
    for (const k of [...LEGACY_PANE_KEYS, ...LEGACY_COLUMN_KEYS, "silence.shell.view", "silence.shell.openTabs"]) localStorage.removeItem(k);
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => localStorage.setItem("silence.shell.paneWidth", String(paneWidth)), 200);
    return () => window.clearTimeout(id);
  }, [paneWidth]);

  // Back from another app (an editor, a terminal): files may have changed, read git labels again.
  useEffect(() => {
    const onFocus = () => setGitTick((n) => n + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  // App shortcuts pressed while the Preview page had focus come back from main: replay them here.
  useEffect(
    () =>
      window.silence?.preview?.onKey((k) => {
        window.dispatchEvent(new KeyboardEvent("keydown", { code: k.code, ctrlKey: k.ctrl, shiftKey: k.shift, altKey: k.alt, bubbles: true }));
      }),
    [],
  );

  useEffect(() => {
    localStorage.setItem("silence.shell.chats", historyHidden ? "0" : "1");
  }, [historyHidden]);

  useEffect(() => {
    localStorage.setItem("silence.shell.details", detailsOn ? "1" : "0");
  }, [detailsOn]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      localStorage.setItem("silence.shell.chatsWidth", String(chatsWidth));
      localStorage.setItem("silence.shell.detailsWidth", String(detailsWidth));
    }, 200);
    return () => window.clearTimeout(id);
  }, [chatsWidth, detailsWidth]);

  useEffect(() => {
    if (activeThreadId) localStorage.setItem(OPEN_CHAT_KEY, activeThreadId);
  }, [activeThreadId]);

  useEffect(() => {
    if (workspace) localStorage.setItem("silence.shell.workspace", workspace);
  }, [workspace]);

  // Persist history debounced: `threads` changes on every streamed token, and serializing every
  // chat synchronously each time blocked the UI thread. Flush on hide/close so nothing is lost.
  const threadsToSaveRef = useRef<ChatThread[] | null>(null);
  useEffect(() => {
    const flush = () => flushHistory(threadsToSaveRef, syncedRef);
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      document.removeEventListener("visibilitychange", onHide);
      flush();
    };
  }, []);
  useEffect(() => {
    threadsToSaveRef.current = threads;
    const id = window.setTimeout(() => flushHistory(threadsToSaveRef, syncedRef), 800);
    return () => window.clearTimeout(id);
  }, [threads]);

  // Dọn ảnh IndexedDB của thread đã xoá — một lần lúc mở app.
  useEffect(() => {
    void pruneImages(referencedImageIds(threads));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Thread mở lại từ lịch sử chỉ có `imageIds`: lấy ảnh từ IndexedDB rồi điền vào.
  useEffect(() => {
    if (!lines.some((l) => needsHydrate(l, missedImagesRef.current))) return;
    let alive = true;
    void hydrateImages(lines, missedImagesRef.current).then((next) => {
      if (alive && next !== lines) setLines((cur) => (cur === lines ? next : cur));
    });
    return () => {
      alive = false;
    };
  }, [lines]);

  useEffect(() => {
    if (!activeThreadId) return;
    setThreads((xs) => xs.map((t) => (t.id === activeThreadId ? syncThread(t, lines, sessionId) : t)));
  }, [lines, sessionId, activeThreadId]);

  // Tên chat: một lần, sau khi lượt đầu có câu trả lời, lấy tên Claude tự đặt (`chat.title` → `session.title`,
  // không gọi model; T-251 gỡ công tắc Settings vì nó không còn tác dụng). Lỗi thì giữ tiêu đề tạm.
  useEffect(() => {
    if (busy || !activeThreadId) return;
    const t = threads.find((x) => x.id === activeThreadId);
    if (!t || t.titleSource === "ai" || t.titleSource === "user") return;
    if (titleRequestedRef.current.has(t.id)) return;
    const ex = firstExchange(lines);
    if (!ex) return;
    titleRequestedRef.current.add(t.id);
    void requestTitle(t.id, sessionId, ex.user, ex.reply);
  }, [busy, activeThreadId, lines, threads, sessionId]);

  // The start: the last chat, else a new one, for which the core has to run.
  const [toOpen] = useState(chatsToOpen);
  const [back] = useState(goesBack);
  useEffect(() => {
    sessionStorage.setItem(LIVE_KEY, "1");
    const first = toOpen.map((id) => threads.find((x) => x.id === id && !x.archived)).find(Boolean);
    if (first) showThread(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once at startup
  }, []);
  /** Nothing to open: a new chat, once the core has told which chats it has (it may know of one that the saved list lost). */
  const startedRef = useRef(false);
  const openFirst = () => {
    if (startedRef.current) return;
    startedRef.current = true;
    if (!activeThreadRef.current && !startingRef.current && !reopenRef.current && workspaceRef.current) void newChat(undefined, { again: true });
  };

  useEffect(() => {
    if (!window.silence) {
      setLines([{ kind: "sys", text: t("app.noPreload") }]);
      return;
    }
    /** Live events seen while a `session.pending` call is out, one list per call (T-213). */
    const marks = new Set<LiveMark[]>();
    const handle = (payload: unknown): void => {
      // The core process stopped or came back (T-155, from main). Turns and approval cards of a stopped core
      // are gone with it: end each running turn with an error, drop every card.
      const coreState = (payload as { core_state?: { running?: boolean; restarting?: boolean; code?: number } }).core_state;
      if (coreState) {
        applyCoreState(coreState);
        if (!coreState.running) {
          for (const sid of Object.keys(runsRef.current)) handle({ session_id: sid, event: { type: "error", message: t("core.turnLost") } });
          setPerms({});
          setQuestions({});
          commandRuns.coreGone();
        } else void resync(false); // what the phone had waiting is held now
        return;
      }
      // PRs the chats opened (T-101): main forwards `pr.changed` and its own `pr.list` on each core start.
      const prChanged = (payload as { pr_changed?: { prs?: PrInfo[] } }).pr_changed;
      if (prChanged) {
        if (Array.isArray(prChanged.prs)) {
          prsToldRef.current++;
          setPrs(prChanged.prs);
        }
        return;
      }
      const shown = payload as { window_hidden?: boolean; window_shown?: { hidden_ms: number } };
      if (shown.window_hidden) hiddenRef.current = true;
      if (shown.window_shown) {
        hiddenRef.current = false;
        windowShownRef.current(shown.window_shown.hidden_ms);
      }
      // `seq`: the core's event number (T-213). `replay`: a card restored after the page reloaded, not a new one.
      const p = payload as { session_id?: string; event?: SessionEvent; seq?: number; replay?: boolean };
      const ev = p.event;
      if (!ev) return;
      if (marks.size) {
        // An event without a number (main's own notices) counts as newer than any answer.
        const mark = { seq: typeof p.seq === "number" ? p.seq : Infinity, session_id: p.session_id ?? "", type: ev.type, request_id: (ev as { request_id?: string }).request_id };
        for (const m of marks) m.push(mark);
      }
      if (ev.type === "chat_opened") {
        if (p.session_id) addOpened(p.session_id, ev);
        return;
      }
      if (ev.type === "waiting") {
        if (p.session_id && ev.messages.some((m) => !m.held)) keepWritten(p.session_id);
        if (p.session_id) setWaiting((all) => ({ ...all, [p.session_id!]: ev.messages }));
        return;
      }
      if (ev.type === "background") {
        if (p.session_id) overview.noteBackground(p.session_id, ev.background);
        return;
      }
      // Quota belongs to the account, not the chat: every chat's report counts, side runs included (T-103.7).
      if (ev.type === "quota") {
        setQuota((m) => applyQuota(m, ev, Date.now()));
        setQuotaUse((m) => applyUse(m, ev, Date.now()));
        return;
      }
      // Terminal output is kept per chat, background chats included (T-099); only the open chat's is drawn.
      if (ev.type === "terminal") {
        if (!p.session_id) return;
        if (ev.run_id) {
          commandRuns.output(p.session_id, ev.run_id, ev.data, ev.tail);
          if (p.session_id === sessionIdRef.current && ev.run_id === termRunRef.current) term.current?.write(ev.data);
          return;
        }
        const data = ev.data.replace(/\n/g, "\r\n");
        termBufs.current.append(p.session_id, data);
        if (p.session_id === sessionIdRef.current && !termRunRef.current) term.current?.write(data);
        return;
      }
      if (ev.type === "terminal_exit") {
        if (p.session_id) commandRuns.exit(p.session_id, ev.run_id, { code: ev.code, ms: ev.ms, ...(ev.stopped ? { stopped: true } : {}) });
        return;
      }
      // Lỗi cấp Engine/Sidecar không có session_id: gán cho lượt đang chạy duy nhất, không thì tab đang mở.
      const running = Object.keys(runsRef.current);
      const sid = p.session_id || (running.length === 1 ? running[0]! : "") || sessionIdRef.current || "";
      // `here`: thread đang mở. `bg`: thread khác (đang chạy song song, hoặc vừa rời đi) — vẫn ghi vào thread đó.
      if (ev.type === "user_prompt") keepWritten(sid);
      // `gone`: deleted, and Undo can still bring it back: how its turn ends is written into that copy (T-351.5).
      const gone = undoDelRef.current?.thread.sessionId === sid ? undoDelRef.current.thread : undefined;
      const here = !gone && (!sid || sid === sessionIdRef.current);
      if (sid && ev.type === "error") commandRuns.failed(sid);
      const bg = !here && (Boolean(gone) || threadsRef.current.some((x) => x.sessionId === sid));
      if (!here && !bg) {
        // A chat deleted mid-turn (T-192) is no longer in the list, but its turn can still end: let it end the run.
        if (ev.type === "done" || ev.type === "error") forgetSession(sid);
        return;
      }
      const tr = trackOf(sid);
      const bgThread = bg ? (gone ?? threadsRef.current.find((x) => x.sessionId === sid)) : undefined;
      const setLines = (fn: (xs: ChatLine[]) => ChatLine[]) => {
        if (here) setLinesState(fn);
        else if (gone) setUndoDel((u) => (u?.thread.sessionId === sid ? { ...u, thread: { ...u.thread, lines: fn(u.thread.lines) } } : u));
        else
          setThreads((xs) =>
            xs.map((x) => {
              if (x.sessionId !== sid) return x;
              const next = fn(x.lines);
              return { ...x, lines: next, updatedAt: activityAt(next, x.updatedAt) };
            }),
          );
      };
      /** Thread chạy nền có việc cho user (xong, lỗi, chờ duyệt): chấm unread trên lịch sử. */
      const flagBg = () => {
        // The open chat too while the window is hidden: nobody saw it, and another screen may be there when the user is back.
        const unseen = here && hiddenRef.current ? activeThreadRef.current : "";
        if (unseen) unseenRef.current = unseen;
        const id = bgThread?.id ?? unseen;
        if (id) setThreads((xs) => xs.map((x) => (x.id === id ? { ...x, unread: true } : x)));
      };
      if (ev.type === "token" || ev.type === "thinking" || ev.type === "tool_start" || ev.type === "tool_end") {
        setLines(liveLine(ev, tr));
        if (ev.type === "tool_end" && here) overview.soon(sid || sessionIdRef.current); // it may have made a file, or changed the branch
      } else if (ev.type === "steps") {
        const thoughtStart = ev.clock ? 0 : tr.thoughtAt; // new times only: the AI may still be thinking
        if (!ev.clock) tr.thoughtAt = 0;
        setLines((xs) => putSteps(thoughtStart ? sealThoughtMs(xs, thoughtStart) : xs, ev));
      } else if (ev.type === "file_blocked") {
        setLines((xs) => [...xs, { kind: "blocked_file", path: ev.path, reason: ev.reason, by: ev.by }]);
      } else if (ev.type === "route") {
        const label = ev.model_id;
        setLines((xs) => [
          ...xs,
          {
            kind: "route",
            text: routeText(tr.mode, ev.task_class, ev.model_id),
            model: label,
            slot: ev.slot || undefined,
            escalated: ev.escalated || undefined,
            reason: ev.reason,
            purpose: ev.task_class,
          },
        ]);
      } else if (ev.type === "plan") {
        setPlanFor(sid || sessionIdRef.current, ev.markdown);
        flagBg();
      } else if (ev.type === "diff") {
        const fileDiff = { path: ev.path, before: ev.before, after: ev.after };
        tr.files = [...tr.files.filter((f) => f.path !== ev.path), fileDiff];
        // Thread nền: file vẫn vào checkpoint của lượt (track của session đó); không bật diff lên thread đang xem.
        if (here) setChatDiff({ sessionId: sid, diff: fileDiff });
      } else if (ev.type === "question") {
        const qsid = sid || sessionIdRef.current;
        if (here) setQuestionError(false);
        setQuestionFor(qsid, { session_id: qsid, request_id: ev.request_id, questions: ev.questions });
        flagBg();
        const np = prefsRef.current;
        if (!p.replay && (np.notifyPermission || np.flashTaskbar)) {
          void window.silence.notifyPermission?.(ev.questions[0]?.question ?? "", { notify: np.notifyPermission, flash: np.flashTaskbar }).catch(() => undefined);
        }
      } else if (ev.type === "question_resolved") {
        // Answered in another client (the phone) or here: close that card, with no "expired" note (T-015).
        if (questionsRef.current[sid]?.request_id === ev.request_id) setQuestionFor(sid, null);
      } else if (ev.type === "permission_expired") {
        // The core ended the card itself (countdown ran out, Stop): close it, with no "expired" note (T-193).
        if (permsRef.current[sid]?.request_id === ev.request_id) setPermFor(sid, null);
        resyncRef.current(); // it may have covered the card of another AI of this chat (T-372.7)
      } else if (ev.type === "worktree_split") {
        // The chat moved into its own worktree mid-turn, when the AI first changed something (T-228):
        // the chat details, file tree and diffs follow it.
        const w = ev.worktree;
        setWorktrees((all) => ({ ...all, [sid]: w }));
        setFolders((all) => ({ ...all, [sid]: ev.folder }));
        setOutputLog((xs) => [...xs.slice(-199), `[info] ${t("wt.log", { branch: w.branch, path: w.path })}`]);
        // The chat's terminal follows (T-229): the core restarts it when nothing was run in it, else it stays and a line says how to follow.
        void window.silence
          .rpc("terminal.start", { session_id: sid, if_missing: true, ...termSize() })
          .then((r) => {
            const note = splitTerminalNote(r as TerminalStartResult, ev.folder, t);
            if (!note) return;
            termBufs.current.append(sid, note);
            if (sid === sessionIdRef.current && !termRunRef.current) term.current?.write(note);
          })
          .catch(() => undefined);
      } else if (ev.type === "user_prompt") {
        // The phone sent this turn (T-015): show its message and the running state as if typed here.
        const at = Date.now();
        Object.assign(tr, { startedAt: at, files: [], thoughtAt: at, prompt: ev.request ? "" : ev.text, images: [], cli: threadCli(sid) }); // one with a request stays with the phone, or waits, when it fails
        setLines((xs) => [...xs, { kind: "user", text: ev.text, at, ...(ev.images ? { imageCount: ev.images, imageFrom: ev.image_from } : {}) }]);
        setPlanFor(sid, null);
        startRunFor(sid, at);
      } else if (ev.type === "images_numbered") {
        Object.assign(tr, { prompt: ev.text, imageFrom: ev.image_from });
        setLines((xs) => numbered(xs, ev.text, ev.image_from));
      } else if (ev.type === "mode_changed") {
        // Claude switched itself (EnterPlanMode, plan approved): the mode menu follows the open thread.
        if (here && (ev.mode === "plan" || ev.mode === "agent")) setMode(ev.mode);
      } else if (ev.type === "retrying") {
        updateRunFor(sid, (m) => setRetry(m, ev.retry));
      } else if (ev.type === "permission") {
        if (here) setPermError(false);
        setPermFor(sid || sessionIdRef.current, {
          session_id: sid || sessionIdRef.current,
          request_id: ev.request_id,
          name: ev.name,
          input: ev.input,
          reason: ev.reason,
          risk: ev.risk,
          ...(ev.preview ? { preview: ev.preview } : {}),
          ...(ev.edit_path ? { edit_path: ev.edit_path } : {}),
          // The core refuses a countdown card on its own and sends nothing: stop counting it as waiting then (T-177).
          ...(ev.risk?.countdown_s ? { expiresAt: Date.now() + ev.risk.countdown_s * 1000 } : {}),
        });
        flagBg();
        // Cửa sổ không ở phía trước thì báo ra desktop. Chỉ gửi lý do (không gửi lệnh). A restored card was told already.
        const np = prefsRef.current;
        if (!p.replay && (np.notifyPermission || np.flashTaskbar)) {
          void window.silence
            .notifyPermission?.(ev.risk?.reasons[0]?.title ?? ev.reason, { notify: np.notifyPermission, flash: np.flashTaskbar })
            .catch(() => undefined);
        }
      } else if (ev.type === "trace" && ev.event === "queued") {
        // More turns than the limit (Settings → General): this one waits for a free slot.
        const d = (ev.detail ?? {}) as { position?: number; limit?: number };
        setLines((xs) => [...xs, { kind: "sys", text: t("queue.waiting", { n: d.position ?? 1, limit: d.limit ?? 1 }) }]);
      } else if (ev.type === "trace" && ev.event === "snapshot_failed") {
        // The core could not take the turn's undo point (T-163): this turn cannot be undone for code.
        setLines((xs) => [...xs, { kind: "sys", text: t("snapshot.failed") }]);
      } else if (ev.type === "trace" && ev.event === "rule_save_failed") {
        // "Always allow / deny" could not save its rule (T-206): the step ran or was refused once, and the file needs fixing.
        setLines((xs) => [...xs, { kind: "sys", text: ruleSaveFailedText(ev.detail, t) }]);
      } else if (ev.type === "trace" && ev.event === "history_repaired") {
        // The core repaired the Claude history the API had rejected (T-172) before resuming it.
        const d = (ev.detail ?? {}) as { empty_text?: number; images?: number };
        setLines((xs) => [...xs, { kind: "sys", text: t("history.repaired", { empty: d.empty_text ?? 0, images: d.images ?? 0 }) }]);
      } else if (ev.type === "trace" && ev.event === "account_resume_failed") {
        // The AI's own session could not be reopened (T-227): a new one got the chat so far.
        const c = (ev.detail as { cli?: string } | undefined)?.cli;
        setLines((xs) => [...xs, { kind: "sys", text: t("accounts.resumeFailed", { cli: c ? aiName(c) : t("err.thisAi") }) }]);
      } else if (ev.type === "trace" && ev.event === "policy.blocked") {
        // Risk Engine chặn lệnh (tầng 3): biến bước "Running …" đang chạy thành "Blocked <lý do>".
        const step = blockedStep(ev.detail);
        if (step) {
          setLines((xs) => {
            const next = [...xs];
            const last = next[next.length - 1];
            if (last?.kind === "narrate") next[next.length - 1] = { kind: "narrate", ...step };
            else next.push({ kind: "narrate", ...step });
            return next;
          });
        }
      } else if (!here && ev.type === "browser") {
        // Browser hiển thị theo session đang mở.
      } else if (ev.type === "browser") {
        setBrowserView((prev) => applyBrowser(prev, ev));
      } else if (ev.type === "error") {
        const { files, thoughtAt: thoughtStart, startedAt: turnStart, images: lastImages = [] } = tr;
        setLines((xs) => {
          const sealed = thoughtStart ? sealThoughtMs(xs, thoughtStart) : xs;
          const withMeta = appendTurnMeta(sealed, turnStart, files);
          return [...withMeta, { kind: "error", message: ev.message, info: ev.error }];
        });
        const logLine = ev.error
          ? `[error] ${ev.error.code}: ${ev.error.detail}`
          : `[error] ${ev.message}`;
        setOutputLog((xs) => [...xs.slice(-199), logLine]);
        endRunFor(sid);
        if (here) {
          givenBackRef.current = { sid, text: againOf(tr).text, images: lastImages };
          // Giữ prompt: trả lại câu vừa gửi nếu composer đang trống. Không auto-retry.
          // Ảnh đi cùng câu của nó: đang có bản nháp khác thì không gắn ảnh cũ vào.
          giveBack(tr);
        }
        flagBg();
      } else if (ev.type === "verify") {
        // Checks after the turn (roadmap 1.8); a failing round is followed by the agent's fix.
        setLines((xs) => [
          ...xs,
          { kind: "verify", ok: ev.ok, round: ev.round, final: ev.final, source: ev.source, changed: ev.changed, checks: ev.checks.map((c) => ({ command: c.command, ok: c.ok, ...(c.skipped ? { skipped: c.skipped } : {}), ms: c.ms, output: c.output })) },
        ]);
        if (ev.final && !ev.ok) flagBg();
      } else if (ev.type === "review") {
        // Automatic review (T-103.8): one card per review id, updated as it moves on.
        setLines((xs) => mergeReview(xs, { kind: "review", id: ev.id, phase: ev.phase, reviewers: ev.reviewers, reviewer: ev.reviewer, cross: ev.cross, fallback: ev.fallback, reason: ev.reason, findings: ev.findings, raw: ev.raw }));
      } else if (ev.type === "done") {
        // A turn that ended normally: that AI has quota again (agy sends no quota reports).
        const turnCli = tr.cli ?? threadCli(sid);
        const quotaTurnStart = tr.startedAt;
        setQuota((m) => clearOnTurn(m, turnCli, ev.stop, quotaTurnStart));
        setQuotaUse((m) => usedOnTurn(m, turnCli, ev.stop, quotaTurnStart));
        setGitTick((n) => n + 1);
        const { files, thoughtAt: thoughtStart, startedAt: turnStart } = tr;
        setLines((xs) => {
          const sealed = thoughtStart ? sealThoughtMs(xs, thoughtStart) : xs;
          return appendTurnMeta(sealed, turnStart, files, ev.replies);
        });
        endRunFor(sid);
        if (halfRead.delete(sid)) void readChat(sid);
        // A card still open when the turn ends expired unanswered (T-107; Stop removes it before this).
        const openPerm = permsRef.current[sid];
        const openQuestion = questionsRef.current[sid];
        if (openPerm || openQuestion) {
          const notes = [...(openPerm ? [expiredPermText(openPerm, ev.stop === "error" ? "crash" : "ended", t)] : []), ...(openQuestion ? [t("question.expired")] : [])];
          setLines((xs) => withExpiredNotes(xs, notes));
        }
        setPermFor(sid, null);
        setQuestionFor(sid, null);
        flagBg();
        // An AI may know its own models only once a chat has talked to it (`models.list`).
        loadModels(turnCli);
        // Chỉ gửi tên chat, không gửi nội dung trả lời (thông báo hiện cả trên màn hình khoá).
        const np = prefsRef.current;
        if (!gone && (np.notifyDone || np.flashTaskbar)) {
          void window.silence
            .notifyDone?.(bgThread?.title ?? threadTitleRef.current, { notify: np.notifyDone, flash: np.flashTaskbar })
            .catch(() => undefined);
        }
      } else if (ev.type === "cost") {
        updateRunFor(sid, (m) => (m ? addCost(m, ev) : m));
        const tid = here ? activeThreadRef.current : bgThread?.id;
        if (tid) setSpendByThread((all) => ({ ...all, [tid]: addSpend(all[tid] ?? EMPTY_SPEND, ev) }));
      }
    };
    /** Deleted here a moment ago, and written to on the phone before that was final: it stays (as in `addOpened`). */
    const keepWritten = (sid: string) => {
      const thread = undoDelRef.current?.thread;
      if (!thread || thread.sessionId !== sid) return;
      undoDelRef.current = null;
      setUndoDel(null);
      unmarkRemoved(sid);
      threadsRef.current = [thread, ...threadsRef.current];
      setThreads((xs) => (xs.some((x) => x.id === thread.id) ? xs : [thread, ...xs]));
    };
    const off = window.silence.onEvent(handle);
    /** Chats read from the core while a turn ran: its answer is in no record until it ends. */
    const halfRead = new Set<string>();
    const readChat = async (sid: string) => {
      const r = (await window.silence.rpc("session.history", { session_id: sid, all: true }).catch(() => null)) as { records: ChatRecordLite[]; running: boolean } | null;
      if (!r) return;
      if (r.running) halfRead.add(sid);
      else if (sid in runsRef.current) return; // a newer turn runs: what it writes is not in the answer
      const read = linesOfRecords(r.records);
      const put = (xs: ChatLine[]) => (knowsAll(read, xs) ? read : xs);
      if (sid === sessionIdRef.current) setLinesState(put);
      else setThreads((xs) => xs.map((x) => (x.sessionId === sid ? { ...x, lines: put(x.lines) } : x)));
    };
    /** The phone made or reopened a chat (T-327.5): into the list, at once, as its first event follows. The chat the user looks at stays. */
    const addOpened = (sid: string, o: OpenedChat) => {
      setFolders((all) => ({ ...all, [sid]: o.folder }));
      const w = o.worktree;
      if (w) setWorktrees((all) => ({ ...all, [sid]: w }));
      if (sid === sessionIdRef.current || threadsRef.current.some((x) => x.sessionId === sid)) return;
      unmarkRemoved(sid);
      // Deleted here a moment ago, and written to on the phone before that was final: it stays.
      const undone = undoDelRef.current?.thread.sessionId === sid ? undoDelRef.current.thread : null;
      if (undone) {
        undoDelRef.current = null;
        setUndoDel(null);
      }
      const said: ChatLine[] = [{ kind: "user", text: o.title }];
      const thread =
        undone ??
        openedThread(crypto.randomUUID(), sid, o, {
          workspace: sameSpelling(o.workspace, [workspaceRef.current, ...threadsRef.current.map((x) => x.workspace)]),
          title: titleFrom(said, t("history.newChat")),
          preview: previewFrom(said),
          now: Date.now(),
          usual: usualPick(prefsRef.current.newChatPick),
        });
      threadsRef.current = [thread, ...threadsRef.current];
      setThreads((xs) => (xs.some((x) => x.sessionId === sid) ? xs : [thread, ...xs]));
      if (!o.records && !undone) void readChat(sid);
    };
    /**
     * The page reloaded (Ctrl+R, or main reloaded it after a crash: T-213) or a card was just answered: ask the
     * core for the turns still running, the cards still waiting and (after a load, T-214) the plans not yet
     * answered, and show those Studio no longer shows.
     * Studio shows one card of each kind per chat, so a second waiting card (a delegate's) shows after the first.
     */
    const resync = async (withRuns: boolean) => {
      const seen: LiveMark[] = [];
      marks.add(seen);
      try {
        const snap = (await window.silence.rpc("session.pending")) as PendingSnapshot & { opened?: Array<{ session_id: string } & OpenedChat> };
        setWaiting((now) => restoreWaiting(snap, seen, now));
        if (withRuns) for (const o of snap.opened ?? []) addOpened(o.session_id, o);
        const plan = restorePlan(snap, seen, {
          known: (sid) => sid === sessionIdRef.current || threadsRef.current.some((x) => x.sessionId === sid),
          hasRun: (sid) => sid in runsRef.current,
          hasCard: (sid, kind) => Boolean(kind === "permission" ? permsRef.current[sid] : questionsRef.current[sid]),
          hasPlan: (sid) => sid in plansRef.current,
        }, withRuns);
        for (const b of restoreBackground(snap, seen)) overview.noteBackground(b.session_id, b.background);
        for (const r of plan.runs) {
          // The turn's start: its run timer and the "worked for" line at its end count from there.
          trackOf(r.session_id).startedAt = r.started_at;
          startRunFor(r.session_id, r.started_at);
        }
        for (const c of plan.cards) handle({ session_id: c.session_id, event: c.event, replay: true });
        for (const p of plan.plans) handle({ session_id: p.session_id, event: { type: "plan", markdown: p.markdown }, replay: true });
        if (withRuns) setRestoredModes(plan.modes);
      } catch {
        // Core not up yet (first start) or an older core: nothing to restore.
      } finally {
        marks.delete(seen);
      }
    };
    resyncRef.current = () => void resync(false);
    void resync(true);
    return off;
  }, []);

  function loadModels(cli: CliId) {
    if (!window.silence || isGone(cli)) return;
    setModelsLoading((all) => ({ ...all, [cli]: true }));
    void window.silence
      .rpc("models.list", { cli })
      .then((r) => setModelsByCli((all) => ({ ...all, [cli]: (r as { models: ModelInfo[] }).models ?? [] })))
      .catch((err: Error) => setOutputLog((xs) => [...xs.slice(-199), `[warn] models of ${aiName(cli)}: ${String(err.message ?? err)}`]))
      .finally(() => setModelsLoading((all) => ({ ...all, [cli]: false })));
  }

  /** Opening the model menu asks again when that AI's list came back empty (T-140; the core retries a failed CLI after a minute). */
  function retryModelsIfEmpty() {
    if (coreOn && needsModelList(modelsByCli[activeCli], modelsLoading[activeCli])) loadModels(activeCli);
  }

  modelsRef.current = models;
  useEffect(() => {
    saveSpend(spendByThread, [...threads].sort((a, b) => b.updatedAt - a.updatedAt).map((t) => t.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spendByThread]);

  /** The catalog (`models.list` of the core), minus models switched off in an earlier version's Settings. */
  const allModels = models;

  // Chats the last core left in the middle of a turn (T-359): read whenever a core comes up. It answers once it is sure.
  useEffect(() => {
    if (!coreOn) return;
    let live = true;
    ranSinceRef.current = new Set(Object.keys(runsRef.current));
    // What is missing comes first: the chat that was cut off may not even be in the list (T-381).
    syncWithCore()
      .then(() => void (live && (syncedRef.current = true)))
      .catch(() => undefined) // an older core
      .then(() => live && openFirst())
      .then(() => window.silence?.rpc("session.cut_off"))
      .then((r) => {
        const list = (r as { chats?: CutOffChat[] } | null)?.chats;
        if (!live || !Array.isArray(list)) return;
        // Not one the user went on in while the core was looking: its last turn on the screen is another one now.
        const by = new Map(list.filter((c) => !(c.session_id in runsRef.current) && !ranSinceRef.current.has(c.session_id)).map((c) => [c.session_id, c]));
        setCuts(Object.fromEntries(by));
        const here = by.get(sessionIdRef.current);
        if (here) {
          setLinesState((xs) => withMissing(xs, here));
          // The core died under it: its message went back to the box, and sending it again would do the work twice.
          const given = givenBackRef.current;
          const now = imagesRef.current;
          if (given?.sid === here.session_id && promptRef.current === given.text && now.length === given.images.length && now.every((x, i) => x === given.images[i])) {
            setPrompt("");
            setImages([]);
          }
        }
        setThreads((xs) =>
          xs.map((x) => {
            const c = by.get(x.sessionId);
            if (!c || x.sessionId === sessionIdRef.current) return x;
            return { ...x, lines: withMissing(x.lines, c), ...(x.cutAt === c.at ? {} : { cutAt: c.at, unread: true }) };
          }),
        );
      })
      .catch(() => undefined); // an older core
    return () => {
      live = false;
    };
  }, [coreOn]);
  useEffect(() => {
    for (const sid of Object.keys(runs)) ranSinceRef.current.add(sid);
    setCuts((all) => (Object.keys(all).some((sid) => sid in runs) ? Object.fromEntries(Object.entries(all).filter(([sid]) => !(sid in runs))) : all));
  }, [runs]);

  // PR badges (T-101): read the list whenever the core comes up (a renderer reload misses main's first push).
  useEffect(() => {
    if (!coreOn) return;
    let live = true;
    const told = prsToldRef.current;
    window.silence
      ?.rpc("pr.list")
      .then((r) => {
        const list = (r as { prs?: PrInfo[] } | null)?.prs;
        if (live && told === prsToldRef.current && Array.isArray(list)) setPrs(list);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [coreOn]);

  // The picker's list is asked the first time a chat (or Settings) uses that AI (T-132), and again
  // when switching to an AI whose last answer was empty (T-140).
  useEffect(() => {
    if (coreOn && needsModelList(modelsByCli[activeCli], modelsLoading[activeCli])) loadModels(activeCli);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCli, goneAi, coreOn]);
  // A model the AI no longer lists (a model Claude dropped) → Default; an effort it does not take → Auto.
  useEffect(() => {
    if (models.length === 0) return;
    const m = model !== "auto" && !allModels.some((x) => x.id === model) ? "auto" : model;
    const e = normalizeEffort(effort, m, allModels);
    if (m !== model || e !== effort) setPick({ ...pick, model: m, effort: e });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [models, model, effort, allModels]);

  useEffect(() => {
    if (!termEl) return;
    const p = prefsRef.current;
    const t = new Terminal({
      theme: terminalTheme(),
      fontSize: p.codeFontSize,
      fontFamily: p.codeFont,
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(termEl);
    f.fit();
    // The app's own keys are not the shell's: the xterm lets them through to `onKey` below (`SHORTCUTS` says which).
    t.attachCustomKeyEventHandler((e) => !shortcutFor(e, true));
    t.onData((data) => {
      const id = sessionIdRef.current;
      if (!id) return;
      void window.silence.rpc("terminal.write", { session_id: id, data, ...(termRunRef.current ? { run_id: termRunRef.current } : {}) }).catch(() => undefined);
    });
    // The shell follows the pane's size (T-080): `terminal.resize` goes to the core.
    t.onResize(({ cols, rows }) => {
      const id = sessionIdRef.current;
      if (!id) return;
      void window.silence.rpc("terminal.resize", { session_id: id, cols, rows, ...(termRunRef.current ? { run_id: termRunRef.current } : {}) }).catch(() => undefined);
    });
    term.current = t;
    fit.current = f;
    termRef.current = termEl;
    return () => {
      t.dispose();
      term.current = null;
      fit.current = null;
    };
  }, [termEl]);

  // Font, size and colours follow Settings without recreating the terminal (scrollback stays).
  useEffect(() => {
    const t = term.current;
    if (!t) return;
    t.options.fontFamily = prefs.codeFont;
    t.options.fontSize = prefs.codeFontSize;
    t.options.theme = terminalTheme();
    fit.current?.fit();
  }, [prefs.codeFont, prefs.codeFontSize, appearance]);

  // Giữ máy thức khi agent đang chạy (nếu bật). Main giữ một blocker duy nhất.
  useEffect(() => {
    void window.silence?.keepAwake?.(anyBusy && prefs.keepAwake).catch(() => undefined);
  }, [anyBusy, prefs.keepAwake]);

  // Closing the window hides Studio to the tray (T-007); main keeps the setting.
  useEffect(() => {
    void window.silence?.trayPrefs?.({ closeToTray: prefs.closeToTray }).catch(() => undefined);
  }, [prefs.closeToTray]);

  useEffect(() => {
    if (panelOpen && panelTab === "terminal") fit.current?.fit();
  }, [panelOpen, panelTab, paneShown, paneMax, left.chats]);

  // Another chat became active (T-099): show its own terminal output, make sure its shell runs
  // (a chat opened again from history, T-081) and give that shell the pane's size (T-080).
  useEffect(() => {
    const x = term.current;
    if (!x) return;
    x.reset();
    setTermRun("");
    termRunRef.current = "";
    const sid = sessionId;
    const kept = termBufs.current.get(sid);
    if (kept) x.write(kept);
    if (!sid) return;
    void window.silence
      .rpc("terminal.start", { session_id: sid, if_missing: true, ...termSize() })
      .then(() => window.silence.rpc("terminal.resize", { session_id: sid, ...termSize() }).catch(() => undefined))
      .catch((e: unknown) => {
        // A chat of an earlier run: its shell starts with the chat, on the next message.
        if (sessionIdRef.current !== sid || termBufs.current.get(sid)) return;
        if (/unknown session/i.test(e instanceof Error ? e.message : String(e))) {
          term.current?.write(`\x1b[2m${t("terminal.startsWithChat")}\x1b[0m\r\n`);
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, termEl]);

  /** The terminal shows a command run from a card, or the shell again. */
  function showRun(run_id: string) {
    const x = term.current;
    const sid = sessionIdRef.current;
    setTermRun(run_id);
    termRunRef.current = run_id;
    if (!x || !sid) return;
    x.reset();
    x.write(run_id ? (commandRuns.list(sid).find((r) => r.run_id === run_id)?.output ?? "") : termBufs.current.get(sid));
    void window.silence.rpc("terminal.resize", { session_id: sid, ...termSize(), ...(run_id ? { run_id } : {}) }).catch(() => undefined);
    x.focus();
  }
  useEffect(() => {
    if (sessionId && coreOn) void commandRuns.load(sessionId);
  }, [commandRuns, sessionId, coreOn]);
  const runsHere = useSyncExternalStore(commandRuns.subscribe, () => commandRuns.list(sessionId));
  const latestShowRun = useRef(showRun);
  latestShowRun.current = showRun;
  const commandActions = useMemo<CommandActions | null>(
    () =>
      coreOn
        ? {
            runs: commandRuns,
            ...(folders[sessionId] ? { folder: folders[sessionId] } : {}),
            onShow: (run_id) => {
              if (sessionIdRef.current !== sessionId) return; // another chat was opened while the core answered
              // Drawn at once, also when no click is under way (Verify waits for the core first): a pane that is not there yet takes no focus.
              flushSync(() => showPane("terminal"));
              // After the pane is there, so the text is laid out at its width.
              requestAnimationFrame(() => latestShowRun.current(run_id));
            },
            onSignIn: (cli, email) => void signInInSettings(cli, email, (blocked) => openSettings("accounts", undefined, blocked)),
            onFix: (run) => {
              const sid = sessionId;
              void window.silence
                .rpc("terminal.run_report", { session_id: sid, run_id: run.run_id })
                // A core that started again does not know the run: the message goes without its output.
                .then(
                  (r) => (r as { text: string }).text,
                  () => null,
                )
                .then((output) => {
                  if (sessionIdRef.current !== sid) return;
                  const words = fixMessage(run, output);
                  setPrompt((was) => (was.trim() ? `${was.trimEnd()}\n\n${words}` : words));
                  focusComposer();
                });
            },
          }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- showPane and focusComposer are new each render and read the latest state
    [coreOn, commandRuns, sessionId, folders[sessionId]],
  );

  /** The title bar menus and their shortcuts (T-217); refreshed every render so keys never act on old state. */
  const menuRef = useRef<(cmd: MenuCmd) => void>(() => undefined);
  useEffect(() => {
    const onKeyIn = (capture: boolean) => (e: KeyboardEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      // The terminal keeps most keys for the shell (Ctrl+W, Ctrl+B…); a modal dialog keeps them all.
      const cmd = shortcutFor(e, Boolean(el?.closest(".xterm")), capture);
      if (!cmd || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      if (capture) e.stopPropagation(); // it is taken: the focused control must not act on it too
      menuRef.current(cmd);
    };
    // Two passes over one shortcut table: `capture` shortcuts run before the focused control sees the key
    // (the model search box keeps every key to itself).
    const onKey = onKeyIn(false);
    const onKeyCapture = onKeyIn(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keydown", onKeyCapture, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keydown", onKeyCapture, true);
    };
  }, []);
  const [vscodeOk, setVscodeOk] = useState(false);
  useEffect(() => {
    void vscodeAvailable().then(setVscodeOk);
  }, []);

  /** `start`: the chat's pick, for the CLI session the core starts (the first turn sends it again). */
  async function createLiveSession(dir: string, extra: Record<string, unknown> = {}, start: ChatPick = usualPick(prefsRef.current.newChatPick)) {
    // Cân bằng (mặc định): tầng 0–1 tự chạy có hiển thị, tầng 2 hỏi, tầng 3 chặn — docs/security/permissions.md.
    // Chọn mode trong Settings là B4. Engine cũ (protocol < 0.1.9) chưa biết `balanced` → lùi về `ask`.
    const create = (permission: string) =>
      window.silence.rpc("session.create", { workspace: dir, cli: start.cli, model: start.model, ...(start.effort !== "auto" ? { effort: start.effort } : {}), mode, permission, ...extra }) as Promise<Created>;
    type Created = { session_id: string; folder?: string; worktree?: WorktreeView | null; reopened?: boolean; shared_with_running?: boolean };
    let created: Created;
    if (await folderGone(dir)) throw new Error(t("folder.gone", { path: dir }));
    try {
      created = await create(permEff);
    } catch (e) {
      if (!/unknown variant/i.test(e instanceof Error ? e.message : String(e))) throw e;
      setOutputLog((xs) => [...xs.slice(-199), `[warn] ${t("app.oldEngineBalanced")}`]);
      created = await create("ask");
    }
    // Reopening a chat of an earlier run (core, T-032.2): say when Claude starts over or shares the folder.
    if (extra.reopen_session_id && created.reopened === false) setOutputLog((xs) => [...xs.slice(-199), `[warn] ${t("app.reopenLost")}`]);
    if (created.shared_with_running) setOutputLog((xs) => [...xs.slice(-199), `[warn] ${t("app.reopenShared")}`]);
    // Known before the chat is shown, so its files never flash from another folder (T-082).
    if (created.folder) setFolders((all) => ({ ...all, [created.session_id]: created.folder! }));
    if (created.worktree) {
      const w = created.worktree;
      setWorktrees((all) => ({ ...all, [created.session_id]: w }));
      setOutputLog((xs) => [...xs.slice(-199), `[info] ${t("wt.log", { branch: w.branch, path: w.path })}`]);
    }
    await window.silence.rpc("terminal.start", { session_id: created.session_id, ...termSize() }).catch(() => undefined);
    return created.session_id;
  }

  /** Session of a new, empty chat; "" when the user opened something else meanwhile: then it is not wanted any more. */
  async function sessionForNew(dir: string): Promise<string> {
    const seq = ++openSeqRef.current;
    const sid = await createLiveSession(dir);
    if (seq === openSeqRef.current) return sid;
    void window.silence.rpc("session.delete", { session_ids: [sid] }).catch(() => undefined);
    return "";
  }

  /** The open folder is always that of the open chat: both change here, together. A file or outside session on screen was of the old one. */
  function goTo(dir: string) {
    setExternalView(null);
    setChildOpen(null);
    if (!dir || dir === workspaceRef.current) return;
    setWorkspace(dir);
    setFile(null);
    setFileText("");
  }

  function beginThread(
    dir: string,
    liveSessionId: string,
    initial: ChatLine[] = [],
    opts?: { forkedFromId?: string; title?: string; titleSource?: ChatThread["titleSource"]; pick?: ChatPick; reviewers?: ReviewerPick[]; /** What was typed while the core made the session stays. */ keepDraft?: boolean },
  ) {
    const id = crypto.randomUUID();
    const baseTitle = opts?.title?.trim() || titleFrom(initial, t("history.newChat"));
    const thread: ChatThread = {
      id,
      sessionId: liveSessionId,
      workspace: dir,
      title: opts?.forkedFromId ? (baseTitle.startsWith("Fork · ") ? baseTitle : `Fork · ${baseTitle}`) : baseTitle,
      preview: previewFrom(initial),
      updatedAt: Date.now(),
      lines: initial,
      forkedFromId: opts?.forkedFromId,
      titleSource: opts?.titleSource ?? "auto",
      // A new chat starts on the pick made with no chat open, else the Settings default (T-132).
      // A fork starts on its parent's pick and reviewers instead (T-137).
      ...(opts?.pick ?? usualPick(draftRef.current.pick ?? usualPick(prefsRef.current.newChatPick))),
      // Reviewers likewise (T-133).
      reviewers: opts?.reviewers ?? draftRef.current.reviewers ?? prefsRef.current.newChatReviewers,
    };
    // A fork is not a new chat from the empty screen: leave that screen's draft for the next new chat.
    if (!opts?.forkedFromId) {
      setDraftPick(null);
      setDraftReviewers(null);
    }
    openSeqRef.current++;
    goTo(dir);
    setActiveThreadId(id);
    switchSession(liveSessionId);
    setLines(initial);
    setChatDiff(null);
    if (!opts?.keepDraft) {
      dropDraft();
    }
    // Tools opened while the core made the session are this chat's.
    if (opts?.keepDraft) setPaneChats((m) => setPaneFor(setPaneFor(m, id, paneFor(m, "")), "", PANE_DEFAULT_STATE));
    setStarting("");
    setNoChat(null);
    // Lượt ở thread khác vẫn chạy song song: trạng thái chạy theo từng session nên không có gì phải dọn.
    // One chat without a message at most: nothing shows another, and its session would stay open in the core.
    const unused = threadsRef.current.filter((x) => !chatStarted(x) && x.id !== activeThreadRef.current && x.sessionId).map((x) => x.sessionId);
    if (unused.length) void window.silence.rpc("session.delete", { session_ids: unused }).catch(() => undefined);
    setThreads((xs) => [thread, ...xs.filter(chatStarted)]);
    focusComposer();
  }

  async function forkChat(endLineInclusive: number) {
    if (!workspace || busy) return;
    const parentId = activeThreadId;
    if (!parentId) return;
    const cut = Math.max(0, Math.min(endLineInclusive, lines.length - 1));
    await forkLines(parentId, lines.slice(0, cut + 1), { cut: cutParams(lines, cut + 1) });
  }

  /** Menu chuột phải → Fork from here: chat mới với phần trước tin user `userLine`; tin đó về composer. */
  async function forkFrom(userLine: number) {
    if (!workspace || busy || !activeThreadId) return;
    const target = lines[userLine];
    if (target?.kind !== "user") return;
    await forkLines(activeThreadId, lines.slice(0, userLine), {
      cut: cutParams(lines, userLine),
      ...(({ text, images }) => ({ prompt: text, images }))(backInBox(target, NO_DRAFT, nextImage(lines.slice(0, userLine)))),
    });
  }

  /** Fork cả đoạn chat `id` (menu ⋯ ở lịch sử). */
  async function forkThread(id: string) {
    if (!workspace || busy) return;
    const src = id === activeThreadId ? lines : threads.find((t) => t.id === id)?.lines;
    if (!src) return;
    await forkLines(id, src, { cut: {} });
  }

  /** New live session for a fork (`forkSession.ts`). No id: the AI hangs, which is said aloud. */
  async function forkLiveSession(dir: string, parentSid: string, cut: ForkCut, pick: ChatPick): Promise<ForkResult> {
    const live = await forkSession(
      {
        fork: (session_id, at) => window.silence.rpc("session.fork", { session_id, ...at }) as Promise<{ session_id: string; ai_lost?: string }>,
        reopen: (id) => createLiveSession(dir, { reopen_session_id: id, only_reopen: true }, pick),
        create: () => createLiveSession(dir, {}, pick),
        shell: (session_id) => window.silence.rpc("terminal.start", { session_id, ...termSize() }),
        failed: (message) => setOutputLog((xs) => [...xs.slice(-199), `[warn] ${t("app.forkHistoryFailed", { message })}`]),
        cancelText: t("repoTrust.cancelled"),
      },
      parentSid,
      cut,
    );
    if (live.hung !== undefined) {
      const line = t("app.forkFailed", { message: whyNotCut(live.hung, t) });
      setOutputLog((xs) => [...xs.slice(-199), `[error] ${line}`]);
      window.alert(line);
    }
    return live;
  }

  async function forkLines(
    parentId: string,
    src: ChatLine[],
    opts: { cut: ForkCut; prompt?: string; images?: string[] },
  ) {
    if (!workspace) return;
    const sliced = src.map((l) => ({ ...l }));
    if (sliced.length === 0 && opts.prompt === undefined) return;
    snapshotActive();
    const parent = threads.find((t) => t.id === parentId);
    const parentSid = parentId === activeThreadId ? sessionId : (parent?.sessionId ?? "");
    const pick = forkPick(parent, usualPick(prefsRef.current.newChatPick));
    const dir = parent?.workspace || workspace;
    openSeqRef.current++;
    setVeil("app.opening");
    const live = await forkLiveSession(dir, parentSid, opts.cut, pick)
      .catch((e: unknown) => noChatIn(dir, e))
      .finally(() => setVeil(""));
    if (!live?.id) return;
    // Cha đã có tiêu đề chốt (AI / user) thì fork dùng lại, không sinh thêm.
    const parentLocked = parent?.titleSource === "ai" || parent?.titleSource === "user";
    beginThread(dir, live.id, sliced, {
      forkedFromId: parentId,
      title: parentLocked && parent ? parent.title : titleFrom(sliced, parent?.title ?? t("history.newChat")),
      titleSource: parentLocked ? "ai" : "auto",
      pick,
      reviewers: parent ? threadReviewers(parent) : undefined,
    });
    if (live.lost) tellAiLost(live.id, pick.cli, live.lost);
    if (live.forgot && sliced.some((l) => l.kind === "user")) warnAboveBox(live.id, t("app.forkForgot", { ai: aiName(pick.cli) }));
    if (opts.prompt !== undefined) setPrompt(opts.prompt);
    if (opts.images?.length) setImages(opts.images);
  }

  /** Chat `sid` is as the user asked, but its AI did not follow (T-381): said above the box until the next message, below what was put back. */
  function tellAiLost(sid: string, cli: CliId, message: string) {
    warnAboveBox(sid, t("app.aiLost", { ai: aiName(cli), message: message.replace(/[.\s]+$/, "") }));
  }

  function warnAboveBox(sid: string, text: string) {
    setOutputLog((xs) => [...xs.slice(-199), `[warn] ${text}`]);
    setRewound((r) => (r?.sessionId === sid ? { ...r, text: `${r.text}. ${text}` } : { sessionId: sid, text, undo: false }));
  }

  /**
   * Put what Studio shows right by what the core has (T-381, `coreSync.ts`): one chat, or all it wrote in since the list was
   * last saved, also those that are not in the list.
   */
  async function syncWithCore(only?: string): Promise<void> {
    const now = Date.now();
    // The first time: a message sent before the core was up is not one the saved list had, though the core may lack it or have it by now.
    const asked = only || syncedRef.current ? now : loadedAt;
    const known = threadsRef.current.map((x) => x.sessionId).filter(Boolean);
    const since = syncedRef.current ? savedSince(true, listSince) : listSince;
    const { chats } = (await window.silence.rpc("session.sync", only ? { session_id: only } : { since, known })) as { chats: SyncedChat[] };
    const added: ChatThread[] = [];
    for (const { session_id: sid, records, running, opened: o } of chats) {
      if ((cutAtRef.current.get(sid) ?? 0) >= now) continue;
      const put = (xs: ChatLine[]) => {
        try {
          return syncLines(xs, records, asked, running);
        } catch (e) {
          // It runs while React draws: a chat it cannot do must not take the window with it.
          console.error("[sync]", e);
          return xs;
        }
      };
      if (sid === sessionIdRef.current) setLinesState(put);
      else if (threadsRef.current.some((x) => x.sessionId === sid)) {
        setThreads((xs) =>
          xs.map((x) => {
            if (x.sessionId !== sid) return x;
            const next = put(x.lines);
            return next === x.lines ? x : syncThread(x, next, sid);
          }),
        );
      } else if (o && !wasRemoved(sid) && undoDelRef.current?.thread.sessionId !== sid) {
        const { worktree: w } = o;
        setFolders((all) => ({ ...all, [sid]: o.folder }));
        if (w) setWorktrees((all) => ({ ...all, [sid]: w }));
        const lines = linesOfRecords(records);
        const at = {
          workspace: sameSpelling(o.workspace, [workspaceRef.current, ...threadsRef.current.map((x) => x.workspace), ...added.map((x) => x.workspace)]),
          title: o.title || titleFrom(lines, t("history.newChat")),
          preview: previewFrom(lines),
          now: Date.parse(records.at(-1)?.ts ?? "") || Date.now(),
          usual: usualPick(prefsRef.current.newChatPick),
        };
        added.push({ ...openedThread(crypto.randomUUID(), sid, { ...o, records }, at), ...(o.archived ? { archived: true } : {}) });
      }
    }
    if (!added.length) return;
    setThreads((xs) => [...added.filter((a) => !xs.some((x) => x.sessionId === a.sessionId)), ...xs]);
    // What was open is not known any more: the last chat, when this start goes back to it.
    const last = back ? added.find((x) => !x.archived) : undefined;
    if (last && !activeThreadRef.current && !startingRef.current) reopenRef.current = last.id;
  }

  /** A chat of an earlier run is open in the core only after its first message: open it as `send` does, or the core would keep what goes from the screen (T-381). */
  async function inCore<R>(run: () => Promise<R>, sending?: { stopped: boolean; over: Promise<void> }): Promise<R> {
    return run().catch(async (e: unknown) => {
      if (!workspace || !/unknown session/i.test(e instanceof Error ? e.message : String(e))) throw e;
      const opening = createLiveSession(workspace, { reopen_session_id: sessionId }, pick);
      if (sending) sending.over = opening.then(() => undefined, () => undefined);
      const opened = await opening;
      if (opened === sessionId && !sending?.stopped) return run();
      if (opened !== sessionId) void window.silence.rpc("session.delete", { session_ids: [opened] }).catch(() => undefined);
      throw e;
    });
  }

  /**
   * Cut the chat's history before line `idx` of `src` (Rewind, Retry); `files` = also put back these
   * files (code rewind, T-103.14). Result = cut (`{}` when there is nothing to cut: the core has no such chat
   * any more, so the next send starts a new one). `null` = the core refused; the UI must not cut either.
   */
  async function cutEngineHistory(src: ChatLine[], idx: number, files?: string[]): Promise<RewindResult | null> {
    const cut = cutParams(src, idx);
    if (!sessionId || cut.keep_user_turns === undefined) return {};
    const code = files?.length ? { code: true, files } : {};
    const run = () => window.silence.rpc("session.rewind", { session_id: sessionId, ...cut, ...code }) as Promise<RewindResult>;
    try {
      const done = await inCore(run);
      cutAtRef.current.set(sessionId, Date.now());
      setContextTick((n) => n + 1);
      return done;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (/unknown session/i.test(message)) return {};
      // Whatever went wrong, the core knows whether the chat is cut.
      void syncWithCore(sessionId).catch(() => undefined);
      const line = /unknown method/i.test(message) ? t("app.rewindOldEngine") : t("app.rewindFailed", { message: whyNotCut(e, t) });
      setOutputLog((xs) => [...xs.slice(-199), `[error] ${line}`]);
      window.alert(line);
      return null;
    }
  }

  /** `session.rewind_preview` before user line `userLine`; a failed call comes back as `unavailable`. */
  async function previewRewind(userLine: number): Promise<RewindPreview> {
    const none: RewindPreview = { restore: [], remove: [], conflict: [], other: [] };
    const cut = cutParams(lines, userLine);
    if (!sessionId || cut.keep_user_turns === undefined) return { ...none, unavailable: t("rewind.noSession") };
    try {
      const p = (await window.silence.rpc("session.rewind_preview", { session_id: sessionId, ...cut })) as Partial<RewindPreview>;
      return { restore: p.restore ?? [], remove: p.remove ?? [], conflict: p.conflict ?? [], other: p.other ?? [], ...(p.unavailable ? { unavailable: p.unavailable } : {}) };
    } catch (e) {
      return { ...none, unavailable: whyNotCut(e, t) };
    }
  }

  /** A message that is sent again cannot go to the AI of the chat. Pictures: the chat says so, the box does not hold them. */
  function cannotSend(images: number): boolean {
    if (folderIsGone) return true; // the bar above the box says so
    const why = whyNotSend(activeCli, images);
    if (why === "images") setLines((xs) => [...xs, { kind: "sys", text: t("composer.noImages", { ai: aiName(activeCli) }) }]);
    return why !== null;
  }

  /** After a code rewind: offer "Undo rewind" until the next message; drop the stale diff. */
  function codeRewound(r: RewindResult) {
    rewindSeqRef.current++;
    setRewound({ sessionId, text: t("rewind.done", { restored: r.restored ?? 0, removed: r.removed ?? 0 }), undo: true });
    setChatDiff(null);
    setFileTick((n) => n + 1);
  }

  /**
   * Menu → Rewind to here (dialog: can't be undone for the conversation; "Also restore code" ticked
   * when the core can put files back) or Retry (last turn, conversation only).
   * Drops user message `userLine` and everything after it, in the UI and in the core. Rewind puts the
   * message back in the composer; Retry sends it again.
   */
  async function rewindTo(userLine: number, retry = false) {
    if (busy) return;
    const target = lines[userLine];
    if (target?.kind !== "user") return;
    if (retry && cannotSend(target.images?.length ?? 0)) return; // it would be cut and not sent again
    const left = () => sessionIdRef.current !== sessionId;
    let files: string[] | undefined;
    if (!retry) {
      const removed = lines.slice(userLine).filter((l) => l.kind === "user").length;
      const preview = await previewRewind(userLine);
      const choice = await askRewind({ mode: "rewind", messages: removed, preview });
      if (!choice) return;
      files = choice.code ? choice.files : undefined;
    }
    if (left()) return; // opened while the preview was read; nothing is cut yet
    // What follows is for the chat on the screen: no other one can be opened until the core is through.
    // A new chat still on its way does not take the front any more.
    openSeqRef.current++;
    setVeil("rewind.working");
    let r: RewindResult | null = null;
    try {
      if (retry && (await folderGone(workspace))) return setFolderTick((n) => n + 1);
      r = await cutEngineHistory(lines, userLine, files);
    } finally {
      setVeil("");
      focusComposer();
    }
    if (!r) return;
    // The veil keeps the user here; should the chat change by another way, its lines are never written over.
    if (left()) return linesFor(sessionId, () => lines.slice(0, userLine));
    setLines(lines.slice(0, userLine));
    setRewound((x) => (x?.sessionId === sessionId ? null : x));
    setCuts(({ [sessionId]: _cut, ...rest }) => rest);
    setPlanFor(sessionId, null);
    setChatDiff(null);
    setPermFor(sessionId, null);
    tracksRef.current.delete(sessionId);
    if (files?.length) codeRewound(r);
    if (r.ai_lost) tellAiLost(sessionId, activeCli, r.ai_lost);
    if (retry) {
      // Retry gửi lại cả ảnh của tin gốc (nếu còn trong bộ nhớ).
      const to = nextImage(lines.slice(0, userLine));
      void send(backInBox(target, NO_DRAFT, to).text, undefined, target.images, undefined, to);
      return;
    }
    toBox(target, lines.slice(0, userLine));
    focusComposer();
  }

  /** What was sent goes back to the box, unless something else is written there by now. */
  function giveBack(t: Pick<TurnTrack, "prompt" | "images" | "imageFrom">, kept = false) {
    if (promptRef.current.trim()) return;
    const box = againOf(t, imagesRef.current, kept);
    setPrompt(box.text);
    setImages(box.images);
    draftFrom.current = box.from;
  }

  /** A message goes back to the box, above the draft; `left`: the lines that stay. */
  function toBox(target: Extract<ChatLine, { kind: "user" }>, left: ChatLine[]) {
    const box = backInBox(target, { text: promptRef.current, images: imagesRef.current, from: draftFrom.current }, nextImage(left));
    setPrompt(box.text);
    setImages(box.images);
    draftFrom.current = box.from;
  }

  /** Menu → Restore code to here (T-103.14): files back to before user message `userLine`, conversation kept. */
  async function restoreCodeTo(userLine: number) {
    if (busy || lines[userLine]?.kind !== "user") return;
    const preview = await previewRewind(userLine);
    const choice = await askRewind({ mode: "code", messages: 0, preview });
    if (!choice?.code) return;
    try {
      const r = (await window.silence.rpc("session.rewind", {
        session_id: sessionId,
        ...cutParams(lines, userLine),
        conversation: false,
        code: true,
        files: choice.files,
      })) as RewindResult;
      codeRewound(r);
    } catch (e) {
      const line = t("app.rewindFailed", { message: whyNotCut(e, t) });
      setOutputLog((xs) => [...xs.slice(-199), `[error] ${line}`]);
      window.alert(line);
    }
  }

  /** History ⋯ → Attach PR… (T-194): the core chat id the dialog attaches to; `""` = closed. */
  const [attachPrFor, setAttachPrFor] = useState("");
  const closeAttachPr = useCallback(() => setAttachPrFor(""), []);
  const attachPr = useCallback(
    async (url: string) => {
      const res = (await window.silence.rpc("pr.attach", { session_id: attachPrFor, url })) as PrAttachResult;
      // `pr.changed` brings it too; showing it now spares a wait on a slow main.
      if (res.ok) setPrs((list) => [...list.filter((p) => p.url !== res.pr.url), res.pr]);
      return res;
    },
    [attachPrFor],
  );

  /** History ⋯ → Detach PR #n (T-259). The badge goes with the core's `pr.changed`, sent before its answer. */
  async function detachPr(threadId: string, url: string) {
    const sid = threads.find((x) => x.id === threadId)?.sessionId;
    if (!sid) return;
    try {
      await window.silence.rpc("pr.detach", { session_id: sid, url });
    } catch (e) {
      const line = t("pr.detachFailed", { error: e instanceof Error ? e.message : String(e) });
      setOutputLog((xs) => [...xs.slice(-199), `[error] ${line}`]);
      window.alert(line);
    }
  }

  /** Changes block → Refresh (T-351.1). What was read comes with `pr.changed`; a failed read shows on the PR's row. */
  async function refreshPr(threadId: string, url: string) {
    const sid = threads.find((x) => x.id === threadId)?.sessionId;
    if (sid) await window.silence.rpc("pr.refresh", { session_id: sid, url, force: true }).catch(() => undefined);
  }

  // The open chat's PRs are on screen: read them when the chat opens and when the user comes back to the window.
  // The core leaves alone what it read in the last 30 seconds.
  const hasPrs = prs.some((p) => p.state === "open" && p.sessions.includes(sessionId));
  useEffect(() => {
    if (!coreOn || !sessionId || !hasPrs) return;
    const read = () => void window.silence.rpc("pr.refresh", { session_id: sessionId }).catch(() => undefined);
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [coreOn, sessionId, hasPrs]);

  /** Summarize dialog (T-103.13): resolves with the optional focus, `null` = cancelled. */
  const [summarizeReq, setSummarizeReq] = useState<(Omit<SummarizeDialogProps, "onResult"> & { resolve: (c: { instructions: string } | null) => void }) | null>(null);
  const answerSummarize = useCallback((c: { instructions: string } | null) => {
    setSummarizeReq((r) => {
      r?.resolve(c);
      return null;
    });
  }, []);

  /**
   * Menu → Summarize from here / up to here (T-103.13, like Claude CLI's rewind menu): the core has the
   * chat's AI summarize those messages (`session.summarize`); the UI shows one "Summarized conversation"
   * line in their place. `from` puts the picked message back in the composer. Refused / failed → nothing changes.
   */
  async function summarizeAt(userLine: number, range: "from" | "upto") {
    const target = lines[userLine];
    if (busy || target?.kind !== "user" || !sessionId) return;
    const messages = summarizedCount(lines, userLine, range);
    const choice = await new Promise<{ instructions: string } | null>((resolve) => setSummarizeReq({ range, messages, resolve }));
    if (!choice) return;
    const sid = sessionId;
    const before = lines;
    // Archived, deleted or stopped while the chat is still being opened: it is not summed up then.
    const sending = { stopped: false, over: Promise.resolve(), sid };
    sendingRef.current.set(sid, sending);
    setSummarizing(sid);
    setLines([...before, { kind: "sys", text: t("summarize.running") }]);
    try {
      const asked = { session_id: sid, ...cutParams(before, userLine), range, ...(choice.instructions ? { instructions: choice.instructions } : {}) };
      const r = await inCore(() => window.silence.rpc("session.summarize", asked) as Promise<{ summary: string; from_turn: number; to_turn: number }>, sending);
      linesFor(sid, () => summarizeLines(before, userLine, range, r.summary, r.to_turn - r.from_turn + 1, Date.now()));
      setPlanFor(sid, null);
      setPermFor(sid, null);
      if (range === "from") {
        toBox(target, before);
        focusComposer();
      }
    } catch (e) {
      linesFor(sid, () => before);
      setUndoDel((u) => (u?.thread.sessionId === sid ? { ...u, thread: { ...u.thread, lines: before } } : u));
      if (sending.stopped) return;
      const line = t("summarize.failed", { message: whyNotCut(e, t) });
      setOutputLog((xs) => [...xs.slice(-199), `[error] ${line}`]);
      window.alert(line);
    } finally {
      doneSending(sending);
      setSummarizing((x) => (x === sid ? null : x));
    }
  }

  /** Context panel → Compact (T-344): the AI that holds the chat compacts its own session; the messages here stay. */
  async function compactChat(): Promise<string | undefined> {
    if (busy || !sessionId) return undefined;
    let sid = sessionId;
    const ai = aiName(activeCli);
    const run = () => window.silence.rpc("session.compact", { session_id: sid, cli: activeCli });
    setCompacting((xs) => [...xs, sid]);
    const asked = sessionId;
    const sending = { stopped: false, over: Promise.resolve(), sid: asked };
    sendingRef.current.set(asked, sending);
    const ifStopped = () => {
      if (sending.stopped) throw new Error("compacting was stopped");
    };
    try {
      try {
        await run();
      } catch (e) {
        // A chat of an earlier run is open in the core only after its first message: open it as `send` does.
        if (!/unknown session/i.test(e instanceof Error ? e.message : String(e)) || !workspace) throw e;
        const old = sid;
        ifStopped();
        // `haltChat` waits for the opening, not for the compacting: that one the core stops.
        const opening = createLiveSession(workspace, { reopen_session_id: old }, pick);
        sending.over = opening.then((x) => void (sending.sid = x), () => undefined);
        const opened = await opening;
        sending.sid = opened;
        sendingRef.current.set(opened, sending);
        setUndoDel((u) => (u?.thread.sessionId === old ? { ...u, thread: { ...u.thread, sessionId: opened } } : u));
        ifStopped();
        if (opened !== old) {
          if (sessionIdRef.current === old) switchSession(opened);
          else setThreads((xs) => xs.map((x) => (x.sessionId === old ? { ...x, sessionId: opened } : x)));
          setCompacting((xs) => xs.map((x) => (x === old ? opened : x)));
          sid = opened;
        }
        await run();
      }
      return t("compact.done", { ai });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (/\bstopped$/.test(message)) return t("compact.stopped");
      const line = t("compact.failed", { ai, message });
      setOutputLog((xs) => [...xs.slice(-199), `[error] ${line}`]);
      window.alert(line);
      return undefined;
    } finally {
      doneSending(sending);
      const done = sid;
      setCompacting((xs) => xs.filter((x) => x !== done));
    }
  }

  /** "Undo rewind": the files of the last code rewind back as they were before it (`session.rewind_undo`). */
  async function undoRewind() {
    if (busy || !rewound?.undo || rewound.sessionId !== sessionId) return;
    rewindSeqRef.current++;
    try {
      const r = (await window.silence.rpc("session.rewind_undo", { session_id: sessionId })) as RewindResult;
      setRewound({ sessionId, text: t("rewind.undone", { restored: r.restored ?? 0, removed: r.removed ?? 0 }), undo: false });
      setFileTick((n) => n + 1);
    } catch (e) {
      const line = t("rewind.undoFailed", { message: e instanceof Error ? e.message : String(e) });
      setOutputLog((xs) => [...xs.slice(-199), `[error] ${line}`]);
      window.alert(line);
      setRewound(null);
    }
  }

  /** Menu chuột phải → Attach message as context: trích dẫn vào composer, giữ bản nháp. */
  function attachMessage(text: string) {
    setPrompt((p) => attachToPrompt(p, text));
    focusComposer();
  }

  /** A new chat was begun in another project (T-372.16). A folder that answers late counts only while that chat is still on screen, unsent. */
  async function pickProject(dir: string) {
    const no = ++pickNoRef.current;
    const gone = await folderGone(dir);
    if (no === pickNoRef.current) moveDraftRef.current(dir, gone);
  }
  /** Counts the projects picked, and the new chats begun since. */
  const pickNoRef = useRef(0);
  /** What is typed and chosen goes along. As of the last render, not of the click. */
  const moveDraftRef = useRef((_dir: string, _gone: boolean) => {});
  moveDraftRef.current = (dir, gone) => {
    if (activeStarted || busy || page || externalView) return;
    // Said here, where the draft still is: a new chat there would have no box.
    if (gone) return window.alert(t("folder.gone", { path: dir }));
    if (dir === workspaceRef.current && !noChat) return focusComposer();
    draftRef.current = { pick, reviewers };
    setDraftPick(pick);
    setDraftReviewers(reviewers);
    void newChatRef.current(dir, { again: true });
  };

  /** `take`: opens it, else as a new chat without what is typed. */
  async function openWorkspace(take?: (dir: string) => void) {
    const picked = await window.silence.pickFolder(workspace || undefined);
    if (!picked) return;
    const dir = sameSpelling(picked, [workspaceRef.current, ...threadsRef.current.map((x) => x.workspace)]);
    setTopProject(dir);
    // The dialog can stay open for long: what the chat got meanwhile, or that another one is open, counts.
    if (take) take(dir);
    else await newChatRef.current(dir);
  }

  async function requestTitle(threadId: string, liveSessionId: string, userText: string, replyText: string) {
    try {
      const r = (await window.silence.rpc("chat.title", {
        session_id: liveSessionId,
        user_text: userText,
        reply_text: replyText,
      })) as { title?: string };
      const title = r.title?.trim();
      if (!title) return;
      setThreads((xs) =>
        xs.map((x) => {
          // User có thể đã đổi tên tay trong lúc chờ: không ghi đè.
          if (x.id !== threadId || x.titleSource === "user") return x;
          return { ...x, title: x.forkedFromId ? `Fork · ${title}` : title, titleSource: "ai" };
        }),
      );
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setOutputLog((xs) => [...xs.slice(-199), `[warn] ${t("app.titleFailed", { message })}`]);
    }
  }

  function renameThread(id: string, title: string) {
    const t = title.trim().replace(/\s+/g, " ");
    if (!t) return;
    setThreads((xs) => xs.map((x) => (x.id === id ? { ...x, title: t, titleSource: "user" } : x)));
    // Chat lõi: đổi cả tên phiên Claude để `claude --resume` thấy cùng tên. Main trả `{}` cho chat Engine.
    const sid = id === activeThreadId ? sessionId : (threads.find((x) => x.id === id)?.sessionId ?? "");
    if (sid) {
      void window.silence.rpc("session.rename", { session_id: sid, title: t }).catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e);
        setOutputLog((xs) => [...xs.slice(-199), `[warn] ${message}`]);
      });
    }
  }

  function patchThread(id: string, patch: Partial<Pick<ChatThread, "pinned" | "archived" | "autoArchive" | "unread" | "cli" | "model" | "effort" | "reviewers">>) {
    setThreads((xs) => xs.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  }

  /** AI of the open chat (T-103.5); applies from its next message. Another AI starts on its default (T-132). */
  function setThreadCli(cli: CliId) {
    setPick(withCli(pick, cli, usualPick(prefsRef.current.newChatPick)));
  }

  /** Lõi bật: lưu trữ / bỏ lưu trữ cả phiên Claude (T-032.5); lõi tắt thì main trả lời tại chỗ. */
  function tellArchived(id: string, archived: boolean) {
    const sid = threads.find((t) => t.id === id)?.sessionId;
    if (sid) void window.silence?.rpc("session.archive", { session_id: sid, archived }).catch(logRpcError);
  }

  /** Work that Archive and Delete would cut: a turn that runs, is in line or waits at a card, a message of the phone in line, or a command in the background. */
  function chatRuns(id: string): boolean {
    const sid = threadsRef.current.find((x) => x.id === id)?.sessionId;
    return Boolean(sid && (sid in runsRef.current || permsRef.current[sid] || questionsRef.current[sid] || summarizing === sid || compacting.includes(sid) || overview.background[sid]?.running.length || waiting[sid]?.some((m) => !m.held)));
  }

  /**
   * Messages on their way to the core, by session: the chat may first have to be opened again, which takes seconds. The core
   * may open it as a new session: then the message stands under both ids.
   */
  const sendingRef = useRef(new Map<string, { stopped: boolean; over: Promise<void>; sid: string }>());
  function doneSending(sending: { sid: string }) {
    for (const [sid, x] of sendingRef.current) if (x === sending) sendingRef.current.delete(sid);
  }

  /** End all of it in the core (T-351.5); resolves once it is over. False: something goes on. */
  async function haltChat(sid: string): Promise<boolean> {
    const sending = sendingRef.current.get(sid);
    if (sending) {
      // Not in the core yet: it must not start a turn after the core said that nothing runs.
      sending.stopped = true;
      await sending.over;
      sid = sending.sid; // the core may have opened it as a new session
    }
    updateRunFor(sid, (m) => (m ? markStopping(m) : m));
    setPermFor(sid, null);
    try {
      const r = (await window.silence.rpc("session.halt", { session_id: sid })) as { ok: boolean; closed?: boolean };
      // Its CLI was ended by force: no event tells the end of the turn.
      if (r.closed) forgetSession(sid);
      return r.ok;
    } catch (e) {
      logRpcError(e);
      return false;
    }
  }

  /** Every way the user archives a chat by hand comes here: one that runs is stopped first, when they say so (T-351.5). */
  async function archiveByHand(id: string, archived: boolean): Promise<void> {
    if (archived && chatRuns(id)) {
      const chat = threads.find((x) => x.id === id);
      const title = shownTitle(chat?.title ?? "", t);
      const go = await askConfirm({
        title: t("history.stopArchiveTitle"),
        body: t("history.stopArchiveBody", { title }),
        confirmLabel: t("history.stopArchive"),
        icon: <Archive size={16} aria-hidden />,
      });
      if (!go) return;
      // Asked for again each time: a message sent while the dialog was open can have moved the chat to a new session.
      const sidOf = () => (id === activeThreadRef.current ? sessionIdRef.current : (threadsRef.current.find((x) => x.id === id)?.sessionId ?? ""));
      if (!(await haltChat(sidOf()))) {
        window.alert(t("history.stopArchiveFailed", { title }));
        return;
      }
      // Asked again as it is archived: the phone can send at any time.
      const { busy: again } = (await window.silence
        .rpc("session.archive", { session_id: sidOf(), archived: true, if_stopped: true })
        .catch((e: unknown) => (logRpcError(e), {}))) as { busy?: boolean };
      // Or it has just sent: its turn was told before the answer. What comes later was sent to an archived chat.
      if (!again && sidOf() in runsRef.current) {
        void window.silence.rpc("session.archive", { session_id: sidOf(), archived: false }).catch(logRpcError);
        window.alert(t("history.stopArchiveFailed", { title }));
      } else if (again) window.alert(t("history.stopArchiveFailed", { title }));
      else archiveRef.current(id, true, "stopped");
      return;
    }
    // Time has passed since the click: the open chat may be another.
    archiveRef.current(id, archived);
  }

  /** `told`: the core did its part already, for Auto-archive (which leaves a notice) or after the chat was stopped. */
  function archiveThread(id: string, archived: boolean, told?: "auto" | "stopped") {
    if (!told) tellArchived(id, archived);
    setAutoArchived((ids) => [...ids.filter((x) => x !== id), ...(told === "auto" ? [id] : [])]);
    if (!archived) setUndoArc((u) => (u?.id === id ? null : u));
    if (archived) {
      const chat = threads.find((x) => x.id === id);
      if (chat && told !== "auto") setUndoArc({ id, title: shownTitle(chat.title, t), pinned: Boolean(chat.pinned), wasActive: id === activeThreadId });
      const wasActive = id === activeThreadId;
      if (wasActive) snapshotActive();
      patchThread(id, { archived: true, pinned: false });
      // The chat on screen is put away: a new one takes its place, no other chat comes up by itself.
      if (wasActive) void newChat();
    } else {
      patchThread(id, { archived: false });
    }
  }
  /** Undo of the notice after archiving: the chat with its pin, open again when it was. */
  function undoArchive() {
    const u = undoArc;
    if (!u) return;
    setUndoArc(null);
    archiveThread(u.id, false);
    patchThread(u.id, { pinned: u.pinned });
    if (u.wasActive) reopenRef.current = u.id;
  }

  /** A notice goes away with the button that was clicked in it: the focus goes to the message box, or Esc would deny a waiting card. */
  function leaveNotice(act: () => void) {
    const within = Boolean(document.activeElement?.closest(".undo-toast"));
    act();
    // At once, not with the next frame: Esc may come before it.
    if (within) document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus();
  }

  const archiveRef = useRef(archiveThread);
  archiveRef.current = archiveThread;
  // Nothing runs in Archived (T-351.5): a chat with a turn leaves it, whoever started that turn, and however close to the archiving.
  useEffect(() => {
    for (const x of threads) if (x.archived && runs[x.sessionId]?.stopping === false) archiveRef.current(x.id, false);
  }, [threads, runs]);

  /**
   * `dir`: the project of the "+" that was clicked in the chat list; else the open one. The screen is the new chat's at once (T-370):
   * what is typed while the core makes its session must not go to the chat that was open. `fresh`: the chats of before are gone.
   * `again`: another try, with what was typed for the first.
   */
  async function newChat(dir = workspaceRef.current, { fresh = false, again = false } = {}) {
    if (!dir) return;
    if (!again) pickNoRef.current++;
    setPage(null);
    setPaneMax(false);
    setExternalView(null);
    if (startingRef.current === dir) return focusComposer();
    // A chat of this project without a message is used again: there is one at most, and the list does not show it. Not one that was
    // left on another worktree choice: its session was made with it, so `beginThread` puts a new chat in its place.
    const usable = (x: ChatThread) => !chatStarted(x) && x.sessionId && (wtModes[x.id] ?? "auto") === "auto";
    const blank = fresh ? undefined : threadsRef.current.find((x) => x.workspace === dir && !x.archived && (x.id === activeThreadRef.current ? !activeStarted : usable(x)));
    if (blank) {
      openSeqRef.current++;
      if (blank.id !== activeThreadRef.current) {
        snapshotActive();
        // As new as any: not on what was chosen for it before it was left, nor on an old default.
        const chosen = again ? draftRef.current : { pick: null, reviewers: null };
        showThread(blank, again);
        patchThread(blank.id, { ...usualPick(chosen.pick ?? usualPick(prefsRef.current.newChatPick)), reviewers: chosen.reviewers ?? prefsRef.current.newChatReviewers });
        // Tools opened before there was a chat are this one's, as in `beginThread`.
        if (again) setPaneChats((m) => setPaneFor(setPaneFor(m, blank.id, paneFor(m, "")), "", PANE_DEFAULT_STATE));
      }
      focusComposer();
      return;
    }
    snapshotActive();
    goTo(dir);
    showNoChat();
    if (!again) {
      dropDraft();
      setDraftPick(null);
      setDraftReviewers(null);
      setPaneChats((m) => setPaneFor(m, "", PANE_DEFAULT_STATE));
    }
    setNoChat(null);
    setStarting(dir);
    const no = ++startNoRef.current;
    // Another chat was opened meanwhile: this one is not missed.
    const missed = () => no === startNoRef.current && startingRef.current === dir;
    focusComposer();
    try {
      const liveId = await sessionForNew(dir);
      if (liveId) beginThread(dir, liveId, [], { keepDraft: true });
      else if (missed()) {
        // A fork was asked for instead, and may fail: then there is a way to go on.
        setStarting("");
        setNoChat({ dir, why: "" });
      }
    } catch (e) {
      logRpcError(e);
      if (!missed()) return;
      setStarting("");
      setNoChat({ dir, why: e instanceof Error ? e.message : String(e) });
    }
  }

  const newChatRef = useRef(newChat);
  newChatRef.current = newChat;

  /** The window is in the tray. */
  const hiddenRef = useRef(false);
  /** The open chat when something happened in it meanwhile: marked unread for that, not by hand. */
  const unseenRef = useRef("");
  /** Back from the tray: after a while with a new chat, as at a start (T-372.15). Not in place of what the user or the AI is in the middle of. */
  function windowShown(hiddenMs: number) {
    const id = activeThreadRef.current;
    const chat = threadsRef.current.find((x) => x.id === id);
    const busy = chat && (chatRuns(id) || plans[chat.sessionId] != null || sendingRef.current.has(chat.sessionId));
    const typing = promptRef.current.trim() || imagesRef.current.length || dialogOpen() || renaming();
    if (hiddenMs > AWAY_MS && !prefsRef.current.openLastChat && !busy && !typing) void newChat();
    else if (id && unseenRef.current === id) patchThread(id, { unread: false });
    unseenRef.current = "";
  }
  const windowShownRef = useRef(windowShown);
  windowShownRef.current = windowShown;

  /** A fork could not be made in `dir`: the reason is in Output, and said aloud when the folder is not there. */
  async function noChatIn(dir: string, e: unknown) {
    logRpcError(e);
    if (await folderGone(dir)) window.alert(t("folder.gone", { path: dir }));
  }

  const focusWait = useRef(() => {});
  function focusComposer() {
    const focus = () => document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus();
    requestAnimationFrame(() => {
      focusWait.current();
      // A double click opens the chat and starts its renaming: the name keeps the focus.
      if (renaming()) return;
      if (!dialogOpen()) return focus();
      // A dialog keeps it too: Ctrl+K right after a command lost the letters typed there. The veil of a rewind or a fork is one as
      // well, and may go away a moment later, which leaves the focus on nothing.
      focusWait.current = focusWhenFree(() => {
        if (!document.activeElement || document.activeElement === document.body) focus();
      });
    });
  }

  function snapshotActive() {
    if (!activeThreadId) return;
    setThreads((xs) => xs.map((x) => (x.id === activeThreadId ? syncThread(x, lines, sessionId) : x)));
  }

  /** Mở thread `t` trong khung chat. Card quyền, câu hỏi và plan không xoá: chúng gắn session và chỉ hiện ở thread của nó. */
  function showThread(t: ChatThread, keepDraft = false) {
    // Every way of opening a chat (Undo, the start) marks it read, not only `openChat` (T-177).
    if (t.unread) patchThread(t.id, { unread: false });
    setStarting("");
    setNoChat(null);
    goTo(t.workspace);
    setActiveThreadId(t.id);
    switchSession(t.sessionId);
    setLines(t.lines);
    setChatDiff(null);
    if (!keepDraft) {
      dropDraft();
    }
    // Chosen for a new chat that did not come.
    setDraftPick(null);
    setDraftReviewers(null);
  }

  /** Every way to open a chat, of any project: the open folder follows it. `inList`: it was clicked in the chat list. */
  function openChat(id: string, inList = false) {
    const t = threads.find((x) => x.id === id);
    if (!t) return;
    openSeqRef.current++;
    goTo(t.workspace);
    if (!inList) {
      setTopProject(t.workspace);
      setShowInList((v) => ({ id, n: (v?.n ?? 0) + 1 }));
    }
    setPage(null);
    // The chat list stays next to a pane that fills the window: a click there is for the conversation.
    setPaneMax(false);
    // The core too: the phone lists only chats that are not archived there.
    if (t.archived) archiveThread(id, false);
    if (t.unread) patchThread(id, { unread: false });
    if (id !== activeThreadId) {
      snapshotActive();
      showThread(t);
      if (t.workspace && !t.sessionId) {
        void createLiveSession(t.workspace)
          .then((liveId) => {
            // Another chat may be open by now: the session is this one's.
            setThreads((xs) => xs.map((x) => (x.id === id ? { ...x, sessionId: liveId } : x)));
            if (activeThreadRef.current === id) switchSession(liveId);
          })
          .catch(logRpcError);
      }
    }
    focusComposer();
  }

  /** The open chat goes away and none takes its place yet; making a new one can fail (its folder is gone). */
  function showNoChat() {
    setActiveThreadId("");
    switchSession("");
    setLines([]);
    setChatDiff(null);
  }

  /** Settings → Dữ liệu → Xoá toàn bộ: mọi chat (kể cả đã ghim) và log của Engine. Audit giữ nguyên. */
  async function clearHistory(): Promise<number> {
    const listed = (await window.silence.rpc("session.list").catch(() => ({ sessions: [] }))) as {
      sessions: { session_id: string }[];
    };
    const ids = new Set([...threads.map((t) => t.sessionId), ...listed.sessions.map((s) => s.session_id)]);
    ids.delete("");
    for (const id of ids) markRemoved(id);
    const r = (await window.silence.rpc("session.delete", { session_ids: [...ids] })) as { deleted: string[] };
    for (const id of r.deleted) forgetSession(id);
    setThreads([]);
    setUndoArc(null);
    void newChat(undefined, { fresh: true });
    return r.deleted.length;
  }

  function logRpcError(e: unknown) {
    setOutputLog((xs) => [...xs.slice(-199), `[error] ${e instanceof Error ? e.message : String(e)}`]);
  }

  /** Hết thời gian hoàn tác (toast đóng, hoặc một lần xoá khác thay toast): xoá thật ở lõi, cả phiên Claude (T-032.5). */
  async function commitDelete(u: Deleted | null) {
    if (!u?.thread.sessionId) return;
    // Deleting closes its CLI, and with it the way to stop what runs in the background.
    await u.halt;
    const sid = u.sending?.sid ?? u.thread.sessionId;
    void window.silence
      ?.rpc("session.delete", { session_ids: [sid] })
      .then((r) => {
        // Gone for good: the core closed its turn without an end event, so end the run here (T-192).
        forgetSession(sid);
        // The chat's worktree still holds work (T-146): say where, since nothing else in the app points at it now.
        const k = (r as { kept_worktrees?: Array<{ path: string; reason: KeptReason }> } | undefined)?.kept_worktrees?.[0];
        if (k) setKeptWt({ title: shownTitle(u.thread.title, t), path: k.path, reason: k.reason });
      })
      .catch(logRpcError);
  }

  function dismissUndo() {
    void commitDelete(undoDel);
    setUndoDel(null);
  }

  function deleteThread(id: string) {
    const index = threads.findIndex((t) => t.id === id);
    void commitDelete(undoDel);
    setUndoArc((u) => (u?.id === id ? null : u));
    if (index >= 0) {
      const old = threads[index];
      markRemoved(old.sessionId);
      // It runs: the AI stops now, not when the notice goes away. Undo gives the chat back, not the turn (T-351.5).
      const sending = sendingRef.current.get(old.sessionId);
      const halt = old.sessionId && chatRuns(id) ? haltChat(old.sessionId) : undefined;
      void halt?.then((ok) => {
        setUndoDel((u) => (u?.halt === halt ? { ...u, halt: undefined } : u));
        // Not when the phone wrote to it, or it was undone: then the chat is there and shows what runs.
        if (ok || threadsRef.current.some((x) => x.id === id)) return;
        const title = shownTitle(old.title, t);
        window.alert(t(undoDelRef.current?.thread.id === id ? "history.stopDeleteFailed" : "history.stopDeleteFailedGone", { title }));
      });
      // Chat đang mở: `lines` mới nhất nằm ở state, không phải bản trong `threads`.
      const thread = id === activeThreadId ? { ...old, sessionId, lines } : old;
      setUndoDel({ thread, index, wasActive: id === activeThreadId, ...(halt ? { halt } : {}), ...(sending ? { sending } : {}) });
    }
    setThreads((xs) => xs.filter((x) => x.id !== id));
    // The chat on screen is gone: a new one takes its place, no other chat comes up by itself.
    if (activeThreadId === id) void newChat();
  }

  function undoDelete() {
    const u = undoDel;
    if (!u) return;
    setUndoDel(null);
    unmarkRemoved(u.thread.sessionId);
    const id = u.thread.id;
    setThreads((xs) => (xs.some((x) => x.id === id) ? xs : [...xs.slice(0, u.index), u.thread, ...xs.slice(u.index)]));
    if (u.wasActive) reopenRef.current = id;
  }

  // Hoàn tác chat đang mở: mở lại nó khi đã về `threads`. The new chat that took its place stays unseen, for the next "New chat".
  useEffect(() => {
    const id = reopenRef.current;
    if (!id || !threads.some((x) => x.id === id)) return;
    reopenRef.current = "";
    openChat(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threads]);

  /** A file of Outputs: shown in the app when it can be, else in its folder. One that is gone leaves the list. */
  async function openOutput(path: string) {
    const sid = sessionId;
    if (showsInApp(path) && inRoots(path, diffRoots) && (await openFile(path))) return;
    if (!(await window.silence.showOutput?.(sid, path).catch(() => false))) overview.read();
  }

  /** Stop of a background task (T-351.3). The row goes with the core's `background` event; one that was gone already, by reading again. */
  async function stopTask(id: string): Promise<boolean> {
    try {
      const { ok } = (await window.silence.rpc("session.stop_background", { session_id: sessionId, id })) as { ok: boolean };
      if (!ok) overview.read();
      return true;
    } catch {
      return false;
    }
  }

  /** False: it could not be read (the reason is in Output). */
  async function openFile(rel: string, line?: number): Promise<boolean> {
    if (!workspace) return false;
    const dir = chatDir;
    const root = readRoot(rel, diffRoots);
    const newest = opening.begin();
    const chat = paneChatRef.current;
    // Not when the user clicked something else, or moved to another chat, meanwhile (T-082).
    const wanted = () => newest() && chatDirRef.current === dir && paneChatRef.current === chat;
    if (isImagePath(rel)) {
      // Ảnh không đọc được dạng chữ: mở lightbox (xem, copy, lưu).
      try {
        const img = await readWorkspaceImage(root, rel);
        if (wanted()) setLightbox({ images: [img.data_url], index: 0 });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setOutputLog((xs) => [...xs.slice(-199), `[error] ${t("app.openImageFailed", { path: rel, message })}`]);
        return !wanted();
      }
      return true;
    }
    try {
      // Đọc trước rồi mới đặt file: chip trong câu trả lời có thể trỏ tới file không tồn tại.
      const r = (await window.silence.rpc("fs.read", { workspace: root, path: rel })) as { text: string };
      if (!wanted()) return true;
      fileFromRef.current = dir;
      setFile(rel);
      showPane("files");
      setFileText(r.text);
      // A new number each time, so the same reference clicked again scrolls again.
      setReveal(line ? { path: rel, line, n: ++revealSeqRef.current } : null);
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setOutputLog((xs) => [...xs.slice(-199), `[error] ${t("app.openFailed", { path: rel, message })}`]);
      return !wanted();
    }
  }

  /** `replyTo`: `retryText` is a button under the last answer (T-390). */
  async function send(retryText?: string, modeOverride?: SessionMode, retryImages?: string[], replyTo?: string, imageFrom = imageNext) {
    const text = (retryText ?? prompt).trim();
    // Thử lại (retry): ảnh do nơi gọi đưa vào (Retry trong menu tin nhắn); không thì chỉ gửi lại chữ.
    const turnImages = retryText === undefined ? images : (retryImages ?? []);
    if (!sessionId || (!text && turnImages.length === 0) || busy || wtChanging) return;
    // Sent from beside a child AI that is open: the message, and the answer or why it was not sent, are in the chat.
    setChildOpen(null);
    if (folderIsGone || whyNotSend(activeCli, turnImages.length)) {
      // The box or the bar above it says why. What was written elsewhere (the note on a card) must not be lost.
      if (retryText !== undefined) giveBack({ prompt: text, images: turnImages, imageFrom }, true);
      return;
    }
    // `mode` là state nên không kịp cập nhật khi vừa setMode: dùng giá trị ghi đè cho lượt này.
    const turnMode = modeOverride ?? mode;
    modeSettledRef.current = true;
    setReplyOver(null);
    lastPromptRef.current = text;
    // A new turn ends "Undo rewind" (the core refuses it once a turn ran).
    rewindSeqRef.current++;
    setRewound((r) => (r?.sessionId === sessionId ? null : r));
    if (retryText === undefined) {
      setPrompt("");
      setImages([]);
    }
    // A new turn answers the plan card in words ("go ahead", feedback): close it (T-177).
    setPlanFor(sessionId, null);
    const startedAt = Date.now();
    tracksRef.current.set(sessionId, { startedAt, files: [], thoughtAt: startedAt, prompt: text, images: turnImages, imageFrom, mode: turnMode, cli: activeCli });
    const track = tracksRef.current.get(sessionId)!;
    const plan = planningStep();
    const said: ChatLine = { kind: "user", text, ...(turnImages.length ? { images: turnImages, imageFrom } : {}), at: Date.now(), ...(coreOn ? { cli: activeCli } : {}) };
    setLines((xs) => [
      ...xs,
      said,
      { kind: "narrate", verb: plan.verb, detail: plan.detail },
    ]);
    startRunFor(sessionId, startedAt);
    let sid = sessionId;
    const asked = sessionId;
    let over = () => {};
    const sending = { stopped: false, over: new Promise<void>((r) => (over = r)), sid: asked };
    sendingRef.current.set(asked, sending);
    let handed = false;
    if (turnImages.length) {
      // Lưu ảnh vào IndexedDB để mở lại thread vẫn thấy; dòng user được nhận ra qua mảng ảnh.
      void putImages(turnImages).then((ids) => {
        if (!ids) return;
        setLines((xs) => xs.map((l) => (l.kind === "user" && l.images === turnImages ? { ...l, imageIds: ids } : l)));
      });
    }
    try {
      try {
        // Mode is only sent with session.create: sync it before each turn (also finds a session the core lost).
        await window.silence.rpc("session.set_mode", { session_id: sid, mode: turnMode });
      } catch (e) {
        // Engine đã restart nên session cũ (lưu trong lịch sử) không còn: tạo session mới, giữ lịch sử hiển thị.
        if (!/unknown session/i.test(e instanceof Error ? e.message : String(e)) || !workspace) throw e;
        const old = sid;
        // Lõi: mở lại đúng chat cũ (cùng id, Claude nối tiếp phiên cũ); không được thì là phiên mới.
        sid = await createLiveSession(workspace, { reopen_session_id: old }, pick);
        // User có thể đã đổi tab trong lúc chờ: gắn session mới vào đúng thread đã gửi, không kéo khung chat theo.
        if (sessionIdRef.current === old) switchSession(sid);
        else setThreads((xs) => xs.map((x) => (x.sessionId === old ? { ...x, sessionId: sid } : x)));
        sending.sid = sid;
        sendingRef.current.set(sid, sending); // whoever stops the chat now knows it by this id
        setUndoDel((u) => (u?.thread.sessionId === old ? { ...u, thread: { ...u.thread, sessionId: sid } } : u));
        rekeyRun(old, sid);
        await window.silence.rpc("session.set_mode", { session_id: sid, mode: turnMode });
      }
      // Session cũ (resume) giữ chế độ quyền lúc tạo: đồng bộ lại theo Settings trước mỗi lượt.
      await window.silence.rpc("session.set_permission", { session_id: sid, permission: permEff }).catch(() => undefined);
      if (sending.stopped) {
        // Archived or deleted before it went out.
        const note: ChatLine = { kind: "error", message: t("app.notSent") };
        linesFor(sid, (xs) => [...markUnsent(xs, said), note]);
        setUndoDel((u) => (u?.thread.sessionId === sid ? { ...u, thread: { ...u.thread, lines: [...markUnsent(u.thread.lines, said), note] } } : u));
        endRunFor(sid);
        return;
      }
      // From here the core knows of it, and can stop it.
      handed = true;
      doneSending(sending);
      over();
      await window.silence.rpc("session.prompt", {
        session_id: sid,
        text,
        // The chat's AI (T-103.5) and its model + effort (T-132): the core hands the turn to it, with the turns it has not seen.
        ...(coreOn ? { cli: activeCli, ...promptPick(pick) } : {}),
        // Automatic review (T-103.8, T-133): when (Settings) and who (this chat's reviewers; none = no review).
        ...(coreOn ? { auto_review: prefsRef.current.autoReview, reviewers } : {}),
        ...(turnImages.length ? { images: turnImages, image_from: imageFrom } : {}),
        ...(replyTo ? { reply_to: replyTo } : {}),
      });
    } catch (e) {
      // RPC bị từ chối (vd. Engine chưa sẵn sàng): tắt busy, trả prompt, hiện thẻ lỗi chung.
      const message = e instanceof Error ? e.message : String(e);
      const stillHere = sid === sessionIdRef.current;
      if (replyTo && isReplyOver(message)) {
        // Not an error to try again: the words were an answer to something that is past.
        linesFor(sid, (xs) => withoutClick(xs, said, replyTo));
        setReplyOver(sid);
        if (!/already running/i.test(message)) endRunFor(sid);
        return;
      }
      // A message of the phone was a moment earlier: its turn runs, and its `done` ends the run. The core has no record of this one.
      const busyThere = /already running/i.test(message);
      const never = busyThere || !handed;
      linesFor(sid, (xs) => [...(never ? markUnsent(busyThere && turnImages.length ? unnumbered(xs, said) : xs, said) : xs), { kind: "error", message }]);
      setOutputLog((xs) => [...xs.slice(-199), `[error] ${message}`]);
      if (!busyThere) endRunFor(sid);
      // Chỉ trả prompt/ảnh về composer khi user còn ở thread đã gửi (không đổ sang chat khác).
      if (stillHere) {
        giveBack(busyThere ? { prompt: text, images: turnImages, imageFrom } : track, busyThere);
      }
    } finally {
      doneSending(sending);
      over();
    }
  }

  /** Yêu cầu Engine dừng lượt: cờ abort được kiểm ở đầu mỗi vòng; `done` (stop=abort) sẽ tắt busy. */
  async function stop() {
    const target = sessionId;
    if (!target || !busy) return;
    if (summarizing === target && sendingRef.current.has(target)) sendingRef.current.get(target)!.stopped = true;
    updateRunFor(target, (m) => (m ? markStopping(m) : m));
    // Engine từ chối quyền đang chờ khi abort; gỡ card ngay để không còn nút duyệt "mồ côi".
    setPermFor(target, null);
    try {
      await window.silence.rpc("session.abort", { session_id: target });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setOutputLog((xs) => [...xs.slice(-199), `[error] ${t("app.stopFailed", { message })}`]);
    }
  }

  function onChip(chip: string) {
    const byChip: Record<string, SessionMode> = {
      Ask: "ask",
      Plan: "plan",
      Agent: "agent",
    };
    if (byChip[chip]) setMode(byChip[chip]);
  }

  /** Worktree switch of the open chat: recreate its (still empty) session with the new choice. */
  async function changeWorktreeMode(next: WorktreeMode) {
    if (!workspace || !activeThreadId || activeStarted || busy) return;
    setWtModes((all) => ({ ...all, [activeThreadId]: next }));
    setWtChanging(true);
    const old = sessionId;
    try {
      const sid = await createLiveSession(workspace, { worktree: next });
      setThreads((xs) => xs.map((x) => (x.id === activeThreadId ? { ...x, sessionId: sid } : x)));
      // The user may have opened another chat meanwhile: that one keeps its own session.
      if (activeThreadRef.current === activeThreadId) switchSession(sid);
      if (old) void window.silence.rpc("session.delete", { session_ids: [old] }).catch(() => undefined);
    } catch (e) {
      setOutputLog((xs) => [...xs.slice(-199), `[error] ${e instanceof Error ? e.message : String(e)}`]);
    } finally {
      setWtChanging(false);
    }
  }

  const wtWorking = (sid: string, on: boolean) => {
    wtGen.current++;
    setWtBusy(({ [sid]: _was, ...rest }) => (on ? { ...rest, [sid]: true } : rest));
    if (!on) setWtTick((n) => n + 1);
  };
  /** A chat of an earlier run is opened in the core first, as a message would. */
  async function wtCall(sid: string, method: "worktree.merge" | "worktree.discard", params: Record<string, unknown> = {}): Promise<unknown> {
    const call = () => window.silence.rpc(method, { session_id: sid, ...params });
    try {
      return await call();
    } catch (e) {
      if (!/unknown session/i.test(e instanceof Error ? e.message : String(e)) || !workspace) throw e;
      await createLiveSession(workspace, { reopen_session_id: sid }, pick);
      return call();
    }
  }

  /** How it went is kept with the chat and said in its conversation: the details may be hidden by then, or another chat open. */
  async function mergeWorktreeHere(allowMarkers?: string[]) {
    const sid = sessionId;
    const w = worktrees[sid];
    if (!w || busy || wtBusy[sid]) return;
    // What goes in: after the merge the branch has nothing left to show.
    const files = wtStatus?.sid === sid ? wtStatus.files : [];
    wtWorking(sid, true);
    let r: MergeOutcome;
    try {
      r = (await wtCall(sid, "worktree.merge", { title: threadTitleRef.current, ...(allowMarkers ? { allow_markers: allowMarkers } : {}) })) as MergeOutcome;
    } catch (e) {
      r = { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
    wtWorking(sid, false);
    setWtMerges((all) => ({ ...all, [sid]: { outcome: r, files: r.ok ? files : [], diff: r.ok ? diff : null } }));
    if (r.ok) setWtStatus((st) => (st?.sid === sid ? { ...st, files: [], commits: 0, unmerged: [] } : st));
    const stuck = r.conflicts ?? r.markers;
    const text = r.ok
      ? t("wt.mergedTitle", { files: filesText(files.length, t), base: w.base, commit: r.commit ?? "" })
      : stuck?.length
        ? t("wt.saidStuck", { base: w.base, files: filesText(stuck.length, t) })
        : t("wt.saidRefused", { base: w.base, message: r.message ?? "" });
    linesFor(sid, (xs) => [...xs, { kind: "sys", text, notice: true }]);
  }

  async function discardWorktreeHere() {
    const sid = sessionId;
    if (!worktrees[sid] || busy || wtBusy[sid]) return;
    wtWorking(sid, true);
    try {
      await wtCall(sid, "worktree.discard");
      setWorktrees(({ [sid]: _gone, ...rest }) => rest);
      setFolders((all) => ({ ...all, [sid]: "" }));
      setWtStatus((st) => (st?.sid === sid ? null : st));
      dropMerge(sid);
      linesFor(sid, (xs) => [...xs, { kind: "sys", text: t("wt.discarded"), notice: true }]);
      // The block the focus was in is gone.
      if (sessionIdRef.current === sid) focusComposer();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setWtMerges((all) => ({ ...all, [sid]: { outcome: { ok: false, message }, files: [], diff: null } }));
    } finally {
      wtWorking(sid, false);
    }
  }

  /** Resume a Claude desktop / terminal session as a core session in a new chat (roadmap 1.10). */
  async function continueExternal(item: ExternalItem, transcript: ExternalLine[]) {
    if (!workspace || !samePath(item.workspace, workspace)) return;
    const at = Date.parse(item.updated_at) || Date.now();
    const initial: ChatLine[] = [];
    for (const l of transcript) {
      if (l.role === "user") initial.push({ kind: "user", text: l.text });
      else {
        initial.push({ kind: "token", text: l.text });
        initial.push({ kind: "worked", ms: 0, at });
      }
    }
    openSeqRef.current++;
    setVeil("app.opening");
    try {
      const sid = await createLiveSession(workspace, { resume_backend_session: item.backend_session_id });
      setExternalView(null);
      beginThread(workspace, sid, initial, { title: item.title || undefined });
    } catch (e) {
      setOutputLog((xs) => [...xs.slice(-199), `[error] ${e instanceof Error ? e.message : String(e)}`]);
    } finally {
      setVeil("");
    }
  }

  /** Pick a permission mode (menu by the chat input or Settings); applies to the open session now. */
  function changePermMode(m: UiPermMode) {
    setPermMode(m);
    savePermMode(m);
    const eff = effectivePermMode(m, coreOn, bypassEnabled);
    if (sessionId) {
      void window.silence.rpc("session.set_permission", { session_id: sessionId, permission: eff }).catch(() => undefined);
    }
  }

  /** Settings switch; turning Bypass off while in Bypass falls back to Auto. */
  function changeBypassEnabled(on: boolean) {
    setBypassEnabled(on);
    saveBypassEnabled(on);
    if (!on && permMode === "bypass") changePermMode("auto");
  }

  /**
   * Answer a TS core permission card. `allow`/`scope` are sent too: the core reads them when `decision` is missing (`toAnswer`).
   * The card goes away and the turn's log gets a receipt step ("Allowed · this once · npm test").
   */
  async function answerCorePerm(a: PermAnswer, opts: { note?: boolean } = {}): Promise<boolean> {
    const p = perm;
    if (!p || permBusy) return false;
    setPermBusy(true);
    setPermError(false);
    try {
      const res = await window.silence.rpc("session.permission", {
        session_id: p.session_id,
        request_id: p.request_id,
        decision: a,
        allow: a === "allow_once" || a === "allow_always",
        scope: "once",
      });
      // Still on screen: the turn's end has not already logged it as expired.
      const shown = permsRef.current[p.session_id]?.request_id === p.request_id;
      setPermFor(p.session_id, null);
      // The card had expired (its turn ended first, T-107): say so instead of a receipt; nothing ran.
      if (answerExpired(res)) {
        setNoteFor(null);
        if (shown) linesFor(p.session_id, (xs) => [...xs, { kind: "sys", text: expiredPermText(p, "late", t) }]);
        return false;
      }
      const allowed = a === "allow_once" || a === "allow_always";
      const scope = a === "allow_always" ? t("perm.receipt.always") : a === "allow_once" ? t("perm.receipt.once") : opts.note ? t("perm.receipt.note") : "";
      const target = permTarget(p);
      linesFor(p.session_id, (xs) => [...xs, { kind: "narrate", verb: allowed ? "Allowed" : "Denied", detail: scope ? `${scope} · ${target}` : target }]);
      return true;
    } catch {
      setPermError(true);
      return false;
    } finally {
      setPermBusy(false);
      // Another card of this chat may still wait behind the one answered (T-213).
      resyncRef.current();
    }
  }

  /**
   * "Deny with a note": deny the card, stop the turn (like Claude Code's "No, tell Claude what to do
   * differently"), then send the note as the next message once the turn has ended.
   */
  async function denyWithNote() {
    const p = perm;
    const note = prompt.trim();
    if (!p || !note) return;
    if (!(await answerCorePerm("deny", { note: true }))) return;
    setNoteFor(null);
    setPrompt("");
    // A note that names an image of the box takes them along; else they wait there for the next message.
    const along = namesOwn(note, draftFrom.current, images.length);
    if (along) setImages([]);
    pendingNoteRef.current = { sid: p.session_id, text: note, ...(along ? { images, from: draftFrom.current } : {}) };
    updateRunFor(p.session_id, (m) => (m ? markStopping(m) : m));
    await window.silence.rpc("session.abort", { session_id: p.session_id }).catch(() => undefined);
  }

  /** Answer (or skip, `null`) the open question card; the turn's log gets a receipt step. */
  async function answerQuestion(answers: Record<string, string> | null) {
    const q = question;
    if (!q || questionBusy) return;
    setQuestionBusy(true);
    setQuestionError(false);
    try {
      const res = await window.silence.rpc("session.answer", answers ? { session_id: q.session_id, request_id: q.request_id, answers } : { session_id: q.session_id, request_id: q.request_id, cancel: true });
      const shown = questionsRef.current[q.session_id]?.request_id === q.request_id;
      setQuestionFor(q.session_id, null);
      if (answerExpired(res)) {
        if (shown) linesFor(q.session_id, (xs) => [...xs, { kind: "sys", text: t("question.expired") }]);
        return;
      }
      const first = answers ? Object.values(answers)[0] ?? "" : "";
      const detail = first.length > 72 ? `${first.slice(0, 71)}…` : first;
      linesFor(q.session_id, (xs) => [...xs, answers ? { kind: "narrate", verb: t("question.receipt"), detail } : { kind: "narrate", verb: t("question.receiptSkip"), detail: q.questions[0]?.header ?? "" }]);
    } catch {
      setQuestionError(true);
    } finally {
      setQuestionBusy(false);
      resyncRef.current();
    }
  }

  async function approvePlan() {
    if (!sessionId || busy || goneAi || folderIsGone) return;
    // Claude has left plan mode already (its ExitPlanMode is allowed): ask it to implement in Agent mode.
    setPlanFor(sessionId, null);
    setMode("agent");
    void send(t("app.approvePlanMsg"), "agent");
  }

  function revisePlan() {
    // Giữ mode Plan; góp ý gõ vào ô nhập sẽ được model dùng để sửa và nộp lại plan.
    setMode("plan");
    setPrompt((p) => (p.trim() ? p : t("app.revisePlanPrompt")));
    focusComposer();
  }

  async function attachEdited(png: Blob, text: string): Promise<string | null> {
    // "Gửi cho agent" từ trình chỉnh sửa ảnh: đính PNG đã đánh dấu + điền sẵn yêu cầu; user tự gửi.
    const file = new File([png], "anh-danh-dau.png", { type: "image/png" });
    const r = await imagesFromFiles([file], images, t);
    if (!r.images.length) return r.error ?? t("app.attachFailed");
    setImages((xs) => [...xs, ...r.images]);
    // Ô nhập đang có chữ thì giữ lại, đặt sau yêu cầu sửa.
    setPrompt((p) => (p.trim() ? `${text.endsWith("\n") ? text : `${text}\n`}${p}` : text));
    focusComposer();
    return null;
  }

  // The open chat's own folder (T-082): its worktree when split off, else the opened folder.
  const chatOfWorkspace = threads.find((x) => x.id === activeThreadId)?.workspace;
  const folderKnown = !sessionId || folders[sessionId] !== undefined;
  const chatDir = chatFolder(workspace, chatOfWorkspace, sessionId ? folders[sessionId] : "");
  const chatDirRef = useRef(chatDir);
  chatDirRef.current = chatDir;
  // Asked when a chat is opened; a message sent later finds out by itself (`createLiveSession`).
  useEffect(() => {
    if (!coreOn || !chatOfWorkspace) return setGoneFolder("");
    let live = true;
    void folderGone(chatOfWorkspace).then((gone) => live && setGoneFolder(gone ? chatOfWorkspace : ""));
    return () => {
      live = false;
    };
  }, [coreOn, activeThreadId, chatOfWorkspace, folderTick]);
  const folderIsGone = Boolean(goneFolder) && goneFolder === chatOfWorkspace;
  /** Folder the file in the code view was read from. */
  const fileFromRef = useRef("");
  const worktreeHere = worktrees[sessionId];
  // Ask the core on every chat switch: a restored chat, or a folder that is gone meanwhile (discard).
  useEffect(() => {
    if (!coreOn || !sessionId) return;
    let stale = false;
    void window.silence
      .rpc("session.folder", { session_id: sessionId })
      .then((r) => {
        const folder = (r as { folder?: string | null }).folder ?? "";
        if (!stale) setFolders((all) => (all[sessionId] === folder ? all : { ...all, [sessionId]: folder }));
      })
      .catch(() => {
        if (!stale) setFolders((all) => (sessionId in all ? all : { ...all, [sessionId]: "" }));
      });
    return () => {
      stale = true;
    };
  }, [coreOn, sessionId, worktreeHere]);
  // First in the list = the chat's folder; relative paths are read from it.
  const diffRoots = [chatDir || undefined, worktrees[sessionId]?.path, workspace || undefined];
  /** Folders open in the file tree and its filter, kept across chats: a worktree has the same paths. */
  const treeOpenRef = useRef(new Map<string, { open: { current: Set<string> }; filter: { current: string } }>());
  if (!treeOpenRef.current.has(workspace)) treeOpenRef.current.set(workspace, { open: { current: new Set() }, filter: { current: "" } });
  const treeKept = treeOpenRef.current.get(workspace)!;
  // A file view stays put when a diff arrives (the agent may just have written it), a rewind put files
  // back, or the chat's folder changes (T-082): read it again. A folder without that file closes the view. One effect, so
  // an older read can never overwrite a newer one.
  useEffect(() => {
    if (!file || !chatDir || !folderKnown) return;
    const moved = fileFromRef.current !== chatDir;
    let stale = false;
    void window.silence
      .rpc("fs.read", { workspace: readRoot(file, diffRoots), path: file })
      .then((r) => {
        if (stale) return;
        fileFromRef.current = chatDir;
        setFileText((r as { text: string }).text);
        if (moved) setReveal(null);
      })
      .catch(() => {
        if (stale || !moved) return;
        setFile(null);
        setFileText("");
      });
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diff, chatDir, folderKnown, file, fileTick]);
  /** Explorer badges: the open chat's diff (`A` when the file is new), relative like the tree. */
  const explorerBadges = useMemo<Record<string, ExplorerBadge>>(
    () => (diff ? { [shownPath(diff.path, [chatDir])]: diff.before === "" ? "A" : "M" } : {}),
    [diff, chatDir],
  );

  const wsName = (workspace || threads.find((t) => t.workspace)?.workspace || "")
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .pop() ?? "";
  const wp = appearance.wallpaper === "mountains" ? `url(${mountains})` : "";
  const pickerModels = allModels;
  const askedAt = lines.flatMap((l, i) => (l.kind === "user" ? [i] : []));
  /** Lượt đang chạy thuộc thread đang mở? Thread khác chỉ thấy composer khoá, không thấy pulse/Stop. */
  const busyHere = busy;
  /** Other chats may run at the same time (roadmap 1.11); the core queues beyond its limit. */
  const busyElsewhere = false;
  const permHere = perm;
  const noteActive = Boolean(permHere?.risk?.level) && noteFor === permHere?.session_id;
  // The card went away (answered, stopped, turn ended): leave note mode so the next card starts clean.
  useEffect(() => {
    if (!permHere) setNoteFor(null);
  }, [permHere]);
  // Send the note of "Deny with a note" once that chat's denied turn has stopped.
  useEffect(() => {
    const n = pendingNoteRef.current;
    if (!n || n.sid !== sessionId || busy) return;
    pendingNoteRef.current = null;
    void send(renumber(n.text, n.from ?? 1, n.images?.length ?? 0, imageNext), undefined, n.images);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, sessionId]);
  /** Titlebar chip + history dots: which chats wait for the user, run, or finished unseen (T-177). */
  const prsById = useMemo(() => prsByThread(threads, prs), [threads, prs]);
  const attentionInput: AttentionInput = { threads, workspace, activeId: activeThreadId, runs, perms, questions, plans, cuts, now: attentionNow };
  const attention = chatAttention(attentionInput);
  // Changes tab (T-372.4): read again when a turn starts or ends, the chat moves to another folder, files were put back, or the conversation was cut.
  const changesStamp = `${busyHere}:${fileTick}:${contextTick}:${chatDir}`;
  const allChanges = useChatChanges({ on: coreOn && (paneShows("changes") || paneShows("home")), sessionId, workspace, scope: "chat", stamp: changesStamp });
  const lastChanges = useChatChanges({ on: coreOn && paneShows("changes") && changesScope === "turn", sessionId, workspace, scope: "turn", stamp: changesStamp });
  useEffect(() => setChangesScope("chat"), [sessionId]);
  /** The edit on the diff card when the running turn began: not one of that turn. */
  const [diffBefore, setDiffBefore] = useState<Diff | null>(null);
  useEffect(() => {
    if (busyHere) setDiffBefore(diff);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as it was at the start of the turn
  }, [busyHere, sessionId]);
  /** The AI asks something in the open chat: the pane may not cover it. */
  const waitsHere = attention.byId[activeThreadId]?.state === "waiting";
  useEffect(() => {
    if (waitsHere) setPaneMax(false);
  }, [waitsHere, paneMax]);
  const explainOff: MsgKey | undefined = waitsHere ? "changed.explainWaiting" : busy ? "changed.explainBusy" : !sessionId || goneAi || folderIsGone || whyNotSend(activeCli, 0) ? "changed.explainNot" : undefined;
  const fixOff: MsgKey | undefined = waitsHere
    ? "changed.explainWaiting"
    : busy
      ? "changed.explainBusy"
      : mode === "ask" || mode === "plan"
        ? "wt.fixReadOnly"
        : !sessionId || goneAi || folderIsGone || whyNotSend(activeCli, 0)
          ? "changed.explainNot"
          : undefined;
  const wtHere = worktrees[sessionId];
  const wtNow = wtStatus?.sid === sessionId ? wtStatus : null;
  const wtMerge = wtMerges[sessionId];
  /** The open chat's worktree, in the Changes part of the details. */
  const wtBlock: WorktreeChangesProps | undefined = wtHere && {
    w: wtHere,
    files: wtNow?.files,
    unmerged: wtNow?.unmerged ?? [],
    working: wtBusy[sessionId],
    busy,
    kept: wtNow ? wtKept[sessionId] === keptMark(wtNow.files, wtNow.commits) : false,
    outcome: wtMerge?.outcome,
    merged: wtMerge?.files,
    fixOff: fixOff && t(fixOff),
    onMerge: (allowMarkers) => void mergeWorktreeHere(allowMarkers),
    onFix: (files) => void (fixOff ? undefined : send(fixPrompt(wtHere, files, t))),
    onKeep: (keep) => setWtKept((all) => ({ ...all, [sessionId]: keep && wtNow ? keptMark(wtNow.files, wtNow.commits) : "" })),
    sharedWith: async () => ((await window.silence.rpc("worktree.status", { session_id: sessionId, shared: true })) as { shared?: string[] }).shared ?? [],
    onDiscard: () => void discardWorktreeHere(),
    onClose: () => dropMerge(sessionId),
  };
  function explainChanges() {
    if (explainOff) return;
    setPaneMax(false);
    // In Plan mode the AI would answer with a plan.
    void send(explainPrompt(changesScope), mode === "plan" ? "ask" : undefined);
  }
  const dots = chatDots(attentionInput, prsById);
  const chatList = useChatList({ threads, workspace, activeId: activeThreadId, top: topProject, dots });
  useAutoArchive({
    on: coreOn,
    threads,
    prs: prsById,
    held: (id) => {
      const x = threads.find((y) => y.id === id);
      const state = x && attentionOf(x, attentionInput)?.state;
      // The open chat never goes away under the user's hands: it waits until they open another one (T-351.5).
      return !x || id === activeThreadId || renaming() || state === "running" || state === "waiting" || Boolean(cuts[x.sessionId]);
    },
    ask: (sid, archived) =>
      window.silence.rpc("session.archive", { session_id: sid, archived, ...(archived ? { if_idle: true } : {}) }) as Promise<{ busy?: boolean }>,
    archive: (id) => archiveThread(id, true, "auto"),
    setDone: (id, done) => patchThread(id, { autoArchive: { done } }),
    onError: logRpcError,
  });
  const putAway = autoArchived.flatMap((id) => threads.find((x) => x.id === id) ?? []);

  const composerEl = (
    <Composer
      projectMenu={
        workspace && !activeStarted && !busyHere ? (
          <ProjectMenu projects={projectsOf(threads, workspace)} open={workspace} onPick={(dir) => void pickProject(dir)} onOther={() => void openWorkspace((dir) => void (activeStartedRef.current ? newChatRef.current(dir) : pickProject(dir)))} />
        ) : null
      }
      aiLimit={(cli) => limitOf(ringOf(quotaUse, cli, outNow(quota, cli, quotaNow), quotaNow), quotaNow, t)}
      permMenu={
        <>
          <PermModeMenu
            mode={permEff}
            onMode={changePermMode}
            coreOn={coreOn}
            bypassEnabled={bypassEnabled}
            onOpenSettings={() => openSettings("permissions")}
            readOnly={mode === "ask" || mode === "plan"}
          />
          {/* Chosen once, before the first message (T-139); the chat details show it afterwards. */}
          {coreOn && workspace && activeThreadId && !activeStarted && !busy ? (
            <WorktreeMenu mode={wtModes[activeThreadId] ?? "auto"} onMode={(m) => void changeWorktreeMode(m)} />
          ) : null}
        </>
      }
      prompt={prompt}
      onPrompt={(v) => {
        setPrompt(v);
        // Typing while a core card waits answers that card with a note (docs/frontend/chat.md).
        if (v.trim() && permHere?.risk?.level && noteFor !== permHere.session_id) setNoteFor(permHere.session_id);
      }}
      images={images}
      onImages={setImages}
      imageFrom={imageNext}
      onSend={() => void (noteActive ? denyWithNote() : send())}
      note={noteActive ? { onCancel: () => setNoteFor(null) } : undefined}
      onSendAs={(m) => {
        if (whyNotSend(activeCli, images.length)) return;
        setMode(m);
        void send(undefined, m);
      }}
      onChip={onChip}
      mode={mode}
      {...(coreOn && (sessionId || starting) ? { cli: activeCli, onCli: setThreadCli } : {})}
      model={model}
      models={pickerModels}
      modelsLoading={Boolean(modelsLoading[activeCli])}
      onModelMenu={retryModelsIfEmpty}
      aiModels={modelsByCli}
      aiModelsLoading={modelsLoading}
      onAiModels={loadModels}
      onAiModel={(cli, m) => setPick({ ...withCli(pick, cli, usualPick(prefs.newChatPick)), model: m, effort: "auto" })}
      onModel={setModel}
      effort={effort}
      onEffort={setEffort}
      {...(coreOn ? { reviewers, onReviewers: setReviewers } : {})}
      busy={busyHere}
      onStop={() => void stop()}
      disabled={!sessionId || busyElsewhere || folderIsGone || wtChanging}
      context={contextUsage}
      onContextOpen={() => setContextTick((n) => n + 1)}
      {...(coreOn && !goneAi ? { onCompact: compactChat, compacting: compacting.includes(sessionId) } : {})}
      chatId={activeThreadId}
      draftNo={draftNo}
      spend={spend}
    />
  );

  /** The screen of a new chat, also at a start while the core has not made it yet (T-372.15). */
  const blank = !noChat && !lines.length && !activeStarted && !plan && !busyHere;
  const chatMain = (
    <CommandContext.Provider value={commandActions}>
    <div className="chat-col-fill">
      <div className={`chat-col${blank ? " start" : ""}`}>
        <ChatPane
          transcript={prefs.transcript}
          lines={lines}
          plan={plan}
          perm={permHere}
          question={question}
          questionBusy={questionBusy}
          questionError={questionError}
          turnAi={aiName(tracksRef.current.get(sessionId)?.cli ?? activeCli)}
          background={overview.background[sessionId]?.running}
          onAnswerQuestion={(a) => void answerQuestion(a)}
          onOpenPermissions={() => openSettings("permissions")}
          diff={diff}
          sessionId={sessionId}
          hasSession={Boolean(sessionId || starting || workspace)}
          noChat={noChat ? { why: noChat.why, onRetry: () => void newChat(noChat.dir, { again: true }) } : undefined}
          wsName={wsName}
          workspace={chatDir || undefined}
          worktreePath={worktrees[sessionId]?.path}
          diffMergedInto={wtMerges[sessionId]?.outcome.ok && diff && diff === wtMerges[sessionId]?.diff ? worktrees[sessionId]?.base : undefined}
          busy={busyHere}
          run={busyHere ? run : null}
          mode={mode}
          onOpenFile={(p, line) => void openFile(p, line)}
          onOpenPreview={openPreview}
          onApprovePlan={() => void approvePlan()}
          onRevisePlan={revisePlan}
          permBusy={permBusy}
          permError={permError}
          onAnswer={(a) => void answerCorePerm(a)}
          // The folder the core gave for this chat, never `chatDir`: that one is the opened folder while the chat's own is unknown or another folder is being opened.
          permRoots={folders[sessionId] ? [folders[sessionId], ...diffRoots] : undefined}
          onDenyNote={
            permHere?.risk?.level
              ? () => {
                  setNoteFor(permHere.session_id);
                  focusComposer();
                }
              : undefined
          }
          onLesson={coreOn ? (user, answer) => setLessonFor({ user, answer }) : undefined}
          onShowDiff={() => {
            opening.cancel();
            setPickLatest(sessionId);
            showPane("changes");
          }}
          onForkChat={(endLine) => void forkChat(endLine)}
          onForkFrom={(userLine) => void forkFrom(userLine)}
          onRewind={(userLine) => void rewindTo(userLine)}
          onRestoreCode={(userLine) => void restoreCodeTo(userLine)}
          rewound={
            rewound && rewound.sessionId === sessionId
              ? { text: rewound.text, onUndo: rewound.undo ? () => void undoRewind() : undefined }
              : undefined
          }
          replyOver={replyOver === sessionId}
          onReply={
            goneAi || folderIsGone || waiting[sessionId]?.some((m) => !m.held)
              ? undefined
              : (text, id) => {
                  void send(text, undefined, undefined, id);
                  focusComposer();
                }
          }
          onRetryTurn={goneAi || folderIsGone ? undefined : (userLine) => void rewindTo(userLine, true)}
          onSummarize={(userLine, range) => void summarizeAt(userLine, range)}
          onPinChapter={(userLine, title) =>
            setLines((xs) =>
              xs.map((l, i) => {
                if (i !== userLine || l.kind !== "user") return l;
                if (title) return { ...l, chapter: title };
                const { chapter: _drop, ...rest } = l;
                return rest;
              }),
            )
          }
          onAttachMessage={attachMessage}
          onMentionImage={(n) => mentionImage(n, promptRef.current, setPrompt)}
          onOpenWorkspace={() => void openWorkspace()}
          onRetry={goneAi || folderIsGone || outNow(quota, activeCli, quotaNow) ? undefined : (text, resend = []) => {
            if (cannotSend(resend.length)) return;
            const failed = [...lines].reverse().find((l) => l.kind === "user");
            const again = text !== undefined && failed?.kind === "user" ? backInBox(failed, NO_DRAFT, imageNext).text : lastPromptRef.current;
            // Lỗi đã trả prompt về composer: gửi lại thì dọn đi để không gửi trùng lần nữa.
            // Câu đã sửa thì là bản nháp mới: giữ nguyên cả chữ lẫn ảnh.
            if (prompt.trim() === again.trim()) {
              setPrompt("");
              setImages((xs) => xs.filter((x) => !resend.includes(x)));
            }
            void send(again, undefined, resend);
          }}
          onAttachEdited={attachEdited}
          reveal={hitReveal && hitReveal.threadId === activeThreadId ? hitReveal : null}
        />
        {activeThreadId && waiting[sessionId]?.length ? (
          <WaitingMessages
            messages={waiting[sessionId]!}
            running={busyHere}
            onSend={(id) => window.silence.rpc("session.waiting_send", { session_id: sessionId, id })}
            onRemove={(id) => window.silence.rpc("session.waiting_remove", { session_id: sessionId, id })}
          />
        ) : null}
        {coreDown ? (
          <CoreBanner
            down={coreDown}
            onRestart={() =>
              window.silence
                .rpc("core.restart")
                .then((r) => applyCoreState(r as { running?: boolean } | null))
                .catch(() => undefined)
            }
          />
        ) : null}
        {/* At a start also before there is a chat, but not where the last one may still come up (`back`): it would take what is written. */}
        {activeThreadId || starting || (workspace && !noChat && !back) ? (
          <>
            {folderIsGone ? <GoneFolderBar path={goneFolder} onCheck={() => setFolderTick((n) => n + 1)} /> : null}
            {coreOn && goneAi ? <GoneAiBar cli={activeCli} onSwitch={setThreadCli} onSettings={() => openSettings("ais", activeCli)} onFocusLost={focusComposer} /> : null}
            {coreOn && !goneAi && !busyHere && cuts[sessionId] && !waiting[sessionId]?.some((m) => !m.held) ? <CutOffBar cli={cuts[sessionId]!.cli} onContinue={() => void send(t("cut.say"), undefined, [])} /> : null}
            {coreOn && sessionId && !goneAi && quotaHidden[activeCli] !== quota[activeCli]?.at ? (
              <QuotaBar
                cli={activeCli}
                clis={getAis().ais}
                quota={quota}
                now={quotaNow}
                onSwitch={setThreadCli}
                accounts={quotaAccounts?.cli === activeCli ? quotaAccounts.list : []}
                onUseAccount={(id) => void applyAccount(activeCli, id)}
                switching={accountSwitch?.cli === activeCli && accountSwitch.busy}
                error={accountSwitch?.cli === activeCli ? accountSwitch.error : ""}
                onDismiss={() => setQuotaHidden((h) => ({ ...h, [activeCli]: quota[activeCli]?.at ?? 0 }))}
              />
            ) : null}
            {coreOn && sessionId && !goneAi && !busyHere ? (
              <CacheBar chat={sessionId} cli={activeCli} cache={contextUsage.find((a) => a.cli === activeCli)?.cache} model={model} models={pickerModels} onModel={setModel} onSummarize={askedAt.length > 1 ? () => void summarizeAt(askedAt.at(-1)!, "upto") : undefined} />
            ) : null}
            {composerEl}
          </>
        ) : null}
        {blank ? (
          <SinceLast
            rows={sinceLast(threads, dots)}
            onOpen={openChat}
            jobs={coreOn ? jobs.unseen : 0}
            onJobs={() => {
              togglePage("jobs");
              focusComposer();
            }}
          />
        ) : null}
      </div>
    </div>
    </CommandContext.Provider>
  );

  const filesWidth = paneMax ? winWidth - left.chats : paneShown;
  /** Back from a file to the tree; a file still being read does not come up after that. */
  function closeFile() {
    opening.cancel();
    setFile(null);
    setFileText("");
  }
  function toggleHistory() {
    if (historyFolded) setHistoryKept(true);
    else setHistoryHidden((v) => !v);
  }

  /** The open conversation has something to tell: not a chat nobody wrote in, a page or a session from elsewhere. */
  const hasDetails = !page && !externalView && Boolean(activeThreadId) && activeStarted;
  /** The pane takes the place of the details: closing it brings them back. */
  const detailsShown = hasDetails && detailsOn && !panelOpen ? fitDetails(detailsWidth, winWidth, left.chats) : 0;
  const showDetails = detailsShown > 0;
  /** Not `busy`: while a chat is compacted or summarized no turn runs. */
  const stepsHere = showDetails && run ? stepsOfTurn(lines) : undefined;
  /** Asked for by hand, the details may close other columns; null: not even that makes room (a page zoomed far in). */
  const detailsRoom = showDetails ? null : roomForDetails({ window: winWidth, chats: historyHidden ? 0 : chatsWidth, details: detailsWidth });
  const canToggleDetails = hasDetails && (showDetails || detailsRoom !== null);
  function toggleDetails() {
    if (!canToggleDetails) return;
    if (detailsRoom === null) return setDetailsOn(false);
    setDetailsOn(true);
    setPanelOpen(false);
    if (detailsRoom) setChatsWidth(detailsRoom);
  }
  /** Dragging the chat list stops where the column right of the chat would have to go: nothing folds under the pointer. */
  const resizeChats = (w: number) => setChatsWidth(clampColumn(Math.min(w, winWidth - CHAT_MIN - (showDetails ? DETAILS.min : panelOpen ? PANE_MIN : 0)), CHATS));

  // A column went away with the focus in it: with the focus on nothing, Esc would deny a waiting approval card.
  const columnsBefore = useRef<boolean[]>([]);
  useEffect(() => {
    const now = [!historyOff, showDetails, panelOpen];
    // Or came up, and the button that stood in for it went away with the focus (ShowChats, the tools button).
    const gone = columnsBefore.current.some((was, i) => was !== now[i]);
    columnsBefore.current = now;
    // The pane is hidden, not taken away: what had the focus in it keeps it for a moment more.
    if (gone && (document.activeElement === document.body || !document.activeElement?.checkVisibility())) focusComposer();
  }, [historyOff, showDetails, panelOpen]);

  function togglePage(which: "metrics" | "jobs") {
    setExternalView(null);
    setPage((v) => (v === which ? null : which));
  }

  /** File on screen in the Files or Changes tab, as "Open File in VS Code" sends it. */
  const toolShown: OwnTab | null = panelOpen && panelTab !== "home" && panelTab !== "browser" ? panelTab : null;
  const shownFile = paneShows("files") ? file : paneShows("changes") ? changedShown : null;
  const shownTarget = shownFile ? vscodeTarget(shownFile, [...diffRoots, allChanges.changes?.root]) : null;

  async function openInVsCode(req: { root: string; path?: string }) {
    let message = "";
    try {
      const r = await window.silence.vscode!.open(req);
      if (!r.ok) message = r.message ?? "";
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
    }
    if (!message) return;
    setOutputLog((xs) => [...xs.slice(-199), `[error] ${t("menu.vscodeFailed", { message })}`]);
    showPane("output");
  }

  /** "Open folder in VS Code" of a chat: the folder it works in. Asked now, a chat that was not opened yet has a copy of its own too. */
  async function openChatFolder(id: string) {
    const chat = threads.find((x) => x.id === id);
    if (!chat) return;
    const known = chat.sessionId && (folders[chat.sessionId] || (await window.silence.rpc("session.folder", { session_id: chat.sessionId }).then((r) => (r as { folder?: string | null }).folder, () => "")));
    await openInVsCode({ root: known || chat.workspace });
  }

  /** Closes the tool on screen, as its × does. */
  function closeTool(tab: OwnTab) {
    if (tab === "files") closeFile();
    updatePane((s) => closePaneTab(s, tab));
  }

  /** Go to a chat as by a click in the list: its project stays where it is, only the row is scrolled to. */
  function stepTo(id: string | null) {
    if (!id) return;
    openChat(id, true);
    setShowInList((v) => ({ id, n: (v?.n ?? 0) + 1 }));
  }
  const waitingChat = nextNeedingYou(attention.rows, activeThreadId) ?? attention.rows.find((x) => x.att.state === "waiting")?.thread.id ?? null;

  /** Every command, from a key, More, Ctrl+K or a button (T-217, `appMenu.ts`). */
  function runMenu(cmd: MenuCmd) {
    switch (cmd) {
      case "newChat": return void newChat();
      case "openFolder": return void openWorkspace();
      case "closeTool": return void (toolShown && closeTool(toolShown));
      case "openFileInVsCode": return void (shownTarget && openInVsCode(shownTarget));
      case "openFolderInVsCode": return void ((chatDir || workspace) && openInVsCode({ root: chatDir || workspace }));
      case "settings": return openSettings();
      case "closeWindow": return void window.silence?.window.close();
      case "quit": return void window.silence?.appCommand?.("quit");
      case "toggleChanges": return togglePane("changes");
      case "toggleFiles": return togglePane("files");
      case "toggleAgents": return toggleHistory();
      case "toggleDetails": return toggleDetails();
      case "togglePanel": return setPanelOpen((v) => !v);
      case "terminal": return showPane("terminal");
      case "togglePreview": return togglePane("preview");
      case "toggleJobs": return void (coreOn && togglePage("jobs"));
      case "toggleMetrics": return void (coreOn && togglePage("metrics"));
      case "phone": return openRemote();
      case "nextChat": return stepTo(stepChat(listedIds(chatList.input), activeThreadId, 1));
      case "prevChat": return stepTo(stepChat(listedIds(chatList.input), activeThreadId, -1));
      case "nextNeedingYou": return void (waitingChat && openChat(waitingChat));
      case "quickOpen": return setQuickOpen(true);
      case "stop": return void stop();
      case "modeAgent": return setMode("agent");
      case "modePlan": return setMode("plan");
      case "modeAsk": return setMode("ask");
      case "shortcuts": return openSettings("shortcuts");
      case "logs": return showPane("output");
      case "dataFolder": return void window.silence?.openDataDir?.();
      case "reload": return void window.silence?.appCommand?.("reload");
      case "devTools": return void window.silence?.appCommand?.("devTools");
      case "about": return openSettings("about");
    }
  }
  menuRef.current = runMenu;

  /** Something may have taken the focus with it: on nothing, Esc would deny a waiting approval card. After what the command opens. */
  function runAndSettle(cmd: MenuCmd) {
    runMenu(cmd);
    requestAnimationFrame(() => {
      if (!document.activeElement || document.activeElement === document.body) focusComposer();
    });
  }

  function openRemote() {
    if (!coreOn) return;
    remoteAuto.current = false;
    remote.look();
    setRemoteOpen(true);
  }
  const phone = remote.status && panelState(remote.status);
  const moreItems: MenuItem[] = MORE.filter((x) => coreOn || (x !== "phone" && x !== "toggleMetrics")).map((x) => {
    if (x === "-") return "divider";
    const Icon = MORE_ICON[x]!;
    const note = x === "phone" && remote.status?.connected ? t("shell.connected") : shortcutLabel(x);
    return { id: x, label: t(CMD_LABEL[x]), icon: <Icon size={18} />, ...(note ? { note } : {}), run: () => runAndSettle(x) };
  });
  /** What can be done with a chat, the same from its row and from the head of the conversation. */
  const does: ChatDoes = {
    onRename: renameThread,
    onDelete: deleteThread,
    onPin: (id, pinned) => patchThread(id, { pinned }),
    onMarkUnread: (id, unread) => patchThread(id, { unread }),
    onArchive: (id, on) => void archiveByHand(id, on),
    onFork: (id) => void forkThread(id),
    forkDisabled: busy,
    ...(vscodeOk ? { onOpenFolder: (id: string) => void openChatFolder(id) } : {}),
    ...(coreOn
      ? {
          onAttachPr: (id: string) => {
            const sid = threads.find((t) => t.id === id)?.sessionId;
            if (sid) setAttachPrFor(sid);
          },
        }
      : {}),
  };
  const external = coreOn
    ? {
        items: externalItems,
        openId: externalView?.backend_session_id,
        onOpen: (item: ExternalItem) => {
          setPage(null);
          setPaneMax(false);
          setExternalView(item);
        },
      }
    : undefined;
  const showChats = historyOff ? <ShowChats waiting={attention.counts.waiting} onShow={toggleHistory} /> : undefined;

  return (
    <LangContext.Provider value={appearance.lang}>
    <div
      className={`app${showDetails ? " details-open" : ""}${panelOpen ? " pane-open" : ""}${
        panelOpen && paneMax ? " pane-max" : ""
      }`}
      data-wp={appearance.wallpaper}
      data-blur={appearance.blur ? "on" : "off"}
      style={{ ...(wp ? { ["--wp" as string]: wp } : {}), ["--pane-w" as string]: `${paneShown}px`, ["--details-w" as string]: `${detailsShown}px` } as CSSProperties}
    >
      <TooltipLayer />
      <div className="shell-row">
      {!historyOff ? (
        <ChatHistoryPanel
          width={left.chats}
          onResize={resizeChats}
          onReset={() => setChatsWidth(CHATS.start)}
          cuts={cuts}
          external={external}
          childAis={{
            all: childAis,
            openId: childOpen?.chat === activeThreadId ? childOpen.ai.id : undefined,
            onOpen: (chat, session, ai) => {
              openChat(chat, true);
              setChildOpen({ chat, session, ai });
            },
          }}
          workspace={workspace}
          threads={threads}
          activeId={activeThreadId}
          attention={attention.byId}
          dots={dots}
          list={chatList}
          onHide={toggleHistory}
          waiting={attention.counts.waiting}
          onNextWaiting={() => runAndSettle("nextNeedingYou")}
          jobs={coreOn ? { open: page === "jobs", running: jobs.running !== null, unseen: jobs.unseen, onToggle: () => togglePage("jobs") } : undefined}
          more={{ items: moreItems, mark: phone === "ask" ? t("remote.button.ask") : phone && needsUser(phone) ? t("remote.button.warn") : undefined }}
          reveal={showInList}
          onNewChat={(dir) => void newChat(dir)}
          onSelect={(id) => openChat(id, true)}
          onSearch={() => setQuickOpen(true)}
          prs={prsById}
          isRunning={chatRuns}
          onSettings={() => openSettings()}
          ring={coreOn ? <QuotaRing cli={activeCli} clis={getAis().ais} use={quotaUse} quota={quota} now={quotaNow} /> : null}
          {...does}
        />
      ) : null}
      <div className="shell">
        <main className="workspace">
          <ChatHeader
            lead={showChats}
            project={historyOff && !page && !externalView && workspace ? wsName : undefined}
            title={page || externalView ? "" : activeThread ? shownTitle(activeThread.title, t) : starting ? t("history.newChat") : ""}
            chat={!page && !externalView && activeStarted ? activeThread : undefined}
            lines={lines}
            does={does}
            running={chatRuns(activeThreadId)}
            onFocusLost={focusComposer}
          />
          <div className="work-body">
            {page === "metrics" ? (
              <MetricsPage onClose={() => setPage(null)} />
            ) : page === "jobs" ? (
              <JobsPage
                state={jobs}
                coreOn={coreOn}
                workspace={workspace}
                wsName={wsName}
                models={modelsByCli}
                onModels={(cli) => {
                  if (needsModelList(modelsByCli[cli], modelsLoading[cli])) loadModels(cli);
                }}
                confirm={askConfirm}
                onOpenWorkspace={() => void openWorkspace()}
                onClose={() => setPage(null)}
              />
            ) : externalView ? (
              <ExternalSessionView
                item={externalView}
                onClose={() => setExternalView(null)}
                canContinue={Boolean(workspace) && samePath(externalView.workspace, workspace)}
                onContinue={(item, lines) => void continueExternal(item, lines)}
              />
            ) : childOpen?.chat === activeThreadId && activeThread ? (
              <ChildAiView
                key={childOpen.ai.id}
                open={childOpen}
                chatName={shownTitle(activeThread.title, t)}
                waits={runWait(permHere, question) ?? undefined}
                workspace={chatDir || undefined}
                wsName={wsName}
                onBack={() => openChat(activeThreadId, true)}
                onOpenFile={(p, line) => void openFile(p, line)}
              />
            ) : (
              chatMain
            )}
          </div>
        </main>

        {showDetails ? (
          <ChatDetails
            // Not the bare chat id: the Undo notice next to it has the deleted chat's id as its key.
            key={`details-${activeThreadId}`}
            width={detailsShown}
            onResize={(w) => setDetailsWidth(clampColumn(w, DETAILS))}
            onReset={() => setDetailsWidth(DETAILS.start)}
            overview={overview.overview}
            steps={stepsHere && { line: stepsHere, phase: runPhase(run, runWait(permHere, question)) }}
            changes={{
              worktree: wtBlock,
              prs: prsById[activeThreadId] ?? [],
              onOpen: (url) => void window.silence?.openExternal(url),
              onRefresh: coreOn ? (url) => refreshPr(activeThreadId, url) : undefined,
              onDetach: coreOn ? (url) => void detachPr(activeThreadId, url) : undefined,
              autoArchive: {
                on: Boolean(activeThread?.autoArchive),
                pinned: Boolean(activeThread?.pinned),
                onChange: (on) => patchThread(activeThreadId, { autoArchive: on ? { done: [] } : undefined }),
              },
            }}
            onOpenOutput={(path) => void openOutput(path)}
            onStopTask={stopTask}
            onFocusLost={focusComposer}
          />
        ) : null}
        <SidePanel
          open={panelOpen}
          tab={panelTab}
          tabs={panelTabs}
          onTab={showPane}
          onCloseTab={closeTool}
          onClose={() => setPanelOpen(false)}
          maximized={paneMax}
          lead={paneMax ? showChats : undefined}
          maxOff={waitsHere}
          onToggleMax={() => setPaneMax((v) => !v)}
          width={paneShown}
          changed={allChanges.changes?.files.length}
          onResize={setPaneWidth}
          termRef={setTermEl}
          runs={runsHere}
          run={termRun}
          onRun={showRun}
          output={outputLog}
          browser={browserView}
          onOpenUrl={(url) => {
            if (isLocalUrl(url)) openPreview(url);
          }}
          preview={<PreviewPane active={paneShows("preview")} workspace={workspace} request={previewReq} />}
          changes={
            <ChangesTab
              key={sessionId}
              sessionId={sessionId}
              roots={diffRoots}
              workspace={workspace}
              scope={changesScope}
              onScope={setChangesScope}
              read={changesScope === "chat" ? allChanges : lastChanges}
              coreOn={coreOn}
              running={busyHere}
              latest={diff}
              latestIsNew={busyHere && diff !== diffBefore}
              pickLatest={pickLatest !== "" && pickLatest === sessionId}
              onPicked={() => setPickLatest("")}
              code={{ font: prefs.codeFont, size: prefs.codeFontSize }}
              explainOff={explainOff}
              onExplain={explainChanges}
              onShown={setChangedShown}
            />
          }
          files={
            <FilesTab
              width={filesWidth}
              file={file}
              tree={
                <Explorer
                  key={chatDir}
                  workspace={chatDir}
                  chatCopy={chatDir !== workspace}
                  openDirs={treeKept.open}
                  filter={treeKept.filter}
                  wsName={wsName}
                  activePath={file}
                  badges={explorerBadges}
                  gitTick={gitTick}
                  onOpen={(p) => void openFile(p)}
                  onOpenWorkspace={() => void openWorkspace()}
                />
              }
              view={
                <DiffPane
                  file={file}
                  fileText={fileText}
                  reveal={reveal && reveal.path === file ? reveal : undefined}
                  diff={null}
                  roots={diffRoots}
                  language={languageFor(file ?? undefined)}
                  onBack={filesWidth < FILES_WIDE ? closeFile : undefined}
                  code={{ font: prefs.codeFont, size: prefs.codeFontSize }}
                />
              }
            />
          }
        />
        {/* From here on: what lies over the columns. The heads of the columns move the window, and for that Windows goes by the order in
            the page, not by z-index: a button drawn before a head it lies on cannot be clicked. */}
        {veil ? <BusyVeil label={t(veil)} /> : null}
        {confirmReq ? (
          <ConfirmDialog
            title={confirmReq.title}
            body={confirmReq.body}
            details={confirmReq.details}
            confirmLabel={confirmReq.confirmLabel}
            danger={confirmReq.danger}
            icon={confirmReq.icon}
            onResult={answerConfirm}
          />
        ) : null}
        {quickOpen ? (
          <QuickOpen
            threads={threads}
            activeId={activeThreadId}
            onOpenChat={openChat}
            searchMessages={
              coreOn
                ? (query, ids) => window.silence.rpc("session.search", { query, session_ids: ids, limit: MSG_SEARCH_LIMIT }) as Promise<SearchResult>
                : undefined
            }
            onOpenHit={(threadId, hit, query) => {
              openChat(threadId);
              setHitReveal({ threadId, msg: hit.msg, role: hit.role, query: hit.match || query, nonce: Date.now() });
            }}
            external={external}
            last={quickLast}
            commands={commandsFor({
              hasWorkspace: Boolean(workspace),
              canStep: stepChat(listedIds(chatList.input), activeThreadId, 1) !== null,
              vscode: vscodeOk,
              fileShown: Boolean(shownTarget),
              toolShown: Boolean(toolShown),
              canToggleDetails,
              coreOn,
              needingYou: waitingChat !== null && waitingChat !== activeThreadId,
              canStop: Boolean(sessionId && runs[sessionId]),
              mode,
            })}
            // Typed by name, Preview is wanted on screen, not away.
            onCommand={(cmd) => (cmd === "togglePreview" ? showPane("preview") : runAndSettle(cmd))}
            onClose={() => setQuickOpen(false)}
          />
        ) : null}
        {summarizeReq ? <SummarizeDialog range={summarizeReq.range} messages={summarizeReq.messages} onResult={answerSummarize} /> : null}
        {attachPrFor ? <AttachPrDialog onAttach={attachPr} onClose={closeAttachPr} /> : null}
        {rewindReq ? (
          <RewindDialog mode={rewindReq.mode} messages={rewindReq.messages} preview={rewindReq.preview} onResult={answerRewind} />
        ) : null}
        {/* Repo config review (T-116): main asks before a chat loads the repo's hooks, MCP, env. */}
        <RepoTrustHost />
        {keptWt ? <KeptWorktreeToast {...keptWt} onClose={() => setKeptWt(null)} /> : null}
        {undoDel ? (
          <UndoToast
            key={undoDel.thread.id}
            title={shownTitle(undoDel.thread.title, t)}
            hold={undoDel.halt !== undefined}
            onUndo={() => leaveNotice(undoDelete)}
            onDismiss={() => leaveNotice(dismissUndo)}
          />
        ) : null}
        {undoArc && !undoDel ? <UndoToast key={`archived-${undoArc.id}`} title={undoArc.title} archived onUndo={() => leaveNotice(undoArchive)} onDismiss={() => leaveNotice(() => setUndoArc(null))} /> : null}
        {putAway.length && !undoDel && !undoArc && !keptWt ? (
          <ArchivedToast
            titles={putAway.map((x) => shownTitle(x.title, t))}
            onOpen={putAway.length === 1 ? () => openChat(putAway[0]!.id) : undefined}
            onClose={() => setAutoArchived([])}
          />
        ) : null}
      </div>
      </div>
      <WindowCorner
        details={{ open: showDetails, disabled: !canToggleDetails, onToggle: toggleDetails }}
        toolsOpen={panelOpen}
        onTools={() => setPanelOpen(true)}
        onClose={() => void window.silence?.window.close()}
      />
      {remoteOpen && coreOn ? <RemotePopover remote={remote} place={`${historyOff} ${left.chats} ${paneMax}`} onClose={closeRemote} onUse={() => (remoteAuto.current = false)} /> : null}
      {lightbox ? (
        <ImageLightbox images={lightbox.images} index={lightbox.index} onClose={() => setLightbox(null)} />
      ) : null}
      {lessonFor ? (
        <LessonDialog workspace={workspace} user={lessonFor.user} answer={lessonFor.answer} cli={pick.cli} onClose={() => setLessonFor(null)} />
      ) : null}
      {settings ? (
        <SettingsDialog
          open={settings}
          onClose={() => {
            setSettings(null);
            // What had the focus before may be gone, such as the bar of an AI that can be used now: on nothing, Esc would deny a waiting card.
            requestAnimationFrame(() => {
              if (!document.activeElement || document.activeElement === document.body) focusComposer();
            });
          }}
          onAccountSwitched={onAccountSwitched}
          appearance={appearance}
          onAppearance={setAppearance}
          prefs={prefs}
          onPrefs={setPrefs}
          chatCount={threads.length}
          onClearHistory={clearHistory}
          workspace={workspace}
          permMode={permMode}
          onPermMode={changePermMode}
          coreOn={coreOn}
          bypassEnabled={bypassEnabled}
          onBypassEnabled={changeBypassEnabled}
          remote={remote}
        />
      ) : null}
    </div>
    </LangContext.Provider>
  );
}
