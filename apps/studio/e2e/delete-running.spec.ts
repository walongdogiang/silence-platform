import { expect, openNewChat, test } from "./fixtures";

// T-192: deleting a chat in the middle of a turn must not leave its "running" state behind.
// Seen from outside: Studio keeps the computer awake while any chat runs (Settings → Notifications),
// so the awake request must end once the deleted chat is gone for good.
test("deleting a running chat says so and ends its run at once; Undo brings back the chat, not the turn", async ({ studio }, info) => {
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
  const dialog = win.getByRole("alertdialog", { name: "Delete chat?" });
  await expect(dialog).toContainText("It is still running.");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await win.screenshot({ path: info.outputPath("delete.png") });
  await win.locator(".delete-chat-confirm").click();

  // The AI stops at once, while the chat can still come back (T-351.5).
  const toast = win.locator(".undo-toast");
  await toast.hover(); // holds its countdown
  await expect.poll(awake, { timeout: 15_000 }).toBe(0);
  await expect(toast).toBeVisible();
  // The blank chat that takes its place comes a moment later, and to the front.
  await expect(win.getByRole("main").getByRole("tab", { name: "New chat" })).toBeVisible();

  // Undo: the chat is back with the turn ended, and goes on.
  await toast.getByRole("button", { name: /Undo/ }).click();
  await expect(win.getByText("Running a slow command.")).toBeVisible();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await win.getByRole("textbox", { name: /for skills, @ for context/ }).fill("hello again");
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect(win.getByText("Fake reply: hello again")).toBeVisible({ timeout: 20_000 });
  await expect.poll(awake).toBe(0);
});
