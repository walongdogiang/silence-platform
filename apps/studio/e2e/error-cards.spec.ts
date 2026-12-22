import { expect, test } from "./fixtures";

// T-253: the error card says what happened to which AI and what to do, and its Retry works. The fake Claude
// that is signed out keeps refusing in the process that said it (the old login in memory), so the retry only
// gets an answer when the core starts a new one.
const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

test("signed out: the card names the command, Retry goes on after the sign-in and sends the image again", async ({ studio }) => {
  const { win } = studio;
  await win.locator('input[type="file"]').first().setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from(PNG_1X1, "base64") });
  await expect(win.getByRole("button", { name: /Remove image/i })).toBeVisible();
  await studio.send("signed-out");

  const card = win.getByRole("alert").filter({ hasText: "Claude is not signed in" });
  await expect(card).toBeVisible();
  await expect(card.locator("code")).toHaveText(["claude", "/login"]);
  await expect(card.locator("details")).not.toHaveAttribute("open");
  // The message is back in the box, image included, as after any error.
  await expect(win.getByRole("button", { name: /Remove image/i })).toBeVisible();
  for (const theme of ["dark", "light"]) {
    await win.evaluate((v) => (document.documentElement.dataset.theme = v), theme);
    await win.screenshot({ path: test.info().outputPath(`signed-out-${theme}.png`) });
  }

  await card.getByRole("button", { name: "Retry" }).click();
  await expect(win.getByText("Fake reply: signed in now.")).toBeVisible();
  await expect(win.getByRole("main").locator(".msg-images img")).toHaveCount(2);
  await expect(win.getByRole("button", { name: /Remove image/i })).toHaveCount(0);
});

test("a draft typed while the turn ran does not get the failed turn's image", async ({ studio }) => {
  const { win } = studio;
  const composer = win.getByRole("textbox", { name: /for skills, @ for context/ });
  await win.locator('input[type="file"]').first().setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from(PNG_1X1, "base64") });
  await expect(win.getByRole("button", { name: /Remove image/i })).toBeVisible();
  await studio.send("overloaded");
  await composer.fill("next");
  await expect(win.getByRole("alert").filter({ hasText: "Claude is overloaded" })).toBeVisible();
  await expect(composer).toHaveValue("next");
  await expect(win.getByRole("button", { name: /Remove image/i })).toHaveCount(0);
});

test("too many requests: wait a minute, and Retry is taken at once", async ({ studio }) => {
  const { win } = studio;
  await studio.send("rate-limited");
  const cards = win.getByRole("alert").filter({ hasText: "Claude is getting too many requests" });
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("Wait a minute, then retry.");
  await cards.first().getByRole("button", { name: "Retry" }).click();
  // The fake refuses again: a second card of the same kind, not "a turn is already running".
  await expect(cards).toHaveCount(2);
  await expect(win.getByRole("alert").filter({ hasText: "This turn could not run" })).toHaveCount(0);
});
