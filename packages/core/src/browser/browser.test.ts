// Browser tools (T-152.2) with a fake engine: limits, order, the wall's re-check, events, taint, and the
// wiring in a chat (both CLIs get the tools; decide → run → `browser` event; closing the chat closes the page).
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, CoreTool, StartOptions, ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { ClientEvent } from "../sessions/manager.js";
import { appKey } from "../risk/classify.js";
import type { AppOptions, BrowserAction, BrowserEngine, BrowserPage, OpenOptions, PageNotes } from "./engine.js";
import { BrowserService, type BrowserChat, type BrowserFrameEvent } from "./tools.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

class FakePage implements BrowserPage {
  current = "about:blank";
  acts: BrowserAction[] = [];
  closed = false;
  outside = false;
  notes: PageNotes = { consoleErrors: [], failedRequests: [], dialogs: [], blocked: [] };
  /** Next goto lands here instead (a server redirect). */
  redirectTo: string | null = null;
  gate: Promise<void> | null = null;
  constructor(
    readonly o: OpenOptions,
    readonly app?: AppOptions,
  ) {}
  async goto(url: string) {
    if (this.gate) await this.gate;
    this.current = this.redirectTo ?? url;
  }
  async act(a: BrowserAction) {
    this.acts.push(a);
  }
  async snapshot() {
    return `- button "Save" [ref=e3]`;
  }
  frames = 0;
  images = 0;
  /** What `image()` gives (undefined: it could not be taken). */
  shot: string | undefined = "SU1H";
  /** Something other than data came from outside (an image, a font): only screenshots see it. */
  outsideVisual = false;
  async frame() {
    this.frames++;
    return "data:image/jpeg;base64,AAAA";
  }
  async image() {
    this.images++;
    return this.shot;
  }
  url() {
    return this.current;
  }
  async title() {
    return "App";
  }
  drain() {
    const n = this.notes;
    this.notes = { consoleErrors: [], failedRequests: [], dialogs: [], blocked: [] };
    return n;
  }
  totals() {
    return { errors: 1, failed: 0 };
  }
  external(visual = false) {
    return this.outside || (visual && this.outsideVisual);
  }
  isClosed() {
    return this.closed;
  }
  async close() {
    this.closed = true;
  }
}

function fakeEngine() {
  const pages: FakePage[] = [];
  const engine: BrowserEngine & { closed: boolean } = {
    closed: false,
    async open(o) {
      const p = new FakePage(o);
      pages.push(p);
      return p;
    },
    async openApp(a) {
      const p = new FakePage({ allowed: () => true }, a);
      p.current = "file:///app/index.html";
      pages.push(p);
      return p;
    },
    async close() {
      engine.closed = true;
    },
  };
  return { engine, pages };
}

function chat(id: string, origins: string[] = ["http://localhost:5173"]) {
  const events: BrowserFrameEvent[] = [];
  let turn = 1;
  const c: BrowserChat & { events: BrowserFrameEvent[]; next(): void } = {
    id,
    origins: new Set(origins),
    turn: () => turn,
    emit: (ev) => events.push(ev),
    events,
    next: () => void turn++,
  };
  return c;
}

const byName = (tools: CoreTool[]) => Object.fromEntries(tools.map((t) => [t.name, t])) as Record<string, CoreTool>;

afterEach(() => vi.useRealTimers());

