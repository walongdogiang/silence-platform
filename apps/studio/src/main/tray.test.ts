import { describe, expect, it } from "vitest";
import { closeAction, crashReload, quitNeedsConfirm, quitPrompt, runningCount, trayPrefs, within } from "./tray";

describe("closeAction", () => {
  it("lets the window close while the app quits", () => {
    expect(closeAction({ quitting: true, closeToTray: true, running: { chats: 3, jobs: 0 } })).toBe("allow");
    expect(closeAction({ quitting: true, closeToTray: false, running: null })).toBe("allow");
  });
  it("hides to the tray when the setting is on", () => {
    expect(closeAction({ quitting: false, closeToTray: true, running: { chats: 0, jobs: 0 } })).toBe("hide");
    expect(closeAction({ quitting: false, closeToTray: true, running: { chats: 2, jobs: 0 } })).toBe("hide");
  });
  it("setting off: closes when nothing runs, asks otherwise", () => {
    expect(closeAction({ quitting: false, closeToTray: false, running: { chats: 0, jobs: 0 } })).toBe("allow");
    expect(closeAction({ quitting: false, closeToTray: false, running: { chats: 1, jobs: 0 } })).toBe("ask");
    expect(closeAction({ quitting: false, closeToTray: false, running: { chats: 0, jobs: 1 } })).toBe("ask");
    expect(closeAction({ quitting: false, closeToTray: false, running: null })).toBe("ask");
  });
});

describe("quit confirm", () => {
  it("asks unless the core says nothing runs", () => {
    expect(quitNeedsConfirm({ chats: 0, jobs: 0 })).toBe(false);
    expect(quitNeedsConfirm({ chats: 1, jobs: 0 })).toBe(true);
    expect(quitNeedsConfirm({ chats: 0, jobs: 1 })).toBe(true);
    expect(quitNeedsConfirm(null)).toBe(true);
  });
  it("words the count", () => {
    expect(quitPrompt({ chats: 1, jobs: 0 }).message).toBe("1 chat is still running.");
    expect(quitPrompt({ chats: 4, jobs: 0 }).message).toBe("4 chats are still running.");
    expect(quitPrompt(null).message).toBe("Chats or an away job may still be running.");
    expect(quitPrompt({ chats: 2, jobs: 0 }).detail).toBe("Quitting 5ilence stops them.");
  });
  it("calls an away job by its name, and says what becomes of it (T-280.9)", () => {
    expect(quitPrompt({ chats: 0, jobs: 1 }).message).toBe("An away job is still running.");
    expect(quitPrompt({ chats: 1, jobs: 1 }).message).toBe("1 chat and an away job are still running.");
    for (const chats of [0, 2]) expect(quitPrompt({ chats, jobs: 1 }).detail).toContain("goes on by itself the next time 5ilence starts");
  });
});

describe("IPC and RPC values", () => {
  it("takes closeToTray only when it is a boolean", () => {
    expect(trayPrefs({ closeToTray: false }, true)).toBe(false);
    expect(trayPrefs({ closeToTray: "no" }, true)).toBe(true);
    expect(trayPrefs(null, false)).toBe(false);
  });
  it("takes a non-negative integer count, else unknown", () => {
    expect(runningCount({ count: 2, jobs: 1 })).toEqual({ chats: 2, jobs: 1 });
    expect(runningCount({ count: 0, jobs: 0 })).toEqual({ chats: 0, jobs: 0 });
    expect(runningCount({ count: 2 })).toBeNull();
    expect(runningCount({ count: -1, jobs: 0 })).toBeNull();
    expect(runningCount({ count: 0, jobs: 1.5 })).toBeNull();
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

describe("commands run from a card (T-394)", () => {
  it("count before a quit", () => {
    expect(runningCount({ count: 0, jobs: 0, commands: 2 })).toEqual({ chats: 0, jobs: 0, commands: 2 });
    expect(quitNeedsConfirm({ chats: 0, jobs: 0, commands: 1 })).toBe(true);
    expect(quitPrompt({ chats: 0, jobs: 0, commands: 1 })).toEqual({ message: "1 command is still running.", detail: "Quitting 5ilence stops it." });
    expect(quitPrompt({ chats: 1, jobs: 0, commands: 2 }).message).toBe("1 chat and 2 commands are still running.");
    expect(quitPrompt({ chats: 1, jobs: 1, commands: 1 }).message).toBe("1 chat, an away job and 1 command are still running.");
  });
});
