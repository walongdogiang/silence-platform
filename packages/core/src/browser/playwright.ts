// Real browser for the agent (T-152.2): installed Edge, else Chrome, headless, through `playwright-core`.
// One browser process for the core, one context (temporary profile, no cookies) per chat.
// The loopback wall lives here and holds whatever the permission mode (Bypass included):
// docs/security/permissions.md → "Công cụ của lõi và trình duyệt của agent".
import type { Browser, BrowserContext, Page, Request } from "playwright-core";
import { isDebugPort, isLoopback, type BrowserAction, type BrowserEngine, type BrowserPage, type OpenOptions, type PageNotes } from "./engine.js";

const NAV_TIMEOUT_MS = 30_000;
const ACT_TIMEOUT_MS = 10_000;
const SNAPSHOT_MAX = 20_000;
const NOTE_MAX = 20;
const VIEWPORT = { width: 1280, height: 800 };
/** Request types that carry data into the page (not fonts, images, scripts or styles from a CDN). */
const DATA_TYPES = new Set(["fetch", "xhr", "websocket", "eventsource"]);

export class NoBrowserError extends Error {
  constructor() {
    super("No Microsoft Edge or Google Chrome found on this machine; the browser tools need one of them installed.");
  }
}

export function playwrightEngine(): BrowserEngine {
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
        return await PlaywrightPage.create(ctx, o);
      } catch (e) {
        await ctx.close().catch(() => undefined);
        throw e;
      }
    },
    async close() {
      const b = launching;
      launching = null;
      if (b) await (await b.catch(() => null))?.close().catch(() => undefined);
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

class PlaywrightPage implements BrowserPage {
  private notes: PageNotes = { consoleErrors: [], failedRequests: [], dialogs: [], blocked: [] };
  private errors = 0;
  private failed = 0;
  private outside = false;

  private constructor(
    private readonly ctx: BrowserContext,
    private readonly page: Page,
    private readonly o: OpenOptions,
  ) {}

  static async create(ctx: BrowserContext, o: OpenOptions): Promise<PlaywrightPage> {
    const page = await ctx.newPage();
    const p = new PlaywrightPage(ctx, page, o);
    await p.wire();
    return p;
  }

  private async wire(): Promise<void> {
    const { ctx, page } = this;
    page.setDefaultTimeout(ACT_TIMEOUT_MS);
    page.setDefaultNavigationTimeout(NAV_TIMEOUT_MS);

    // The wall: top-level navigations (link, script, meta refresh, form, popup) only to approved
    // loopback origins; nothing to a debugger port, from any frame.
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

    // A server redirect (3xx) does not pass `route`: leave such a page at once, never read it.
    page.on("framenavigated", (f) => {
      if (f !== page.mainFrame()) return;
      const url = f.url();
      if (url === "about:blank" || url.startsWith("chrome-error:")) return;
      if (!this.o.allowed(url)) {
        push(this.notes.blocked, `redirect to ${url}; the page was closed (about:blank)`);
        void page.goto("about:blank").catch(() => undefined);
      }
    });

    // A new window joins the chat's page: approved address → open it there, otherwise blocked.
    ctx.on("page", (popup) => {
      if (popup === page) return;
      void (async () => {
        await popup.waitForLoadState("domcontentloaded", { timeout: 3000 }).catch(() => undefined);
        const url = popup.url();
        await popup.close().catch(() => undefined);
        if (url && url !== "about:blank" && !url.startsWith("chrome-error:")) {
          if (this.o.allowed(url)) await page.goto(url).catch(() => undefined);
          else push(this.notes.blocked, `new window to ${url}`);
        }
      })();
    });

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
      // A new document starts clean (an in-page route change keeps the data it already has).
      if (r.isNavigationRequest() && r.frame() === page.mainFrame()) this.outside = false;
      if (isLoopback(r.url())) return;
      if (DATA_TYPES.has(r.resourceType()) || (r.resourceType() === "document" && r.frame() !== page.mainFrame())) this.outside = true;
    });
    page.on("websocket", (ws) => {
      if (!isLoopback(ws.url())) this.outside = true;
    });
  }

  async goto(url: string): Promise<void> {
    await this.page.goto(url, { waitUntil: "load" });
    await this.leaveIfOutside();
  }

  /** After a step: a page a server redirect took outside is closed before anything reads it. */
  private async leaveIfOutside(): Promise<void> {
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

  external(): boolean {
    return this.outside;
  }

  isClosed(): boolean {
    return this.page.isClosed() || !this.ctx.browser()?.isConnected();
  }

  async close(): Promise<void> {
    await this.ctx.close().catch(() => undefined);
  }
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
