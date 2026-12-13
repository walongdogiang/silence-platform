// Real browser for the agent (T-152.2): installed Edge, else Chrome, headless, through `playwright-core`.
// One browser process for the core, one context (temporary profile, no cookies) per chat.
// The loopback wall lives here and holds whatever the permission mode (Bypass included):
// docs/security/permissions.md → "Công cụ của lõi và trình duyệt của agent".
// Also the project's Electron app (T-152.3): its newest window is the chat's page.
import { mkdirSync, mkdtempSync, statSync } from "node:fs";
import path from "node:path";
import type { Browser, BrowserContext, ElectronApplication, Page, Request } from "playwright-core";
import { APP_DATA_SUBDIRS, APP_DIR_PREFIX, appEnv, cleanOrphanApps, findElectron, killTree, removeDir } from "./electron.js";
import { isDebugPort, isRemote, type BrowserAction, type BrowserEngine, type BrowserPage, type OpenOptions, type PageNotes } from "./engine.js";

const NAV_TIMEOUT_MS = 30_000;
const ACT_TIMEOUT_MS = 10_000;
const SNAPSHOT_MAX = 20_000;
const NOTE_MAX = 20;
const VIEWPORT = { width: 1280, height: 800 };
/** First window of an app (the first launch of Electron on a machine took ~9 s). */
const APP_START_MS = 45_000;
/** A graceful quit before the process tree is killed. */
const APP_QUIT_MS = 5_000;
/** Shutting down does not wait longer for the browser; a hung one dies with the core process (T-202). */
const BROWSER_QUIT_MS = 5_000;
/** Request types that carry data into the page (not fonts, images, scripts or styles from a CDN). */
const DATA_TYPES = new Set(["fetch", "xhr", "websocket", "eventsource"]);

export class NoBrowserError extends Error {
  constructor() {
    super("No Microsoft Edge or Google Chrome found on this machine; the browser tools need one of them installed.");
  }
}

export interface EngineOptions {
  /** Where apps get their temporary data folders (`<core data>/apps`); without it `openApp` fails. */
  appsDir?: string;
}

export function playwrightEngine(eo: EngineOptions = {}): BrowserEngine {
  // Apps a killed core left open: stopped at start (they keep a window on screen).
  if (eo.appsDir) void cleanOrphanApps(eo.appsDir).catch(() => 0);
  let launching: Promise<Browser> | null = null;

  const browser = (): Promise<Browser> => {
    launching ??= launch().then(
      (b) => {
        b.on("disconnected", () => (launching = null));
        return b;
      },
      (e) => {
        launching = null;
        throw e;
      },
    );
    return launching;
  };

  return {
    async open(o) {
      const ctx = await (await browser()).newContext({
        viewport: VIEWPORT,
        acceptDownloads: false,
        serviceWorkers: "block",
        ignoreHTTPSErrors: true, // loopback only: local dev servers use self-signed certificates
      });
      try {
        return await PlaywrightPage.create(ctx, await ctx.newPage(), o);
      } catch (e) {
        await ctx.close().catch(() => undefined);
        throw e;
      }
    },
    async openApp(a) {
      if (!eo.appsDir) throw new Error("Opening apps is not available in this core.");
      const exe = findElectron(a.entry, a.root);
      mkdirSync(eo.appsDir, { recursive: true });
      const dir = mkdtempSync(path.join(eo.appsDir, APP_DIR_PREFIX));
      for (const sub of APP_DATA_SUBDIRS) mkdirSync(path.join(dir, sub));
      const { _electron } = await import("playwright-core");
      let app: ElectronApplication | undefined;
      try {
        app = await _electron.launch({
          executablePath: exe,
          args: [a.entry, `--user-data-dir=${path.join(dir, "profile")}`],
          cwd: statSync(a.entry).isFile() ? path.dirname(a.entry) : a.entry,
          env: appEnv(process.env, dir),
          timeout: APP_START_MS,
        });
        const win = await firstWindow(app);
        return await PlaywrightPage.create(app.context(), win, { allowed: (u) => !isDebugPort(u) }, { app, dir });
      } catch (e) {
        await stopApp(app, dir);
        throw e;
      }
    },
    async close() {
      const b = launching;
      launching = null;
      const running = await b?.catch(() => null);
      if (running) await settles(running.close(), BROWSER_QUIT_MS);
    },
  };
}

