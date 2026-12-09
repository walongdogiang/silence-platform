// The agent's headless browser (T-152.2), behind a small interface so core tests can use a fake.
// The real one is `playwright.ts` (installed Edge/Chrome through `playwright-core`).

/** One action of `browser_act`. `ref` comes from the last snapshot (`[ref=e3]`). */
export type BrowserAction = { action: "click" | "fill" | "press" | "select"; ref?: string; value?: string };

/** What happened on the page since the last `drain()`: shown to the model with the next snapshot. */
export interface PageNotes {
  consoleErrors: string[];
  failedRequests: string[];
  dialogs: string[];
  /** Navigations and requests the loopback wall stopped. */
  blocked: string[];
}

/** One chat's page. Every method may throw (timeout, closed page); the tools turn that into an error text. */
export interface BrowserPage {
  goto(url: string): Promise<void>;
  act(a: BrowserAction): Promise<void>;
  /** Accessibility tree with `[ref=eN]` marks (Playwright `ariaSnapshot({ mode: "ai" })`). */
  snapshot(): Promise<string>;
  /** Small JPEG of the viewport as a data URL; undefined when it cannot be taken. */
  frame(): Promise<string | undefined>;
  /** Sharper JPEG of the viewport for the model (base64, CSS pixels); undefined when it cannot be taken (T-152.4). */
  image(): Promise<string | undefined>;
  url(): string;
  title(): Promise<string>;
  /** Notes since the last call, then cleared. */
  drain(): PageNotes;
  /** Totals since the page opened (Browser tab badges). */
  totals(): { errors: number; failed: number };
  /**
   * The current document received data from a non-loopback host (fetch, XHR, WebSocket, EventSource, iframe).
   * `visual`: also anything else from such a host (image, font, style): what a screenshot can show (T-152.4).
   */
  external(visual?: boolean): boolean;
  /** The page or its browser is gone (crashed, killed): the next `browser_open` starts a new one. */
  isClosed(): boolean;
  close(): Promise<void>;
}

export interface OpenOptions {
  /** May the top-level frame go to `url`? (approved loopback origin of the chat, never a debugger port) */
  allowed(url: string): boolean;
}

/** The project's Electron app for `browser_open_app` (T-152.3). Both paths are real (symlinks resolved). */
export interface AppOptions {
  /** App folder or main file, inside `root`. */
  entry: string;
  /** The workspace: `node_modules/electron` is looked for from `entry` up to here. */
  root: string;
}

/** One browser for the whole core; one isolated page (context) per chat; or the chat's Electron app. */
export interface BrowserEngine {
  open(o: OpenOptions): Promise<BrowserPage>;
  /** Run the app with temporary data folders; the page is its newest window. */
  openApp(o: AppOptions): Promise<BrowserPage>;
  close(): Promise<void>;
}

/** Ports that are not web apps and must never be reached from the agent's browser (T-152.1). */
export const DEBUG_PORTS = new Set(["9222", "9229", "2375"]);

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** `http(s)://` or `ws(s)://` on localhost / 127.0.0.1 / [::1], without user:pass. */
export function isLoopback(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (!["http:", "https:", "ws:", "wss:"].includes(u.protocol)) return false;
  if (u.username || u.password) return false;
  return LOOPBACK.has(u.hostname.toLowerCase());
}

/** An `http(s)`/`ws(s)` address off this machine: data from it may carry a prompt injection. */
export function isRemote(raw: string): boolean {
  try {
    const u = new URL(raw);
    return ["http:", "https:", "ws:", "wss:"].includes(u.protocol) && !isLoopback(raw);
  } catch {
    return false;
  }
}

/** A loopback URL on a debugger/daemon port (9222, 9229, 2375). */
export function isDebugPort(raw: string): boolean {
  try {
    const u = new URL(raw);
    const port = u.port || (u.protocol === "https:" || u.protocol === "wss:" ? "443" : "80");
    return isLoopback(raw) && DEBUG_PORTS.has(port);
  } catch {
    return false;
  }
}
