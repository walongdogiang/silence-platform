// The agent's browser tools (T-152.2): `browser_open`, `browser_snapshot`, `browser_act`, `browser_close`,
// core tools every CLI gets (Claude: `mcp__silence__browser_*`; Codex: `dynamicTools`). Each call has
// already passed `decide` (risk codes `LOCAL_BROWSER*`, T-152.1); the loopback wall here holds anyway.
import type { CoreTool } from "../backends/types.js";
import { localOrigin } from "../risk/classify.js";
import { isDebugPort, isLoopback, type BrowserAction, type BrowserEngine, type BrowserPage, type PageNotes } from "./engine.js";

/** `browser` event of the protocol (Studio Browser tab). Empty `url` = closed. */
export type BrowserFrameEvent = { type: "browser"; url: string; title: string; frame?: string; errors: number; failed: number };

/** What the tools need from the chat they belong to. */
export interface BrowserChat {
  id: string;
  /** Loopback origins approved in this chat (`Session.browserOrigins`, filled by `decide`). */
  origins: ReadonlySet<string>;
  /** Current turn number (the per-turn command limit). */
  turn(): number;
  emit(ev: BrowserFrameEvent): void;
}

export interface BrowserLimits {
  /** Chats with an open page at once (default 3). */
  maxPages?: number;
  /** A page unused this long is closed (default 10 min). */
  idleMs?: number;
  /** Browser commands per turn (default 60). */
  perTurn?: number;
}

const ACTIONS = ["click", "fill", "press", "select"] as const;

type ChatState = {
  chat: BrowserChat;
  page: Promise<BrowserPage> | null;
  queue: Promise<unknown>;
  timer: NodeJS.Timeout | null;
  turn: number;
  count: number;
};

type Result = { text: string; isError?: boolean; untrusted?: boolean };

/** One per core: owns the engine and every chat's page. */
export class BrowserService {
  private readonly chats = new Map<string, ChatState>();
  private readonly maxPages: number;
  private readonly idleMs: number;
  private readonly perTurn: number;

  constructor(
    private readonly engine: BrowserEngine,
    o: BrowserLimits = {},
  ) {
    this.maxPages = o.maxPages ?? 3;
    this.idleMs = o.idleMs ?? 10 * 60_000;
    this.perTurn = o.perTurn ?? 60;
  }

  /** The four tools for `chat` (called on every backend start of the chat: the page stays). */
  tools(chat: BrowserChat): CoreTool[] {
    const st = this.chats.get(chat.id);
    if (st) st.chat = chat;
    else this.chats.set(chat.id, { chat, page: null, queue: Promise.resolve(), timer: null, turn: -1, count: 0 });
    const run = (fn: (st: ChatState) => Promise<Result>) => (_args: Record<string, unknown>) => this.serial(chat.id, fn);
    return [
      {
        name: "browser_open",
        description:
          "Open a page of an app running on this machine (http://localhost:PORT, 127.0.0.1 or [::1]), e.g. the project's dev server, in a headless browser (one page per chat, started on first use). Other hosts are refused; start the dev server first. Returns the address, title and error counts; then call browser_snapshot to read the page.",
        params: { url: { type: "string", required: true, description: "Full URL, e.g. http://localhost:5173/" } },
        run: (args) => this.serial(chat.id, (st) => this.open(st, args.url)),
      },
      {
        name: "browser_snapshot",
        description:
          "Read the open page as an accessibility tree. Each element has a ref like [ref=e3] for browser_act (refs change after the page changes: take a new snapshot). Also lists new console errors, failed requests, dialogs and anything 5ilence blocked.",
        params: {},
        run: run((st) => this.snapshot(st)),
      },
      {
        name: "browser_act",
        description:
          "Act on the open page: click | fill (type `value` into a field) | press (key like Enter or Control+A; without ref it goes to the page) | select (option `value`). `ref` comes from the last browser_snapshot. File uploads are not supported.",
        params: {
          action: { type: "string", required: true, enum: [...ACTIONS], description: "click, fill, press or select" },
          ref: { type: "string", description: "Element ref from browser_snapshot, e.g. e3" },
          value: { type: "string", description: "Text for fill, key for press, option for select" },
        },
        run: (args) => this.serial(chat.id, (st) => this.act(st, args)),
      },
      {
        name: "browser_close",
        description: "Close this chat's browser page when you are done testing (it also closes after 10 idle minutes).",
        params: {},
        run: run(async (st) => {
          const had = st.page !== null;
          await this.closePage(st);
          return { text: had ? "Browser closed." : "No browser page was open." };
        }),
      },
    ];
  }

