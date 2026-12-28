// Studio keeps running in the system tray when its window is closed (T-007, roadmap 2.2): the core and
// every chat (Claude, Codex, agy) go on. Pure decisions live here so they can be tested without Electron.

/** What closing the window does. `hide`: keep running in the tray. `ask`: chats run, confirm first. */
export type CloseAction = "allow" | "hide" | "ask";

/**
 * `quitting`: the app is already on its way out (`before-quit`, Windows shutdown/logoff), so the window
 * closes as before. `running`: what quitting would stop; `null` = unknown.
 */
export function closeAction(o: { quitting: boolean; closeToTray: boolean; running: Running | null }): CloseAction {
  if (o.quitting) return "allow";
  if (o.closeToTray) return "hide";
  return quitNeedsConfirm(o.running) ? "ask" : "allow";
}

/** What quitting would stop: chats with a turn running, starting or queued, away jobs (T-280.9) and commands run from a card (T-394). */
export interface Running {
  chats: number;
  jobs: number;
  commands?: number;
}

/** Whether quitting from the tray needs a confirm: only when something may still be running. */
export function quitNeedsConfirm(running: Running | null): boolean {
  return running === null || running.chats + running.jobs + (running.commands ?? 0) > 0;
}

/** Text of the quit confirm. `null` = the core did not answer in time. */
export function quitPrompt(running: Running | null): { message: string; detail: string } {
  if (!running) return { message: "Chats or an away job may still be running.", detail: "Quitting 5ilence stops them." };
  const { chats, jobs, commands = 0 } = running;
  if (commands) {
    const what = [...(chats ? [chats === 1 ? "1 chat" : `${chats} chats`] : []), ...(jobs ? ["an away job"] : []), commands === 1 ? "1 command" : `${commands} commands`];
    const one = chats + jobs + commands === 1;
    const words = what.length > 1 ? `${what.slice(0, -1).join(", ")} and ${what.at(-1)}` : what[0]!;
    return { message: `${words[0]!.toUpperCase()}${words.slice(1)} ${one ? "is" : "are"} still running.`, detail: `Quitting 5ilence stops ${one ? "it" : "them"}.${jobs ? " The job goes on by itself the next time 5ilence starts." : ""}` };
  }
  const chatText = chats === 1 ? "1 chat" : `${chats} chats`;
  // One job at a time runs on this PC.
  const job = "A job at work goes on by itself the next time 5ilence starts. One that was cut off before waits there for you instead. Nothing it did is lost.";
  if (!jobs) return { message: `${chatText} ${chats === 1 ? "is" : "are"} still running.`, detail: "Quitting 5ilence stops them." };
  if (!chats) return { message: "An away job is still running.", detail: `Quitting 5ilence stops it. ${job}` };
  return { message: `${chatText} and an away job are still running.`, detail: `Quitting 5ilence stops them. ${job}` };
}

/** `{ closeToTray }` from the renderer (Settings → General); anything else keeps the current value. */
export function trayPrefs(v: unknown, current: boolean): boolean {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  return typeof o.closeToTray === "boolean" ? o.closeToTray : current;
}

/** `{ count, jobs }` from the core's `session.running`; anything else is unknown. */
export function runningCount(v: unknown): Running | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const n = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0;
  return n(o.count) && n(o.jobs) ? { chats: o.count, jobs: o.jobs, ...(n(o.commands) && o.commands ? { commands: o.commands } : {}) } : null;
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