async function launch(): Promise<Browser> {
  const { chromium } = await import("playwright-core");
  for (const channel of ["msedge", "chrome"]) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (e) {
      // Not installed → try the next one; any other failure is real.
      if (!/is not found|not installed|executable doesn't exist|Failed to launch/i.test(String((e as Error)?.message))) throw e;
    }
  }
  throw new NoBrowserError();
}

function push(list: string[], text: string): void {
  if (list.length < NOTE_MAX) list.push(text.length > 300 ? `${text.slice(0, 300)}…` : text);
}

/** The running app behind an app page (T-152.3). */
type AppRun = { app: ElectronApplication; dir: string };

class PlaywrightPage implements BrowserPage {
  private notes: PageNotes = { consoleErrors: [], failedRequests: [], dialogs: [], blocked: [] };
  private errors = 0;
  private failed = 0;
  private outside = false;
  /** Anything at all (an image, a font, a style) came from off this machine: a screenshot shows it (T-152.4). */
  private seenOutside = false;

  private constructor(
    private readonly ctx: BrowserContext,
    private page: Page,
    private readonly o: OpenOptions,
    private readonly run?: AppRun,
  ) {}

  static async create(ctx: BrowserContext, page: Page, o: OpenOptions, run?: AppRun): Promise<PlaywrightPage> {
    const p = new PlaywrightPage(ctx, page, o, run);
    await p.wire();
    return p;
  }

  private async wire(): Promise<void> {
    const { ctx } = this;

    // The wall: top-level navigations (link, script, meta refresh, form, popup) only to approved
    // loopback origins; nothing to a debugger port, from any frame. An app's own windows may go
    // where the app sends them (it is the project's code); only debugger ports stay shut.
    await ctx.route("**/*", (route) => {
      const r = route.request();
      if (isDebugPort(r.url())) {
        push(this.notes.blocked, `request to a debugger port: ${r.url()}`);
        return route.abort("blockedbyclient");
      }
      if (isTopNavigation(r) && !this.o.allowed(r.url())) {
        push(this.notes.blocked, `navigation to ${r.url()} (only the approved localhost address of this chat)`);
        return route.abort("blockedbyclient");
      }
      return route.continue();
    });
    await ctx.routeWebSocket(
      (u) => isDebugPort(u.href),
      (ws) => {
        push(this.notes.blocked, `WebSocket to a debugger port: ${ws.url()}`);
        return ws.close();
      },
    );

    if (this.run) {
      // New app windows: the newest one becomes the chat's page; a closed one hands over to the last left.
      this.run.app.on("window", (w) => {
        if (isDevtools(w) || w === this.page) return;
        this.wirePage(w);
        this.page = w;
        push(this.notes.dialogs, `the app opened a new window (${w.url()}); the tools now act on it`);
      });
      this.wirePage(this.page);
      return;
    }

    // A server redirect (3xx) does not pass `route`: leave such a page at once, never read it.
    this.page.on("framenavigated", (f) => {
      if (f !== this.page.mainFrame()) return;
      const url = f.url();
      if (url === "about:blank" || url.startsWith("chrome-error:")) return;
      if (!this.o.allowed(url)) {
        push(this.notes.blocked, `redirect to ${url}; the page was closed (about:blank)`);
        void this.page.goto("about:blank").catch(() => undefined);
      }
    });

    // A new window joins the chat's page: approved address → open it there, otherwise blocked.
    ctx.on("page", (popup) => {
      if (popup === this.page) return;
      void (async () => {
        await popup.waitForLoadState("domcontentloaded", { timeout: 3000 }).catch(() => undefined);
        const url = popup.url();
        await popup.close().catch(() => undefined);
        if (url && url !== "about:blank" && !url.startsWith("chrome-error:")) {
          if (this.o.allowed(url)) await this.page.goto(url).catch(() => undefined);
          else push(this.notes.blocked, `new window to ${url}`);
        }
      })();
    });
    this.wirePage(this.page);
  }

