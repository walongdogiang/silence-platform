// Studio keeps running in the system tray when its window is closed (T-007, roadmap 2.2): the core and
// every chat (Claude, Codex, agy) go on. Pure decisions live here so they can be tested without Electron.

/** What closing the window does. `hide`: keep running in the tray. `ask`: chats run, confirm first. */
export type CloseAction = "allow" | "hide" | "ask";

/**
 * `quitting`: the app is already on its way out (`before-quit`, Windows shutdown/logoff), so the window
 * closes as before. `running`: chats with a turn running, starting or queued; `null` = unknown.
 */
export function closeAction(o: { quitting: boolean; closeToTray: boolean; running: number | null }): CloseAction {
  if (o.quitting) return "allow";
  if (o.closeToTray) return "hide";
  return o.running === 0 ? "allow" : "ask";
}

/** Whether quitting from the tray needs a confirm: only when some chat may still be running. */
export function quitNeedsConfirm(running: number | null): boolean {
  return running !== 0;
}

/** Text of the quit confirm. `null` = the core did not answer in time. */
export function quitPrompt(running: number | null): { message: string; detail: string } {
  const message =
    running === null
      ? "Chats may still be running."
      : running === 1
        ? "1 chat is still running."
        : `${running} chats are still running.`;
  return { message, detail: "Quitting 5ilence stops them." };
}

/** `{ closeToTray }` from the renderer (Settings → General); anything else keeps the current value. */
export function trayPrefs(v: unknown, current: boolean): boolean {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  return typeof o.closeToTray === "boolean" ? o.closeToTray : current;
}

/** `{ count }` from the core's `session.running`; anything else is unknown. */
export function runningCount(v: unknown): number | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  return typeof o.count === "number" && Number.isInteger(o.count) && o.count >= 0 ? o.count : null;
}

/** Resolves to `fallback` when `p` does not settle within `ms` or rejects. */
export function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/**
 * Reload the page after a renderer crash, at most `max` times per `windowMs` (no crash loop). A hidden
 * window that crashed would otherwise go silent: approval notices are sent by the renderer.
 * Returns the reload times to keep and whether to reload now.
 */
export function crashReload(times: number[], now: number, max = 3, windowMs = 10 * 60_000): { reload: boolean; times: number[] } {
  const recent = times.filter((t) => now - t < windowMs);
  if (recent.length >= max) return { reload: false, times: recent };
  return { reload: true, times: [...recent, now] };
}
