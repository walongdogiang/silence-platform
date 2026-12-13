import { describe, expect, it } from "vitest";
import { closeAction, crashReload, quitNeedsConfirm, quitPrompt, runningCount, trayPrefs, within } from "./tray";

describe("closeAction", () => {
  it("lets the window close while the app quits", () => {
    expect(closeAction({ quitting: true, closeToTray: true, running: 3 })).toBe("allow");
    expect(closeAction({ quitting: true, closeToTray: false, running: null })).toBe("allow");
  });
  it("hides to the tray when the setting is on", () => {
    expect(closeAction({ quitting: false, closeToTray: true, running: 0 })).toBe("hide");
    expect(closeAction({ quitting: false, closeToTray: true, running: 2 })).toBe("hide");
  });
  it("setting off: closes when nothing runs, asks otherwise", () => {
    expect(closeAction({ quitting: false, closeToTray: false, running: 0 })).toBe("allow");
    expect(closeAction({ quitting: false, closeToTray: false, running: 1 })).toBe("ask");
    expect(closeAction({ quitting: false, closeToTray: false, running: null })).toBe("ask");
  });
});

describe("quit confirm", () => {
  it("asks unless the core says nothing runs", () => {
    expect(quitNeedsConfirm(0)).toBe(false);
    expect(quitNeedsConfirm(1)).toBe(true);
    expect(quitNeedsConfirm(null)).toBe(true);
  });
  it("words the count", () => {
    expect(quitPrompt(1).message).toBe("1 chat is still running.");
    expect(quitPrompt(4).message).toBe("4 chats are still running.");
    expect(quitPrompt(null).message).toBe("Chats may still be running.");
    expect(quitPrompt(2).detail).toMatch(/stops them/);
  });
});

describe("IPC and RPC values", () => {
  it("takes closeToTray only when it is a boolean", () => {
    expect(trayPrefs({ closeToTray: false }, true)).toBe(false);
    expect(trayPrefs({ closeToTray: "no" }, true)).toBe(true);
    expect(trayPrefs(null, false)).toBe(false);
  });
  it("takes a non-negative integer count, else unknown", () => {
    expect(runningCount({ count: 2 })).toBe(2);
    expect(runningCount({ count: 0 })).toBe(0);
    expect(runningCount({ count: -1 })).toBeNull();
    expect(runningCount({ count: 1.5 })).toBeNull();
    expect(runningCount(undefined)).toBeNull();
  });
});

describe("within", () => {
  it("returns the value, or the fallback on timeout or error", async () => {
    expect(await within(Promise.resolve(5), 50, null)).toBe(5);
    expect(await within(Promise.reject(new Error("x")), 50, null)).toBeNull();
    expect(await within(new Promise<number>(() => {}), 10, null)).toBeNull();
  });
});

describe("crashReload", () => {
  it("reloads at most 3 times in 10 minutes", () => {
    let times: number[] = [];
    const results: boolean[] = [];
    for (const t of [0, 1000, 2000, 3000]) {
      const r = crashReload(times, t);
      times = r.times;
      results.push(r.reload);
    }
    expect(results).toEqual([true, true, true, false]);
    expect(crashReload(times, 10 * 60_000 + 1).reload).toBe(true);
  });
});