  /** Notes, errors and the outside-data flag of one page (every window of an app). */
  private wirePage(page: Page): void {
    page.setDefaultTimeout(ACT_TIMEOUT_MS);
    page.setDefaultNavigationTimeout(NAV_TIMEOUT_MS);
    page.on("dialog", (d) => {
      push(this.notes.dialogs, `${d.type()}: ${d.message()} (closed automatically)`);
      void (d.type() === "beforeunload" ? d.accept() : d.dismiss()).catch(() => undefined);
    });
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      this.errors++;
      push(this.notes.consoleErrors, m.text());
    });
    page.on("pageerror", (e) => {
      this.errors++;
      push(this.notes.consoleErrors, e.message);
    });
    page.on("requestfailed", (r) => {
      if (r.failure()?.errorText.includes("ERR_BLOCKED_BY_CLIENT")) return; // already in `blocked`
      this.failed++;
      push(this.notes.failedRequests, `${r.method()} ${r.url()}: ${r.failure()?.errorText ?? "failed"}`);
    });
    page.on("response", (r) => {
      if (r.status() < 400) return;
      this.failed++;
      push(this.notes.failedRequests, `${r.request().method()} ${r.url()}: HTTP ${r.status()}`);
    });
    page.on("request", (r) => {
      const main = r.frame() === page.mainFrame();
      // A new document starts clean (an in-page route change keeps the data it already has).
      if (r.isNavigationRequest() && main && page === this.page) this.outside = this.seenOutside = false;
      if (!isRemote(r.url())) return;
      this.seenOutside = true;
      // Data from off this machine: fetch/XHR/WebSocket, an iframe, or (an app window) the page itself.
      if (DATA_TYPES.has(r.resourceType()) || (r.resourceType() === "document" && (!main || this.run))) this.outside = true;
    });
    page.on("websocket", (ws) => {
      if (isRemote(ws.url())) this.outside = this.seenOutside = true;
    });
    if (this.run) {
      page.on("close", () => {
        if (page !== this.page) return;
        const left = this.run!.app.windows().filter((w) => !isDevtools(w) && !w.isClosed());
        if (left.length) this.page = left[left.length - 1]!;
      });
    }
  }

  async goto(url: string): Promise<void> {
    if (this.run) throw new Error("This chat has the app open, not a web page; call browser_open to open a page instead.");
    await this.page.goto(url, { waitUntil: "load" });
    await this.leaveIfOutside();
  }

  /** After a step: a page a server redirect took outside is closed before anything reads it. */
  private async leaveIfOutside(): Promise<void> {
    if (this.run) return;
    const url = this.page.url();
    if (url === "about:blank" || url.startsWith("chrome-error:") || this.o.allowed(url)) return;
    if (!this.notes.blocked.some((b) => b.includes(url))) push(this.notes.blocked, `redirect to ${url}; the page was closed (about:blank)`);
    await this.page.goto("about:blank").catch(() => undefined);
  }

  async act(a: BrowserAction): Promise<void> {
    const value = a.value ?? "";
    if (a.action === "press" && !a.ref) return this.page.keyboard.press(value);
    if (!a.ref) throw new Error(`${a.action} needs a ref from browser_snapshot`);
    const el = this.page.locator(`aria-ref=${a.ref}`);
    if (a.action === "click") await el.click();
    else if (a.action === "fill") await el.fill(value);
    else if (a.action === "press") await el.press(value);
    else await el.selectOption(value);
    // Let a navigation or re-render the action started settle, without waiting long for it.
    await this.page.waitForLoadState("load", { timeout: 3000 }).catch(() => undefined);
    await this.leaveIfOutside();
  }

  async snapshot(): Promise<string> {
    const text = await this.page.ariaSnapshot({ mode: "ai" });
    return text.length > SNAPSHOT_MAX ? `${text.slice(0, SNAPSHOT_MAX)}\n… (cut at ${SNAPSHOT_MAX} characters)` : text;
  }

  async frame(): Promise<string | undefined> {
    try {
      const jpg = await this.page.screenshot({ type: "jpeg", quality: 60, timeout: 5000 });
      return `data:image/jpeg;base64,${jpg.toString("base64")}`;
    } catch {
      return undefined;
    }
  }

  async image(): Promise<string | undefined> {
    try {
      // CSS pixels: an app window on a HiDPI screen stays its window size, not twice it.
      const jpg = await this.page.screenshot({ type: "jpeg", quality: 80, scale: "css", timeout: 5000 });
      return jpg.toString("base64");
    } catch {
      return undefined;
    }
  }

  url(): string {
    return this.page.url();
  }

  title(): Promise<string> {
    return this.page.title().catch(() => "");
  }

  drain(): PageNotes {
    const n = this.notes;
    this.notes = { consoleErrors: [], failedRequests: [], dialogs: [], blocked: [] };
    return n;
  }

  totals() {
    return { errors: this.errors, failed: this.failed };
  }

  external(visual = false): boolean {
    return this.outside || (visual && this.seenOutside);
  }

  isClosed(): boolean {
    if (this.run) return this.page.isClosed() || this.run.app.process().exitCode !== null;
    return this.page.isClosed() || !this.ctx.browser()?.isConnected();
  }

  async close(): Promise<void> {
    if (this.run) return stopApp(this.run.app, this.run.dir);
    await this.ctx.close().catch(() => undefined);
  }
}

