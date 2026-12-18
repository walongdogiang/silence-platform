import { expect, openNewChat, test } from "./fixtures";

// T-192: deleting a chat in the middle of a turn must not leave its "running" state behind.
// Seen from outside: Studio keeps the computer awake while any chat runs (Settings → Notifications),
// so the awake request must end once the deleted chat is gone for good.
test("deleting a running chat ends its run: the keep-awake request is released", async ({ studio }) => {
  const { win, app } = studio;
  // Count the keep-awake requests the main process holds.
  await app.evaluate(({ powerSaveBlocker }) => {
    const g = globalThis as unknown as { __awake: number };
    g.__awake = 0;
    const start = powerSaveBlocker.start.bind(powerSaveBlocker);
    const stop = powerSaveBlocker.stop.bind(powerSaveBlocker);
    powerSaveBlocker.start = (type) => {
      g.__awake++;
      return start(type);
    };
    powerSaveBlocker.stop = (id) => {
      if (powerSaveBlocker.isStarted(id)) g.__awake--;
      return stop(id);
    };
  });
  const awake = () => app.evaluate(() => (globalThis as unknown as { __awake: number }).__awake);

  // Turn the preference on, then reload so the app picks it up (the chat list survives a reload).
  await win.evaluate(() => {
    localStorage.setItem("silence.prefs.v1", JSON.stringify({ keepAwake: true }));
  });
  await win.reload();
  const composer = await openNewChat(win);
  await composer.fill("slow");
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect.poll(awake).toBe(1);

  const agents = win.getByRole("complementary").filter({ has: win.getByRole("button", { name: "Hide chat history" }) });
  await agents.getByText("Slow", { exact: true }).first().hover();
  await agents.getByRole("button", { name: "More actions" }).first().click();
  await win.getByRole("menuitem", { name: /^Delete/ }).click();
  await win.locator(".delete-chat-confirm").click();

  // Closing the undo toast deletes the chat for good in the core; the run must end with it.
  await win.locator(".undo-toast").getByRole("button", { name: "Close" }).click();
  await expect.poll(awake, { timeout: 15_000 }).toBe(0);
});
