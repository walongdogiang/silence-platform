import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, Notification, powerMonitor, powerSaveBlocker, session, shell, Tray } from "electron";
import { doneNotice, noticeOpts, permissionNotice, shouldNotify, type Notice } from "./notify";
import { existsSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isAppNavigation, isSafeExternalUrl } from "./safeUrl";
import { openVerifyPage } from "./verifyPage";
import { installPreview } from "./preview";
import { installVsCode } from "./vscode";
import { appMenuTemplate, isAppCommand } from "./appMenu";
import { isPngBytes } from "./clipboardImage";
import { folderPickerStart } from "./pickFolder";
import { loadCoreDataDirs, startCore, type CoreHandle } from "./core";
import { sameDir, secondStudioNotice, studioUserData } from "./singleStudio";
import { ENTRY_NAME, HIDDEN_ENV, loginEntry, QUIT_MARK_ENV, type StartupState } from "./startup";
import { StayAwake } from "./stayAwake";
import { CORE_DOWN, routeRpc, rpcError } from "./coreRoute";
import { CoreSupervisor } from "./coreSupervisor";
import { callReviewed, ReviewBroker, type RepoReview } from "./repoReview";
import { CORE_STOP_MS, QUIT_LIMIT_MS, startQuitGuard } from "./quitGuard";
import { JobWatch } from "./jobWatch";
import { closeAction, crashReload, quitNeedsConfirm, quitPrompt, type Running, runningCount, trayPrefs, within } from "./tray";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../../");

let win: BrowserWindow | null = null;
let keepAwakeId: number | null = null;
/** Away jobs keep the PC awake whatever the setting for chats says (T-280.9): the user is gone and the job may take hours. */
let jobAwakeId: number | null = null;
const jobWatch = new JobWatch((on) => {
  if (on) jobAwakeId = powerSaveBlocker.start("prevent-app-suspension");
  else if (jobAwakeId !== null) {
    powerSaveBlocker.stop(jobAwakeId);
    jobAwakeId = null;
  }
});
/** So does Remote control while the PC is plugged in (T-349): a sleeping PC cannot be reached from the phone. */
let phoneAwakeId: number | null = null;
const stayAwake = new StayAwake((on) => {
  if (on) phoneAwakeId = powerSaveBlocker.start("prevent-app-suspension");
  else if (phoneAwakeId !== null) {
    powerSaveBlocker.stop(phoneAwakeId);
    phoneAwakeId = null;
  }
});
/** From login-start.cjs (T-349), taken out of the environment: the core hands that on to every command an AI runs. */
let startHidden = process.env[HIDDEN_ENV] === "1";
const quitMark = process.env[QUIT_MARK_ENV];
delete process.env[HIDDEN_ENV];
delete process.env[QUIT_MARK_ENV];
/** Repo config cards waiting for the user (T-116); a closed or reloaded window cancels them. */
const reviews = new ReviewBroker();
/**
 * Tray (T-007): closing the window hides it and the core and chats go on; Quit is in the tray menu.
 * `quitting`: the app is on its way out, so the window really closes. `closeToTray`: Settings → General.
 */
let tray: Tray | null = null;
let quitting = false;
let closeToTray = true;
let toldTray = false;
let crashReloads: number[] = [];

/** Bring the window up, also from hidden (tray) or minimized. */
function showWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** What quitting would stop; `null` = the core did not answer in time. */
async function running(): Promise<Running | null> {
  const c = core.current;
  if (!c) return { chats: 0, jobs: 0 };
  return within(c.call("session.running").then(runningCount), 2_000, null);
}

/** Quit unless chats or an away job would be stopped and the user cancels. */
async function quitAsked() {
  const now = await running();
  if (quitNeedsConfirm(now)) {
    const { message, detail } = quitPrompt(now);
    const opts = { type: "warning" as const, buttons: ["Quit", "Cancel"], defaultId: 1, cancelId: 1, message, detail };
    const res = win && !win.isDestroyed() && win.isVisible() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
    if (res.response !== 0) return;
  }
  quitting = true;
  app.quit();
}

function plainNotice(title: string, body: string) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body });
  n.on("click", showWindow);
  n.show();
}