describe("browser tools", () => {
  it("opens, reads, acts by ref, and mirrors each step to the Browser tab", async () => {
    const { engine, pages } = fakeEngine();
    const c = chat("c1");
    const t = byName(new BrowserService(engine).tools(c));
    expect(Object.keys(t)).toEqual(["browser_open", "browser_open_app", "browser_snapshot", "browser_screenshot", "browser_act", "browser_close"]);

    const open = await t.browser_open!.run({ url: "http://localhost:5173/" });
    expect(open.isError).toBeUndefined();
    expect(open.text).toContain('Opened http://localhost:5173/. Title: "App".');
    expect(c.events.at(-1)).toEqual({ type: "browser", url: "http://localhost:5173/", title: "App", frame: "data:image/jpeg;base64,AAAA", errors: 1, failed: 0 });

    pages[0]!.notes.consoleErrors.push("TypeError: x is undefined");
    const snap = await t.browser_snapshot!.run({});
    expect(snap.text).toContain('button "Save" [ref=e3]');
    expect(snap.text).toMatch(/New console errors:\n- TypeError: x is undefined/);
    expect(snap.untrusted).toBeUndefined();

    expect((await t.browser_act!.run({ action: "click", ref: "e3" })).text).toContain("Done: click e3");
    expect((await t.browser_act!.run({ action: "press", value: "Enter" })).isError).toBeUndefined();
    expect(pages[0]!.acts).toEqual([{ action: "click", ref: "e3" }, { action: "press", value: "Enter" }]);
    expect(await t.browser_act!.run({ action: "fill" })).toMatchObject({ isError: true, text: expect.stringContaining("needs a ref") });
    expect(await t.browser_act!.run({ action: "hover", ref: "e3" })).toMatchObject({ isError: true });

    expect((await t.browser_close!.run({})).text).toBe("Browser closed.");
    expect(pages[0]!.closed).toBe(true);
    expect(c.events.at(-1)).toMatchObject({ type: "browser", url: "" });
    expect(await t.browser_snapshot!.run({})).toMatchObject({ isError: true, text: expect.stringContaining("browser_open first") });
  });

  it("refuses non-loopback, user:pass, file:, javascript:, debugger ports and unapproved origins without starting a browser", async () => {
    const { engine, pages } = fakeEngine();
    const t = byName(new BrowserService(engine).tools(chat("c1", ["http://localhost:5173", "http://localhost:9222"])));
    for (const url of ["http://localhost.evil.com:5173/", "http://user:pass@localhost:5173/", "file:///C:/Windows/win.ini", "javascript:alert(1)", "https://example.com/", "http://localhost:9222/json", "http://localhost:8080/"]) {
      expect(await t.browser_open!.run({ url }), url).toMatchObject({ isError: true });
    }
    expect(pages).toHaveLength(0);
  });

  it("re-checks the page address before acting, and taints only pages that took outside data", async () => {
    const { engine, pages } = fakeEngine();
    const t = byName(new BrowserService(engine).tools(chat("c1")));
    await t.browser_open!.run({ url: "http://localhost:5173/" });
    pages[0]!.outside = true;
    expect((await t.browser_snapshot!.run({})).untrusted).toBe(true);
    pages[0]!.current = "https://example.com/";
    expect(await t.browser_act!.run({ action: "click", ref: "e3" })).toMatchObject({ isError: true, text: expect.stringContaining("not on an approved address") });
    expect(pages[0]!.acts).toHaveLength(0);
    const snap = await t.browser_snapshot!.run({});
    expect(snap.text).toContain("no page content");
    expect(snap.text).not.toContain("Save");
  });

  it("screenshot: one image for the model and the Browser tab, none off the approved address, tainted by anything from outside (T-152.4)", async () => {
    const { engine, pages } = fakeEngine();
    const c = chat("c1");
    const t = byName(new BrowserService(engine).tools(c));
    expect(await t.browser_screenshot!.run({})).toMatchObject({ isError: true, text: expect.stringContaining("browser_open first") });
    await t.browser_open!.run({ url: "http://localhost:5173/" });
    const p = pages[0]!;
    const frames = p.frames;

    const shot = await t.browser_screenshot!.run({});
    expect(shot).toMatchObject({ images: [{ mimeType: "image/jpeg", data: "SU1H" }], text: expect.stringContaining("Screenshot of http://localhost:5173/ attached") });
    expect(shot.isError).toBeUndefined();
    expect(shot.untrusted).toBeUndefined();
    expect([p.images, p.frames - frames]).toEqual([1, 0]);
    expect(c.events.at(-1)).toMatchObject({ type: "browser", frame: "data:image/jpeg;base64,SU1H" });

    // A CDN image or font does not taint text, but a screenshot shows it.
    p.outsideVisual = true;
    expect((await t.browser_snapshot!.run({})).untrusted).toBeUndefined();
    expect((await t.browser_screenshot!.run({})).untrusted).toBe(true);

    p.shot = undefined;
    const failed = await t.browser_screenshot!.run({});
    expect(failed).toMatchObject({ isError: true, text: expect.stringContaining("could not be taken") });
    expect(failed.images).toBeUndefined();

    p.shot = "SU1H";
    p.current = "https://example.com/";
    const off = await t.browser_screenshot!.run({});
    expect(off.images).toBeUndefined();
    expect(off.text).toContain("not on an approved address");
  });

  it("gives the engine a wall that only lets the chat's approved origins through", async () => {
    const { engine, pages } = fakeEngine();
    const c = chat("c1");
    await byName(new BrowserService(engine).tools(c)).browser_open!.run({ url: "http://localhost:5173/" });
    const allowed = pages[0]!.o.allowed;
    expect(allowed("http://localhost:5173/x")).toBe(true);
    expect(allowed("http://localhost:3000/")).toBe(false);
    expect(allowed("https://example.com/")).toBe(false);
    (c.origins as Set<string>).add("http://localhost:3000");
    expect(allowed("http://localhost:3000/")).toBe(true);
  });

  it("allows 3 chats with a page at once and refuses the 4th without closing the others", async () => {
    const { engine, pages } = fakeEngine();
    const svc = new BrowserService(engine);
    for (const id of ["a", "b", "c"]) expect((await byName(svc.tools(chat(id))).browser_open!.run({ url: "http://localhost:5173/" })).isError).toBeUndefined();
    const fourth = await byName(svc.tools(chat("d"))).browser_open!.run({ url: "http://localhost:5173/" });
    expect(fourth).toMatchObject({ isError: true, text: expect.stringContaining("3 chats already use the browser") });
    expect(pages.filter((p) => p.closed)).toHaveLength(0);
    await svc.close("a");
    expect(pages[0]!.closed).toBe(true);
    expect((await byName(svc.tools(chat("d"))).browser_open!.run({ url: "http://localhost:5173/" })).isError).toBeUndefined();
  });

  it("limits browser commands per turn and counts again in the next turn", async () => {
    const { engine } = fakeEngine();
    const c = chat("c1");
    const t = byName(new BrowserService(engine, { perTurn: 3 }).tools(c));
    await t.browser_open!.run({ url: "http://localhost:5173/" });
    await t.browser_snapshot!.run({});
    await t.browser_snapshot!.run({});
    expect(await t.browser_snapshot!.run({})).toMatchObject({ isError: true, text: expect.stringContaining("3 browser commands per turn") });
    c.next();
    expect((await t.browser_snapshot!.run({})).isError).toBeUndefined();
  });

  it("runs one chat's commands one after another", async () => {
    const { engine, pages } = fakeEngine();
    const t = byName(new BrowserService(engine).tools(chat("c1")));
    await t.browser_open!.run({ url: "http://localhost:5173/" });
    let release!: () => void;
    pages[0]!.gate = new Promise((r) => (release = r));
    const order: string[] = [];
    const nav = t.browser_open!.run({ url: "http://localhost:5173/next" }).then(() => order.push("open"));
    const act = t.browser_act!.run({ action: "click", ref: "e3" }).then(() => order.push("act"));
    await new Promise((r) => setTimeout(r, 20));
    expect(order).toEqual([]);
    release();
    await Promise.all([nav, act]);
    expect(order).toEqual(["open", "act"]);
  });

  it("closes an idle page after 10 minutes and tells the Browser tab", async () => {
    vi.useFakeTimers();
    const { engine, pages } = fakeEngine();
    const c = chat("c1");
    const svc = new BrowserService(engine);
    await byName(svc.tools(c)).browser_open!.run({ url: "http://localhost:5173/" });
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(pages[0]!.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000 + 10);
    expect(pages[0]!.closed).toBe(true);
    expect(c.events.at(-1)).toMatchObject({ url: "" });
  });

  it("starts a new page when the old one died (browser crashed or killed)", async () => {
    const { engine, pages } = fakeEngine();
    const t = byName(new BrowserService(engine).tools(chat("c1")));
    await t.browser_open!.run({ url: "http://localhost:5173/" });
    pages[0]!.closed = true;
    expect(await t.browser_snapshot!.run({})).toMatchObject({ isError: true });
    expect((await t.browser_open!.run({ url: "http://localhost:5173/" })).isError).toBeUndefined();
    expect(pages).toHaveLength(2);
  });

  it("opens the project's app only when approved, inside the workspace, by its real path (T-152.3)", async () => {
    const ws = realpathSync(tmp("app-ws-"));
    mkdirSync(path.join(ws, "desk"));
    writeFileSync(path.join(ws, "desk", "main.js"), "");
    const outside = realpathSync(tmp("app-out-"));
    let link = true;
    try {
      symlinkSync(outside, path.join(ws, "escape"), "junction");
    } catch {
      link = false; // no right to make links here: the junction case is skipped
    }
    const { engine, pages } = fakeEngine();
    const c = { ...chat("c1"), workspace: ws, apps: new Set<string>() };
    const t = byName(new BrowserService(engine).tools(c));

    expect(await t.browser_open_app!.run({ path: "desk" })).toMatchObject({ isError: true, text: expect.stringContaining("not approved") });
    expect(await t.browser_open_app!.run({ path: "../x" })).toMatchObject({ isError: true, text: expect.stringContaining("outside the workspace") });
    c.apps.add(appKey("escape", ws)!);
    c.apps.add(appKey("gone", ws)!);
    if (link) expect(await t.browser_open_app!.run({ path: "escape" })).toMatchObject({ isError: true, text: expect.stringContaining("leads outside") });
    expect(await t.browser_open_app!.run({ path: "gone" })).toMatchObject({ isError: true, text: expect.stringContaining("does not exist") });
    expect(pages).toHaveLength(0);

    c.apps.add(appKey("desk", ws)!);
    const r = await t.browser_open_app!.run({ path: "desk" });
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain("Started the app");
    expect(pages[0]!.app).toEqual({ entry: path.join(ws, "desk"), root: ws });
    expect(c.events.at(-1)).toMatchObject({ type: "browser", url: "file:///app/index.html" });
    // The app's own pages (file://) are readable and clickable; debugger ports are not.
    expect((await t.browser_snapshot!.run({})).text).toContain('button "Save"');
    expect((await t.browser_act!.run({ action: "click", ref: "e3" })).isError).toBeUndefined();
    pages[0]!.current = "http://localhost:9222/json";
    expect(await t.browser_act!.run({ action: "click", ref: "e3" })).toMatchObject({ isError: true });
  });

  it("keeps one page per chat: the app replaces the web page and back, and a second open restarts the app", async () => {
    const ws = realpathSync(tmp("app-ws-"));
    const { engine, pages } = fakeEngine();
    const c = { ...chat("c1"), workspace: ws, apps: new Set([appKey(".", ws)!]) };
    const t = byName(new BrowserService(engine, { maxPages: 1 }).tools(c));
    await t.browser_open!.run({ url: "http://localhost:5173/" });
    expect((await t.browser_open_app!.run({})).isError).toBeUndefined();
    expect(pages[0]!.closed).toBe(true);
    expect((await t.browser_open_app!.run({})).isError).toBeUndefined();
    expect(pages[1]!.closed).toBe(true);
    expect((await t.browser_open!.run({ url: "http://localhost:5173/" })).isError).toBeUndefined();
    expect(pages[2]!.closed).toBe(true);
    expect(pages[3]!.app).toBeUndefined();
    expect((await t.browser_close!.run({})).text).toBe("Browser closed.");
  });

  it("shutdown closes every page and the browser", async () => {
    const { engine, pages } = fakeEngine();
    const svc = new BrowserService(engine);
    await byName(svc.tools(chat("a"))).browser_open!.run({ url: "http://localhost:5173/" });
    await svc.shutdown();
    expect(pages[0]!.closed).toBe(true);
    expect(engine.closed).toBe(true);
  });
});

