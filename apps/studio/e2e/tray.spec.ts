import { expect, launchStudio, test } from "./fixtures";

// T-007: closing the window keeps Studio in the tray, so a running chat goes on; with the setting off,
// closing quits as before.
test("closing the window hides Studio to the tray and the running turn goes on", async ({ studio }) => {
  const { win, app } = studio;
  await studio.send("slow");
  await expect(win.getByText("Running a slow command.")).toBeVisible();

  // The title bar's X does `win.close()`.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()));
  await expect.poll(windows).toEqual([false]);
  // Still hidden and alive a moment later: the core was not stopped.
  await new Promise((r) => setTimeout(r, 2_000));
  await expect.poll(windows).toEqual([false]);

  // Open it again (what the tray icon does): the same turn is still running and can be stopped.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.show());
  const stop = win.getByRole("button", { name: "Stop" });
  await expect(stop).toBeVisible();
  await stop.click();
  await expect(stop).toBeHidden({ timeout: 5_000 });
  await studio.send("after tray");
  await expect(win.getByText("Fake reply: after tray")).toBeVisible();
});

test("with the tray setting off, closing the window quits when no chat runs", async ({ studio }) => {
  const { win, app } = studio;
  await win.evaluate(() => {
    localStorage.setItem("silence.prefs.v1", JSON.stringify({ closeToTray: false }));
  });
  await win.reload();
  // The reloaded page pushes the setting to main; ask main (through the same bridge) until it has it.
  type Bridge = { silence: { trayPrefs: (p: { closeToTray?: boolean }) => Promise<boolean> } };
  await expect.poll(() => win.evaluate(() => (window as unknown as Bridge).silence.trayPrefs({}))).toBe(false);
  const closed = app.waitForEvent("close");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  await closed;
});

// T-349: started by Windows, the window waits in the tray, and nothing the Studio starts inherits that.
test("started at sign-in, the window stays hidden until it is opened", async () => {
  const studio = await launchStudio({ fakeAi: true, env: { SILENCE_START_HIDDEN: "1" } });
  try {
    const visible = () => studio.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible());
    expect(await visible()).toBe(false);
    expect(await studio.app.evaluate(() => process.env.SILENCE_START_HIDDEN)).toBeUndefined();
    await studio.app.evaluate(({ app }) => void app.emit("second-instance"));
    await expect.poll(visible).toBe(true);
    // A test Studio never writes the user's start-up entries.
    type Bridge = { silence: { startup: (on?: boolean) => Promise<{ on: boolean } | null> } };
    expect(await studio.win.evaluate(() => (window as unknown as Bridge).silence.startup(true))).toBeNull();
  } finally {
    await studio.dispose();
  }
});