function createTray() {
  const icon = appIcon();
  const image = icon ? nativeImage.createFromPath(icon).resize({ width: 16, height: 16 }) : nativeImage.createEmpty();
  tray = new Tray(image);
  tray.setToolTip("5ilence");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open 5ilence", click: showWindow },
      { type: "separator" },
      { label: "Quit 5ilence", click: () => void quitAsked() },
    ]),
  );
  tray.on("click", showWindow);
}

/** Báo khi người dùng không nhìn cửa sổ: thông báo desktop và/hoặc nháy taskbar. */
function notifyAway(notice: Notice, opts: { notify: boolean; flash: boolean }): boolean {
  if (!shouldNotify(win)) return false;
  if (opts.flash) win?.flashFrame(true);
  if (!opts.notify || !Notification.isSupported()) return opts.flash;
  const n = new Notification(notice);
  n.on("click", showWindow);
  n.show();
  return true;
}

function preloadScript(): string {
  for (const name of ["index.cjs", "index.js", "index.mjs"]) {
    const candidate = path.join(here, "../preload", name);
    if (existsSync(candidate)) return candidate;
  }
  return path.join(here, "../preload/index.cjs");
}

function appIcon(): string | undefined {
  const candidates = [
    path.join(repoRoot, "apps/studio/resources/icon.png"),
    path.join(repoRoot, "apps/studio/src/renderer/assets/logo.png"),
  ];
  return candidates.find((p) => existsSync(p));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1536,
    height: 1024,
    minWidth: 1100,
    minHeight: 720,
    title: "5ilence Studio",
    backgroundColor: "#191919",
    show: !startHidden,
    frame: false,
    autoHideMenuBar: true,
    icon: appIcon(),
    webPreferences: {
      preload: preloadScript(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  // How long the window was away: after a while it comes back with a new chat (T-372.15). Minimized or covered is not away.
  let hiddenAt = startHidden ? Date.now() : 0;
  startHidden = false;
  win.setMenuBarVisibility(false);
  win.on("hide", () => {
    hiddenAt = Date.now();
    sendToRenderer({ window_hidden: true });
  });
  win.on("show", () => {
    if (hiddenAt) sendToRenderer({ window_shown: { hidden_ms: Date.now() - hiddenAt } });
    hiddenAt = 0;
  });
  // X / Alt+F4 / the title bar's close: hide to the tray so running chats go on (T-007). `preventDefault`
  // must run synchronously, before any core call or dialog.
  win.on("close", (e) => {
    const action = closeAction({ quitting, closeToTray, running: null });
    if (action === "allow") return;
    e.preventDefault();
    if (action === "hide") {
      win?.hide();
      if (!toldTray) {
        toldTray = true;
        plainNotice("5ilence is still running", "Chats go on in the background. Open or quit 5ilence from the tray icon.");
      }
      return;
    }
    void quitAsked();
  });
  // Windows shutdown or logoff does not emit `before-quit`: let the window close.
  win.on("query-session-end", () => {
    quitting = true;
  });
  win.on("session-end", () => {
    quitting = true;
  });
  // Cửa sổ đã hủy thì bỏ tham chiếu, để không ai gửi IPC vào webContents đã chết.
  win.on("closed", () => {
    win = null;
    reviews.cancelAll();
  });
  // A reloaded or crashed page lost its cards: cancel them so the core call does not hang.
  win.webContents.on("did-finish-load", () => {
    reviews.cancelAll();
    if (hiddenAt) sendToRenderer({ window_hidden: true });
  });
  win.webContents.on("render-process-gone", (_e, details) => {
    reviews.cancelAll();
    if (details.reason === "clean-exit" || quitting) return;
    // A crashed page sends no "needs approval" notices, which a hidden window would never show: reload it
    // (a few times at most) and tell the user to look, since a waiting approval card does not come back.
    const r = crashReload(crashReloads, Date.now());
    crashReloads = r.times;
    if (!r.reload) return;
    liveContents()?.reload();
    plainNotice("5ilence Studio reloaded", "The window crashed and was reloaded. Open it to check your chats.");
  });
  // Người dùng quay lại cửa sổ thì thôi nháy taskbar.
  win.on("focus", () => win?.flashFrame(false));
  // Link trong câu trả lời của model không được thay giao diện app hay mở cửa sổ mới:
  // chặn mọi điều hướng, chỉ http(s) mới ra trình duyệt ngoài.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (isAppNavigation(url, win?.webContents.getURL() ?? "", process.env.ELECTRON_RENDERER_URL)) return;
    e.preventDefault();
    if (isSafeExternalUrl(url)) void shell.openExternal(url);
  });
  win.webContents.on("did-fail-load", (_e, code, desc, url) => {
    console.error("did-fail-load", code, desc, url);
    void win?.webContents.executeJavaScript(
      `document.body.innerHTML = '<pre style="color:#eee;padding:24px;font:14px sans-serif">Failed to load UI\\n${desc}\\n${url}</pre>'`,
    );
  });
  const rendererUrl = process.env.ELECTRON_RENDERER_URL;
  if (rendererUrl) {
    void win.loadURL(rendererUrl);
  } else {
    void win.loadFile(path.join(here, "../renderer/index.html"));
  }
}