/** The app's first window that is not DevTools (dev builds often open DevTools first). */
async function firstWindow(app: ElectronApplication): Promise<Page> {
  const ready = app.windows().filter((w) => !isDevtools(w));
  if (ready.length) return ready[ready.length - 1]!;
  const err: string[] = [];
  app.process().stderr?.on("data", (d) => err.push(String(d)));
  try {
    return await app.waitForEvent("window", { predicate: (w) => !isDevtools(w), timeout: APP_START_MS });
  } catch (e) {
    const tail = err.join("").trim().split(/\r?\n/).slice(-5).join(" | ").slice(0, 600);
    throw new Error(`The app did not open a window${tail ? ` (its output: ${tail})` : ""}: ${String((e as Error)?.message ?? e).split("\n")[0]}`);
  }
}

function isDevtools(w: Page): boolean {
  return w.url().startsWith("devtools://");
}

/** Whether `p` succeeded within `ms`. */
function settles(p: Promise<unknown>, ms: number): Promise<boolean> {
  const ok = p.then(
    () => true,
    () => false,
  );
  return Promise.race([ok, new Promise<boolean>((r) => setTimeout(() => r(false), ms).unref?.())]);
}

/** Quit the app (a few seconds), then kill what is left, then remove its data folder. */
async function stopApp(app: ElectronApplication | undefined, dir: string): Promise<void> {
  if (app) {
    const pid = app.process().pid;
    if (!(await settles(app.close(), APP_QUIT_MS)) && pid) await killTree(pid);
  }
  removeDir(dir);
}

/** A navigation of a top-level frame (the page itself or a popup), not of an iframe. */
function isTopNavigation(r: Request): boolean {
  if (!r.isNavigationRequest()) return false;
  try {
    return r.frame().parentFrame() === null;
  } catch {
    return true; // frame not known yet (a popup's first request): treat as top-level
  }
}