  /** Close the page of a chat that is gone (chat closed, deleted, core shutting down). */
  async close(chatId: string): Promise<void> {
    const st = this.chats.get(chatId);
    if (!st) return;
    this.chats.delete(chatId);
    if (st.timer) clearTimeout(st.timer);
    const page = st.page;
    st.page = null;
    if (page) await (await page.catch(() => null))?.close();
  }

  async shutdown(): Promise<void> {
    await Promise.all([...this.chats.keys()].map((id) => this.close(id)));
    await this.engine.close().catch(() => undefined);
  }

  /** Commands of one chat run one after another; the limit per turn is checked here. */
  private serial(chatId: string, fn: (st: ChatState) => Promise<Result>): Promise<Result> {
    const st = this.chats.get(chatId);
    if (!st) return Promise.resolve({ text: "This chat's browser is closed.", isError: true });
    const turn = st.chat.turn();
    if (turn !== st.turn) {
      st.turn = turn;
      st.count = 0;
    }
    if (++st.count > this.perTurn) return Promise.resolve({ text: `Browser limit reached: ${this.perTurn} browser commands per turn. Finish the turn and report what you found.`, isError: true });
    const next = st.queue.then(async () => {
      try {
        return await fn(st);
      } catch (e) {
        return { text: firstLine(e), isError: true };
      } finally {
        this.touch(st);
      }
    });
    st.queue = next.catch(() => undefined);
    return next;
  }

  private async open(st: ChatState, raw: unknown): Promise<Result> {
    const url = typeof raw === "string" ? raw.trim() : "";
    const origin = localOrigin(url);
    if (!origin) return { text: "browser_open only opens pages on this machine: http(s)://localhost, 127.0.0.1 or [::1] (no user:pass). Other addresses are refused.", isError: true };
    if (isDebugPort(url)) return { text: "Ports 9222, 9229 and 2375 are debugger/daemon ports, not web apps; they are refused.", isError: true };
    if (!st.chat.origins.has(origin)) return { text: `${origin} was not approved in this chat.`, isError: true };
    let page: BrowserPage;
    try {
      page = await this.pageOf(st, true);
    } catch (e) {
      return { text: firstLine(e), isError: true };
    }
    try {
      await page.goto(url);
    } catch (e) {
      const r = await this.report(st, page, `Could not load ${url}: ${firstLine(e)}. Is the dev server running?`);
      return { ...r, isError: true };
    }
    return this.report(st, page, `Opened ${page.url()}.`, "Call browser_snapshot to read the page and get element refs.");
  }

  private async act(st: ChatState, args: Record<string, unknown>): Promise<Result> {
    const action = String(args.action ?? "") as BrowserAction["action"];
    if (!ACTIONS.includes(action)) return { text: `Unknown action "${String(args.action)}": use click, fill, press or select.`, isError: true };
    const ref = typeof args.ref === "string" && args.ref.trim() ? args.ref.trim() : undefined;
    const value = typeof args.value === "string" ? args.value : undefined;
    if ((action === "press" || action === "select") && !value) return { text: `${action} needs a value.`, isError: true };
    if (action !== "press" && !ref) return { text: `${action} needs a ref from browser_snapshot.`, isError: true };
    if (!st.page) return { text: "No page is open: call browser_open first.", isError: true };
    const page = await this.pageOf(st, false);
    // The page may have moved since the call was approved (a redirect, a script): check it again.
    if (!this.allowed(st, page.url())) return { text: `The page is not on an approved address any more (${page.url()}); call browser_open again.`, isError: true };
    try {
      await page.act({ action, ...(ref ? { ref } : {}), ...(value !== undefined ? { value } : {}) });
    } catch (e) {
      const r = await this.report(st, page, `${action} failed: ${firstLine(e)}`, "Take a new browser_snapshot: refs change when the page changes.");
      return { ...r, isError: true };
    }
    return this.report(st, page, `Done: ${action}${ref ? ` ${ref}` : ""}. Now at ${page.url()}.`, "Call browser_snapshot to see the result.");
  }