/** webContents còn sống (cửa sổ chưa đóng/hủy), hoặc null. */
function liveContents() {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return null;
  return win.webContents;
}

/** Gửi sự kiện lên renderer; bỏ qua nếu cửa sổ đã đóng (vd. lúc tắt app). */
function sendToRenderer(payload: unknown) {
  liveContents()?.send("silence-event", payload);
}

/** Báo lỗi lõi lên chat, kể cả khi trang đã tải xong (did-finish-load không bắn lại). */
function reportCoreError(message: string) {
  const send = () => sendToRenderer({ event: { type: "error", message: `Core: ${message}` } });
  const wc = liveContents();
  if (!wc) return;
  if (wc.isLoading()) wc.once("did-finish-load", send);
  else send();
}

/* Windows overlay scrollbar bỏ border-radius — dùng classic để CSS bo tròn có hiệu lực */
app.commandLine.appendSwitch("disable-features", "OverlayScrollbar");

/**
 * One Studio per core data dir (T-212): a second Studio on the same data dir brings the first one's
 * window up (also from the tray) and quits, so two cores never share one event log. Electron's lock
 * is keyed on `userData`, so a non-default data dir gets its own profile first (`studioUserData`).
 * An explicit `--user-data-dir` (e2e) is kept as given.
 */
