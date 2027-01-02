import { expect, test } from "./fixtures";

// T-253: the error card says what happened to which AI and what to do, and its Retry works. The fake Claude
// that is signed out keeps refusing in the process that said it (the old login in memory), so the retry only
// gets an answer when the core starts a new one.
const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

test("signed out: the card offers Sign in, Retry goes on after the sign-in and sends the image again", async ({ studio }) => {
  const { win } = studio;
  await win.locator('input[type="file"]').first().setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from(PNG_1X1, "base64") });
  await expect(win.getByRole("button", { name: /Remove image/i })).toBeVisible();
  await studio.send("signed-out");

  const card = win.getByRole("alert").filter({ hasText: "Claude is not signed in" });
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: "Sign in" })).toBeVisible();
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

// T-305: the real Claude Code ends such a turn as a success whose answer is its error line.
test("no connection, overloaded, refused: a card with the reason and Retry, not an answer", async ({ studio }) => {
  const { win } = studio;
  const cases = [
    { send: "no-network", title: "No connection to Claude", body: "5ilence could not reach Claude. Your internet connection may be down.", hint: "Check your connection, then retry.", raw: "ECONNRESET" },
    { send: "overloaded", title: "Claude is overloaded", body: "The servers behind Claude are too busy to answer right now.", hint: "Wait a minute, then retry.", raw: "529 Overloaded" },
    // T-307: any other error of the API.
    { send: "bad-request", title: "Claude returned an error", body: "messages: something is wrong", hint: "If it looks temporary, try again.", raw: "API Error: 400" },
  ];
  for (const c of cases) {
    await studio.send(c.send);
    const cards = win.getByRole("alert").filter({ hasText: c.title });
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText(c.body);
    await expect(cards).toContainText(c.hint);
    // Claude Code's own line is there for who wants it, and nowhere else.
    await expect(win.getByRole("main").getByText(c.raw)).toHaveCount(1);
    await expect(cards.locator("details")).not.toHaveAttribute("open");
    await expect(cards.locator("details")).toContainText(c.raw);
    for (const theme of ["dark", "light"]) {
      await win.evaluate((v) => (document.documentElement.dataset.theme = v), theme);
      await win.screenshot({ path: test.info().outputPath(`${c.send}-${theme}.png`) });
    }
    // Taken at once: a second card of the same kind, not "a turn is already running".
    await cards.getByRole("button", { name: "Retry" }).click();
    await expect(cards).toHaveCount(2);
    await expect(win.getByRole("alert").filter({ hasText: "This turn could not run" })).toHaveCount(0);
  }
});

// T-306: Claude Code tries again for some minutes before it gives up.
test("while Claude tries again the chat says so; an answer, Stop and a reload end that", async ({ studio }) => {
  const { win } = studio;
  const main = win.getByRole("main");
  const pulse = main.locator(".msg-pulse");
  const shot = async (name: string) => {
    for (const theme of ["dark", "light"]) {
      await win.evaluate((v) => (document.documentElement.dataset.theme = v), theme);
      await win.screenshot({ path: test.info().outputPath(`${name}-${theme}.png`) });
    }
  };
  await studio.send("retry-busy");
  await expect(pulse).toContainText("The AI is overloaded. Trying again (attempt 1)");
  await expect(pulse).toContainText("The AI is overloaded. Trying again (attempt 3)");
  await shot("retry-busy");
  await expect(main.getByText("Fake reply: back again.")).toBeVisible();
  await expect(main.getByText("Trying again")).toHaveCount(0);
  await expect(win.getByRole("alert")).toHaveCount(0);

  await studio.send("retry-net");
  await expect(pulse).toContainText("No connection. Trying again (attempt 3)");
  await shot("retry-net");
  // The page comes back in the middle of it: the turn still runs, and no old line is left once it is over.
  await win.reload();
  await expect(pulse).toBeVisible();
  await win.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(pulse).toHaveCount(0);
  await expect(main.getByText("Trying again")).toHaveCount(0);
  await expect(win.getByRole("alert")).toHaveCount(0);

  // Stop right from the line.
  await studio.send("retry-net");
  await expect(pulse).toContainText("Trying again (attempt 3)");
  await win.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(pulse).toHaveCount(0);
  await expect(main.getByText("Trying again")).toHaveCount(0);
});