// ---- in a chat -------------------------------------------------------------------------------

function fakeCli(id: string): { backend: Backend; started: { opts: StartOptions; hooks: BackendHooks }[] } {
  const started: { opts: StartOptions; hooks: BackendHooks }[] = [];
  const backend: Backend = {
    info: fakeInfo(id),
    start: async (opts, hooks) => {
      started.push({ opts, hooks });
      return { send: async () => {}, interrupt: async () => {}, close: async () => {} };
    },
  };
  return { backend, started };
}

const openCall = (id: string, url: string): ToolCall => ({ callId: id, kind: "agent", name: "browser_open", args: { url }, raw: { tool: "mcp__silence__browser_open", input: { url } }, cwd: "" });

describe("browser tools in a chat", () => {
  it("both CLIs get the browser tools; an approved open runs, shows in the Browser tab and closing the chat closes the page", async () => {
    const ws = tmp("browser-ws-");
    execFileSync("git", ["init", "-q"], { cwd: ws });
    const { engine, pages } = fakeEngine();
    const claude = fakeCli("claude");
    const codex = fakeCli("codex");
    const core = createCoreWithSessions({
      host: "test",
      dataDir: tmp("browser-data-"),
      home: tmp("browser-home-"),
      sessions: { backends: { claude: claude.backend, codex: codex.backend }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("browser-claude-"), browser: new BrowserService(engine) },
    });
    const [a, b] = memoryPair();
    core.server.attach(a);
    const client = new RpcClient(b);
    const events: ClientEvent[] = [];
    client.onNotification((method, params) => {
      if (method === "session.event") events.push((params as { event: ClientEvent }).event);
    });
    const waitFor = async (pred: (e: ClientEvent) => boolean) => {
      for (let i = 0; i < 200; i++) {
        const hit = events.find(pred);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error("event not seen");
    };

    const { session_id: sid } = await client.call<{ session_id: string }>("session.create", { workspace: ws, permission: "auto" });
    await client.call("session.create", { workspace: ws, permission: "auto", backend: "codex" });
    for (const s of [claude.started[0]!, codex.started[0]!]) {
      expect(s.opts.coreTools!.map((t) => t.name)).toEqual(["delegate", "update_steps", "suggest_replies", "current_account", "browser_open", "browser_open_app", "browser_snapshot", "browser_screenshot", "browser_act", "browser_close"]);
    }

    // A new localhost origin asks once; once allowed, the tool runs and the Browser tab gets a frame.
    const parent = claude.started[0]!;
    const decided = parent.hooks.decide(openCall("b1", "http://localhost:5173/"));
    const card = await waitFor((e) => e.type === "permission");
    if (card.type !== "permission") throw new Error("unreachable");
    await client.call("session.permission", { session_id: sid, request_id: card.request_id, decision: "allow_once" });
    expect(await decided).toEqual({ action: "allow" });
    const open = parent.opts.coreTools!.find((t) => t.name === "browser_open")!;
    expect((await open.run({ url: "http://localhost:5173/" })).isError).toBeUndefined();
    expect(await waitFor((e) => e.type === "browser")).toMatchObject({ type: "browser", url: "http://localhost:5173/", title: "App" });

    // Another origin the user never approved: the tool refuses even if called directly.
    expect(await open.run({ url: "http://localhost:8080/" })).toMatchObject({ isError: true });

    // The project's app: asked the first time in the chat, then runs on its own (T-152.3).
    const appCall = (id: string): ToolCall => ({ callId: id, kind: "agent", name: "browser_open_app", args: {}, raw: { tool: "mcp__silence__browser_open_app", input: {} }, cwd: "" });
    const first = parent.hooks.decide(appCall("a1"));
    const appCard = await waitFor((e) => e.type === "permission" && e.request_id !== card.request_id);
    if (appCard.type !== "permission") throw new Error("unreachable");
    await client.call("session.permission", { session_id: sid, request_id: appCard.request_id, decision: "allow_once" });
    expect(await first).toEqual({ action: "allow" });
    expect(await parent.hooks.decide(appCall("a2"))).toEqual({ action: "allow" });
    const openApp = parent.opts.coreTools!.find((t) => t.name === "browser_open_app")!;
    expect((await openApp.run({})).isError).toBeUndefined();
    expect(pages.at(-1)!.app?.root).toBe(realpathSync(ws));

    await client.call("session.close", { session_id: sid });
    await vi.waitFor(() => expect(pages.at(-1)!.closed).toBe(true));
    expect(pages[0]!.closed).toBe(true);
  });
});