let dataDirForLock = "";
/** On the default data dir and profile: the user's own Studio, not one for trying things out. */
let ownData = false;
if (!app.commandLine.hasSwitch("user-data-dir")) {
  try {
    const { dataDir, defaultDir } = await loadCoreDataDirs();
    dataDirForLock = dataDir;
    ownData = sameDir(dataDir, defaultDir);
    const profile = studioUserData(dataDir, defaultDir);
    if (profile) app.setPath("userData", profile);
  } catch (err) {
    console.error(`[studio] could not read the core data dir; keeping the default profile: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (app.isReady()) console.error("[studio] userData was set after ready; the single-Studio lock may not apply");
}
const primary = app.requestSingleInstanceLock();
if (primary) app.on("second-instance", showWindow);
else {
  console.log(secondStudioNotice(dataDirForLock || app.getPath("userData")));
  app.quit();
}

app.whenReady().then(async () => {
  // Another Studio owns this data dir and was brought up: no window, tray or core here.
  if (!primary) return;
  ipcMain.handle("win-min", () => win?.minimize());
  ipcMain.handle("win-max", () => {
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.handle("win-close", () => win?.close());
  // Settings → General → keep running in the tray (T-007). Only the main window may set it.
  ipcMain.handle("silence-tray-prefs", (e, prefs: unknown) => {
    if (e.sender !== liveContents()) return closeToTray;
    closeToTray = trayPrefs(prefs, closeToTray);
    return closeToTray;
  });
  // Settings → General → Start with Windows (T-349). The answer is read back from Windows, never assumed.
  ipcMain.handle("silence-startup", (e, on: unknown): StartupState => {
    const entry = loginEntry({ platform: process.platform, repoRoot, execPath: process.execPath, ownData, exists: existsSync, isDir: (p) => statSync(p, { throwIfNoEntry: false })?.isDirectory() === true });
    if (!entry || e.sender !== liveContents()) return null;
    if (typeof on === "boolean") app.setLoginItemSettings({ ...entry, name: ENTRY_NAME, openAtLogin: on, enabled: on });
    const now = app.getLoginItemSettings(entry);
    // Off in Task Manager → Startup: the entry is there, but Windows does not run it.
    return { on: now.openAtLogin && now.executableWillLaunchAtLogin !== false };
  });
  // Pane Xem trước: trang localhost trong WebContentsView riêng (sandbox, session riêng, chỉ loopback).
  installPreview(ipcMain, () => win);
  // "Open in VS Code" (T-165).
  installVsCode(ipcMain, liveContents);
  // Answer from the repo config card; only the main window may answer, only a pending id counts.
  ipcMain.handle("silence-repo-review-answer", (e, id: unknown, answer: unknown) => {
    if (e.sender !== liveContents()) return false;
    return reviews.answer(id, answer);
  });
  // RPC errors travel as `{ error }` values, not rejections: Electron prints a stack trace for every
  // rejected handler, and expected errors (e.g. `unknown session` for a chat restored from the last
  // run) are handled by the renderer. The preload turns `{ error }` back into a thrown Error.
  ipcMain.handle("silence-rpc", async (_e, method: string, params?: unknown) => {
    try {
      return { result: await routedRpc(method, params) };
    } catch (err) {
      return rpcError(method, err);
    }
  });
  // Renderer không đáng tin để tự kiểm URL: main kiểm lại trước khi mở.
  ipcMain.handle("silence-open-external", async (_e, url: unknown) => {
    if (typeof url !== "string" || !isSafeExternalUrl(url)) return false;
    await shell.openExternal(url);
    return true;
  });
  // Copy ảnh: ghi clipboard từ main (không phụ thuộc quyền Clipboard API của trang). Chỉ nhận PNG.
  ipcMain.handle("silence-copy-image", async (_e, data: unknown) => {
    if (!isPngBytes(data)) return false;
    const bytes = Buffer.from(data);
    if (nativeImage.createFromBuffer(bytes).isEmpty()) return false;
    // Electron 44+: clipboard theo W3C (ClipboardItem, Promise); writeImage đã bị bỏ.
    await clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes], { type: "image/png" }) })]);
    return true;
  });
  // Thông báo "cần bạn duyệt" khi cửa sổ không ở phía trước. Chỉ nhận lý do (chuỗi ngắn), không nhận lệnh.
  ipcMain.handle("silence-notify-permission", (_e, reason: unknown, opts: unknown) =>
    notifyAway(permissionNotice(reason), noticeOpts(opts)),
  );
  // "Agent xong": chỉ nhận tên chat.
  ipcMain.handle("silence-notify-done", (_e, title: unknown, opts: unknown) => notifyAway(doneNotice(title), noticeOpts(opts)));
  // Settings → Thông báo → Gửi thử: luôn hiện (kể cả khi cửa sổ đang mở) để biết Windows có chặn không.
  ipcMain.handle("silence-notify-test", (_e, title: unknown, body: unknown) => {
    if (!Notification.isSupported()) return false;
    const text = (v: unknown) => (typeof v === "string" ? v.slice(0, 90) : "");
    new Notification({ title: text(title) || "5ilence", body: text(body) }).show();
    return true;
  });
  // Settings → Dữ liệu → Mở thư mục: main hỏi lõi đường dẫn rồi mở
  // Explorer. Renderer không truyền đường dẫn (openPath với file .exe sẽ chạy nó).
  ipcMain.handle("silence-open-data-dir", async () => {
    const r = (await routedRpc("core.data_dir")) as { path?: unknown };
    const dir = typeof r?.path === "string" ? r.path : "";
    if (!dir || !existsSync(dir)) return false;
    return (await shell.openPath(dir)) === "";
  });
  // Outputs of a chat (T-351.2): the core says where the file is, and only for a file the AI made in that chat. Shown in
  // its folder, never opened: what the AI wrote must not run by a click in here.
  ipcMain.handle("silence-show-output", async (e, sessionId: unknown, file: unknown) => {
    if (e.sender !== liveContents()) return false;
    const r = (await routedRpc("session.output_path", { session_id: sessionId, path: file })) as { path?: unknown };
    if (typeof r?.path !== "string") return false;
    shell.showItemInFolder(r.path);
    return true;
  });
  // Giữ máy thức trong lúc agent chạy (Settings → Thông báo). Một blocker duy nhất.
  ipcMain.handle("silence-keep-awake", (_e, on: unknown) => {
    if (on === true && keepAwakeId === null) keepAwakeId = powerSaveBlocker.start("prevent-app-suspension");
    if (on !== true && keepAwakeId !== null) {
      powerSaveBlocker.stop(keepAwakeId);
      keepAwakeId = null;
    }
    return keepAwakeId !== null;
  });
  ipcMain.handle("silence-pick-folder", async (_e, from: unknown) => {
    const defaultPath = folderPickerStart(from);
    const res = await dialog.showOpenDialog({ properties: ["openDirectory"], ...(defaultPath ? { defaultPath } : {}) });
    if (res.canceled || !res.filePaths[0]) return null;
    return res.filePaths[0];
  });
  // Title bar menus (T-217): the few commands only main can run. Only the main window may ask.
  ipcMain.handle("silence-app-command", (e, cmd: unknown) => {
    const wc = liveContents();
    if (!wc || e.sender !== wc || !isAppCommand(cmd)) return false;
    if (cmd === "reload") wc.reload();
    else if (cmd === "devTools") wc.toggleDevTools();
    else void quitAsked();
    return true;
  });
  // Hidden app menu: native keys only, no Ctrl+W (= close window) any more (T-217).
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate(process.platform)));
  createWindow();
  createTray();
  stayAwake.onBattery(powerMonitor.isOnBatteryPower());
  powerMonitor.on("on-ac", () => stayAwake.onBattery(false));
  powerMonitor.on("on-battery", () => stayAwake.onBattery(true));
  void core.connect();
});

/** E2E only (T-153): start the core after the window, as on a slow machine. First start only. */
let firstStart = true;

/**
 * The TS core (ADR 0004): every chat, file, terminal and setting call goes here (T-034). Calls made while
 * the core is starting or restarting wait for it instead of failing (T-153, `ready`). A core that exits
 * on its own is restarted, a few times at most, and the UI is told (`core_state`, T-155).
 */
const core = new CoreSupervisor<CoreHandle>({
  start: async (onExit) => {
    const delay = firstStart ? Number(process.env.SILENCE_E2E_CORE_DELAY_MS) : 0;
    firstStart = false;
    if (Number.isInteger(delay) && delay > 0) await new Promise((r) => setTimeout(r, delay));
    return startCore((code) => {
      console.error(`[core] exited with code ${code}`);
      onExit(code);
    });
  },
  onUp: (c) => {
    c.client.onNotification((method, params) => {
      if (method === "session.event") sendToRenderer(params);
      // Explorer auto-refresh (T-109); App ignores payloads without `event`.
      else if (method === "fs.changed") sendToRenderer({ fs_changed: params });
      // PRs the chats opened (T-101): the history rail's PR badges.
      else if (method === "pr.changed") sendToRenderer({ pr_changed: params });
      // The AIs there are (T-367.3).
      else if (method === "ai.changed") sendToRenderer({ ais: params });
      // What each AI last said of its usage limit (T-415.2).
      else if (method === "ai.limits_changed") sendToRenderer({ ai_limits: params });
      // What an added AI is asked to do while it is checked (T-367.8).
      else if (method === "ai.checking") sendToRenderer({ ai_checking: params });
      // Adding a CLI account (T-227): the sign-in link, then done / failed. Never a token.
      else if (method === "accounts.login") sendToRenderer({ accounts_login: params });
      // An AI is on another account than before: its cache is another one (T-387).
      else if (method === "context.changed") sendToRenderer({ context_changed: params });
      // The phone's access (T-345).
      else if (method === "remote.changed") {
        stayAwake.remote(params);
        sendToRenderer({ remote_changed: params });
      }
      // Away jobs (T-280.9).
      else if (method === "job.changed") {
        jobWatch.changed(params);
        sendToRenderer({ job_changed: params });
      }
      // Installing the sandbox, signing in there (T-286). It can hold the page to sign in at: never log it.
      else if (method === "sandbox.changed") sendToRenderer({ sandbox_changed: params });
    });
    // `job.list` also subscribes this connection to `job.changed`.
    c.call("job.list").then(
      (res) => {
        jobWatch.list(res);
        sendToRenderer({ jobs: res });
      },
      (err: unknown) => console.error("[core] job.list:", err instanceof Error ? err.message : String(err)),
    );
    // Likewise `remote.status` to `remote.changed`.
    c.call("remote.status").then(
      (res) => {
        stayAwake.remote(res);
        sendToRenderer({ remote_changed: res });
      },
      (err: unknown) => console.error("[core] remote.status:", err instanceof Error ? err.message : String(err)),
    );
    // Subscribe on every core start (a restarted core forgets its listeners); the renderer asks `pr.list` too.
    c.call("pr.list").then(
      (res) => sendToRenderer({ pr_changed: res }),
      (err: unknown) => console.error("[core] pr.list:", err instanceof Error ? err.message : String(err)),
    );
    // Likewise `ai.list` to `ai.changed`.
    c.call("ai.list").then(
      (res) => sendToRenderer({ ais: res }),
      (err: unknown) => console.error("[core] ai.list:", err instanceof Error ? err.message : String(err)),
    );
    c.call("core.info").then(
      (info) => console.log("[core] ready", JSON.stringify(info)),
      (err: unknown) => reportCoreError(err instanceof Error ? err.message : String(err)),
    );
  },
  onState: (state) => {
    if (!state.running) jobWatch.down();
    sendToRenderer({ core_state: state });
  },
  onStartError: (err, auto) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[core] failed to start:", message);
    // The first start's failure goes to the chat as before; a failed restart shows in the core banner.
    if (!auto) reportCoreError(message);
  },
});

let keyReset: Promise<void> | undefined;

async function routedRpc(method: string, params?: unknown): Promise<unknown> {
  // "Restart core" in the core banner (T-155): main answers, the core is not involved.
  if (method === "core.restart") return core.restart();
  await core.ready();
  if (method === "accounts.verify_open") return openVerifyPage(async () => core.current?.call("accounts.verify_link", params), (url) => shell.openExternal(url));
  if (method === "accounts.reset_key") {
    if (!core.current) throw new Error("the core is not running");
    // Pressed twice: one key, or the second would put the first aside half-way.
    return (keyReset ??= core.current.resetKey().finally(() => (keyReset = undefined)));
  }
  if (method === "core.status") return core.state();
  const c = core.current;
  const r = routeRpc(method, params, c !== null);
  switch (r.to) {
    case "local":
      return r.result;
    case "error":
      throw new Error(r.message);
    case "core":
      return callCoreReviewed(c!, r.method, r.params);
  }
}

/** Call the core; a repo config review (1.6) shows the in-app card, then retries once. */
function callCoreReviewed(c: CoreHandle, method: string, params: Record<string, unknown>): Promise<unknown> {
  const ask = (review: RepoReview, atCreate: boolean) =>
    reviews.ask(
      (req) => {
        const wc = liveContents();
        if (!wc) return false;
        wc.send("silence-repo-review", req);
        showWindow();
        return true;
      },
      review,
      atCreate,
    );
  return callReviewed((m, p) => c.call(m, p), ask, method, params);
}

ipcMain.handle("silence-core", async (_e, method: string, params?: unknown) => {
  const c = core.current;
  if (!c) return { error: CORE_DOWN };
  try {
    return { result: await c.call(method, params) };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

app.on("before-quit", () => {
  quitting = true;
  // On purpose: login-start.cjs does not start the Studio again (T-349).
  if (quitMark) {
    try {
      writeFileSync(quitMark, "");
    } catch {
      // Then the exit code tells it.
    }
  }
});

app.on("window-all-closed", () => app.quit());

/**
 * The windows are closed; before Electron ends (T-279): the core stops the running chats, so no CLI goes on
 * without Studio, and the guard ends this process if Electron takes too long to go. `app.quit()` does not
 * emit `window-all-closed`, so this is the one place every way of quitting passes (not Windows logoff).
 */
let quit: "no" | "stopping" | "done" = "no";
app.on("will-quit", (e) => {
  if (quit === "done" || !primary) return;
  e.preventDefault();
  if (quit === "no") void quitNow();
});

async function quitNow() {
  quit = "stopping";
  startQuitGuard(Date.now() + QUIT_LIMIT_MS);
  try {
    tray?.destroy();
    tray = null;
    // The chat list and settings live in localStorage: write them now, not in Electron's own slow end.
    session.defaultSession.flushStorageData();
  } catch (err) {
    console.error("[studio] quit:", err instanceof Error ? err.message : String(err));
  }
  try {
    console.log(`[core] ${(await core.shutdown(CORE_STOP_MS)) ? "stopped" : "cut off: it did not stop in time"}`);
  } catch (err) {
    console.error("[studio] quit:", err instanceof Error ? err.message : String(err));
  } finally {
    quit = "done";
    app.quit();
  }
}