  private async snapshot(st: ChatState): Promise<Result> {
    if (!st.page) return { text: "No page is open: call browser_open first.", isError: true };
    const page = await this.pageOf(st, false);
    const url = page.url();
    const tree = this.allowed(st, url) ? await page.snapshot() : "(no page content: the page is not on an approved address)";
    return this.report(st, page, `Page: ${url}`, tree);
  }

  /** Result text with the page's new notes; tells the Browser tab. Page text from outside data taints. */
  private async report(st: ChatState, page: BrowserPage, head: string, tail?: string): Promise<Result> {
    // A page off the approved address (a redirect the wall caught late) gives nothing of its own.
    const ok = this.allowed(st, page.url());
    const title = ok ? await page.title() : "";
    const drained = page.drain();
    const notes = ok ? drained : { consoleErrors: [], failedRequests: [], dialogs: [], blocked: drained.blocked };
    const totals = page.totals();
    st.chat.emit({ type: "browser", url: page.url(), title, ...(ok ? await frameOf(page) : {}), errors: totals.errors, failed: totals.failed });
    const text = [`${head}${title ? ` Title: "${title}".` : ""}`, ...noteLines(notes), `Console errors so far: ${totals.errors} · failed requests: ${totals.failed}.`, ...(tail ? [tail] : [])].join("\n");
    return { text, ...(page.external() ? { untrusted: true } : {}) };
  }

  private async pageOf(st: ChatState, create: boolean): Promise<BrowserPage> {
    if (st.page) {
      try {
        const page = await st.page;
        if (!page.isClosed()) return page;
      } catch {
        /* failed to open: start again below */
      }
      st.page = null;
    }
    if (!create) throw new Error("No page is open: call browser_open first.");
    const open = [...this.chats.values()].filter((c) => c.page).length;
    if (open >= this.maxPages) throw new Error(`${this.maxPages} chats already use the browser. Try again later, or ask the user to close one of them.`);
    st.page = this.engine.open({ allowed: (u) => this.allowed(st, u) });
    try {
      return await st.page;
    } catch (e) {
      st.page = null;
      throw e;
    }
  }

  private allowed(st: ChatState, url: string): boolean {
    if (!isLoopback(url) || isDebugPort(url)) return false;
    const origin = localOrigin(url);
    return origin !== null && st.chat.origins.has(origin);
  }

  private async closePage(st: ChatState): Promise<void> {
    if (st.timer) clearTimeout(st.timer);
    st.timer = null;
    const page = st.page;
    st.page = null;
    if (!page) return;
    await (await page.catch(() => null))?.close();
    st.chat.emit({ type: "browser", url: "", title: "", errors: 0, failed: 0 });
  }

  private touch(st: ChatState): void {
    if (st.timer) clearTimeout(st.timer);
    st.timer = null;
    if (!st.page || !this.chats.has(st.chat.id)) return;
    st.timer = setTimeout(() => void this.closePage(st), this.idleMs);
    st.timer.unref?.();
  }
}

async function frameOf(page: BrowserPage): Promise<{ frame?: string }> {
  const frame = await page.frame();
  return frame ? { frame } : {};
}

function noteLines(n: PageNotes): string[] {
  const out: string[] = [];
  const add = (label: string, items: string[]) => {
    if (items.length) out.push(`${label}:`, ...items.map((t) => `- ${t}`));
  };
  add("New console errors", n.consoleErrors);
  add("New failed requests", n.failedRequests);
  add("Dialogs", n.dialogs);
  add("Blocked by 5ilence", n.blocked);
  return out;
}

function firstLine(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.split("\n")[0]!.slice(0, 500);
}
