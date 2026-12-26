import { expect, test } from "./fixtures";

const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

// T-155: the core process dies in the middle of a turn. The turn ends with an error, the core banner
// says the core is restarting, the core comes back by itself and the same chat answers the next message.
test("a core that dies mid-turn ends the turn, restarts, and the chat goes on", async ({ studio }) => {
  // Two turns (each with git undo snapshots, T-159) plus a core restart: past 60 s on a busy machine.
  test.setTimeout(120_000);
  const { app, win } = studio;
  await win.locator('input[type="file"]').first().setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from(PNG_1X1, "base64") });
  const picture = win.getByRole("button", { name: /Remove image/i });
  await expect(picture).toBeVisible();
  await studio.send("slow");
  await expect(win.getByText("Running a slow command.")).toBeVisible();

  const killed = await app.evaluate(({ app: electronApp }) => {
    const core = electronApp.getAppMetrics().find((m) => m.type === "Utility" && (m.serviceName === "5ilence core" || m.name === "5ilence core"));
    if (!core) return false;
    process.kill(core.pid);
    return true;
  });
  expect(killed).toBe(true);

  await expect(win.getByText(/The core stopped unexpectedly/)).toBeVisible();
  // The error card's body (its "Technical details" holds the same text).
  await expect(win.locator(".msg-error-body", { hasText: "The core stopped during this turn." })).toBeVisible();
  await expect(win.getByRole("button", { name: "Stop" })).toBeHidden();
  // Back by itself: the banner goes away.
  await expect(win.locator(".core-banner")).toHaveCount(0, { timeout: 30_000 });
  // One way to go on (T-359): the message that was given back leaves the box, or it would be sent twice.
  await expect(win.getByRole("button", { name: "Continue", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(win.locator("textarea").first()).toHaveValue("");
  await expect(picture).toHaveCount(0);

  // The new core reopens the chat and the AI answers. The lost "slow" turn may reach the fake as context
  // too, and then it runs its slow script again: either answer comes from the new core.
  await studio.send("after crash");
  await expect(win.getByRole("button", { name: "Continue", exact: true })).toHaveCount(0);
  await expect(win.getByText("Fake reply: after crash").or(win.getByText("Running a slow command.").nth(1))).toBeVisible({ timeout: 30_000 });
});
