import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("silence", {
  rpc: async (method: string, params?: unknown) => {
    const r = (await ipcRenderer.invoke("silence-rpc", method, params)) as { result?: unknown; error?: string };
    if (r.error !== undefined) throw new Error(r.error);
    return r.result;
  },
  /** An `mcp.*` or `ai.*` call with what `rpc` drops of a refusal: its code and a server's words (T-379.5, T-367.8). */
  rpcResult: async (method: string, params?: unknown) => {
    if (!/^(?:mcp|ai)\./.test(method)) throw new Error(`${method} is not available here`);
    return (await ipcRenderer.invoke("silence-rpc", method, params)) as unknown;
  },
  pickFolder: (from?: string) => ipcRenderer.invoke("silence-pick-folder", from) as Promise<string | null>,
  openExternal: (url: string) => ipcRenderer.invoke("silence-open-external", url) as Promise<boolean>,
  copyImage: (png: Uint8Array) => ipcRenderer.invoke("silence-copy-image", png) as Promise<boolean>,
  notifyPermission: (reason: string, opts?: { notify: boolean; flash: boolean }) =>
    ipcRenderer.invoke("silence-notify-permission", reason, opts) as Promise<boolean>,
  notifyDone: (title: string, opts?: { notify: boolean; flash: boolean }) =>
    ipcRenderer.invoke("silence-notify-done", title, opts) as Promise<boolean>,
  notifyTest: (title: string, body: string) => ipcRenderer.invoke("silence-notify-test", title, body) as Promise<boolean>,
  keepAwake: (on: boolean) => ipcRenderer.invoke("silence-keep-awake", on) as Promise<boolean>,
  trayPrefs: (prefs: { closeToTray: boolean }) => ipcRenderer.invoke("silence-tray-prefs", prefs) as Promise<boolean>,
  /** Start with Windows (T-349): ask, or change it. `null` = this Studio cannot. */
  startup: (on?: boolean) => ipcRenderer.invoke("silence-startup", on) as Promise<{ on: boolean } | null>,
  openDataDir: () => ipcRenderer.invoke("silence-open-data-dir") as Promise<boolean>,
  /** Show a file the AI made in Explorer (T-351.2). */
  showOutput: (sessionId: string, path: string) => ipcRenderer.invoke("silence-show-output", sessionId, path) as Promise<boolean>,
  /** Title bar menus (T-217): reload, DevTools, quit (asks while chats run). */
  appCommand: (cmd: "reload" | "devTools" | "quit") => ipcRenderer.invoke("silence-app-command", cmd) as Promise<boolean>,
  onEvent: (cb: (payload: unknown) => void) => {
    const listener = (_: unknown, payload: unknown) => cb(payload);
    ipcRenderer.on("silence-event", listener);
    return () => ipcRenderer.removeListener("silence-event", listener);
  },
  /** "Open in VS Code" (T-165): main finds VS Code and checks the path is inside `root`. */
  vscode: {
    available: () => ipcRenderer.invoke("silence-vscode-available") as Promise<boolean>,
    exists: (req: { root: string; path: string }) => ipcRenderer.invoke("silence-vscode-exists", req) as Promise<boolean>,
    open: (req: { root: string; path?: string; line?: number }) => ipcRenderer.invoke("silence-vscode-open", req),
  },
  /** Repo config review card (T-116): main asks, the card answers the same id once. */
  repoReview: {
    onRequest: (cb: (req: unknown) => void) => {
      const listener = (_: unknown, req: unknown) => cb(req);
      ipcRenderer.on("silence-repo-review", listener);
      return () => ipcRenderer.removeListener("silence-repo-review", listener);
    },
    answer: (id: string, answer: { choice: "approve" | "ignore" | "cancel"; cancelText?: string }) =>
      ipcRenderer.invoke("silence-repo-review-answer", id, answer) as Promise<boolean>,
  },
  /** Preview pane (main owns the WebContentsView; it re-checks every URL). */
  preview: {
    open: (url: string) => ipcRenderer.invoke("silence-preview-open", url) as Promise<boolean>,
    nav: (action: "close" | "back" | "forward" | "reload" | "stop" | "devtools") =>
      ipcRenderer.invoke("silence-preview-nav", action) as Promise<boolean>,
    layout: (rect: { x: number; y: number; width: number; height: number } | null, show: boolean) =>
      ipcRenderer.invoke("silence-preview-layout", rect, show) as Promise<boolean>,
    capture: () => ipcRenderer.invoke("silence-preview-capture") as Promise<string | null>,
    state: () => ipcRenderer.invoke("silence-preview-state"),
    onState: (cb: (state: unknown) => void) => {
      const listener = (_: unknown, s: unknown) => cb(s);
      ipcRenderer.on("silence-preview-state", listener);
      return () => ipcRenderer.removeListener("silence-preview-state", listener);
    },
    /** App shortcuts pressed while the page had focus. */
    onKey: (cb: (key: { code: string; ctrl: boolean; shift: boolean; alt: boolean }) => void) => {
      const listener = (_: unknown, k: { code: string; ctrl: boolean; shift: boolean; alt: boolean }) => cb(k);
      ipcRenderer.on("silence-preview-key", listener);
      return () => ipcRenderer.removeListener("silence-preview-key", listener);
    },
  },
  window: {
    minimize: () => ipcRenderer.invoke("win-min"),
    maximize: () => ipcRenderer.invoke("win-max"),
    close: () => ipcRenderer.invoke("win-close"),
  },
});
