// Buttons under the last answer (T-390): the fake offers three replies with the core's own tool, and a click answers with the words on it.
import { readdirSync } from "node:fs";
import path from "node:path";
import type { Locator, TestInfo } from "@playwright/test";
import { expect, openNewChat, test } from "./fixtures";
import { camera, faintTexts, openPhone, refused, rpc, withPhoneStudio } from "./phoneApp";

const WORDS = ["Refuse it, keep the cart", "Drop the code", "Show me first what both would look like in the checkout"];
const TURN = { timeout: 90_000 };
const PORT = 47703;

test("Studio: one click answers with the words on the button; the draft, a reload and a stale click change nothing", async ({ studio }, info: TestInfo) => {
  test.setTimeout(240_000);
  const { win, app } = studio;
  const row = win.getByRole("group", { name: "Quick replies" });
  const box = win.locator(".composer textarea");
  const bubbles = (text: string): Locator => win.locator(".msg-user", { hasText: text });
  const pictures = async (name: string) => {
    for (const theme of ["dark", "light"]) {
      await win.evaluate((v) => (document.documentElement.dataset.theme = v), theme);
      await win.screenshot({ path: info.outputPath(`${name}-${theme}.png`), animations: "disabled" });
    }
    await win.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  };

  await studio.send("offer-replies");
  await expect(row.getByRole("button")).toHaveText(WORDS, TURN);
  await expect(win.getByText("The cart is fixed.", { exact: true })).toBeVisible(); // a paragraph of its own
  await expect(row).toBeInViewport({ ratio: 1 });
  for (const b of await row.getByRole("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(27.9);
  await pictures("studio");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(700, 720));
  await pictures("studio-narrow");
  expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1280, 800));

  await win.reload();
  await expect(row.getByRole("button")).toHaveText(WORDS, TURN);
  await box.fill("half a thought");
  await row.getByRole("button", { name: WORDS[1] }).focus();
  await win.keyboard.press("Enter");
  await expect(row).toHaveCount(0);
  await expect(win.getByText(`Fake reply: ${WORDS[1]}`, { exact: true })).toBeVisible(TURN);
  await expect(bubbles(WORDS[1]!)).toHaveCount(1);
  await expect(box).toHaveValue("half a thought");
  await expect(box).toBeFocused();

  // The chat moved on without this page: the click is refused and leaves no message, here or in the box.
  await box.fill("offer-replies");
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect(row).toBeVisible(TURN);
  await box.fill("half a thought");
  const [session_id] = readdirSync(path.join(studio.dataDir, "chats"));
  await rpc(win, "session.rewind", { session_id, keep_user_turns: 0, code: false });
  await row.getByRole("button", { name: WORDS[0] }).click();
  await expect(win.getByText("That reply was not sent: the chat has moved on since.")).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(bubbles(WORDS[0]!)).toHaveCount(0);
  await expect(box).toHaveValue("half a thought");
});

test("phone: one tap answers, a tap the core refuses leaves no message, and nothing is offered while messages are off", async ({}, info) => {
  test.setTimeout(300_000);
  await withPhoneStudio(PORT, async (studio) => {
    const { win, repo } = studio;
    await openNewChat(win);
    await studio.send("offer-replies");
    await expect(win.getByRole("group", { name: "Quick replies" })).toBeVisible(TURN);
    await rpc(win, "phone.set", { allow: repo });
    const { page, answers, calls } = await openPhone(studio, PORT);
    const shot = camera(page, info);
    const row = page.getByRole("group", { name: "Quick replies" });
    const box = page.getByPlaceholder("Message");
    await page.locator(".line .go").first().click();
    await expect(row.getByRole("button")).toHaveText(WORDS, TURN);
    for (const b of await row.getByRole("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(43.9);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    for (const look of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: look });
      await shot(`phone-${look}`);
      expect(await faintTexts(page)).toEqual([]);
    }

    await box.fill("half a thought");
    answers["session.prompt"] = () => refused("reply_over");
    await row.getByRole("button", { name: WORDS[0] }).click();
    await expect(page.getByText("That reply was not sent: the chat has moved on since.")).toBeVisible();
    await expect(page.locator(".bubble", { hasText: WORDS[0] })).toHaveCount(0);
    await expect(box).toHaveValue("half a thought");
    delete answers["session.prompt"];

    await rpc(win, "phone.set", { chats: false });
    await expect(row).toHaveCount(0);
    await rpc(win, "phone.set", { chats: true });

    await row.getByRole("button", { name: WORDS[1] }).click();
    await expect(page.getByText(`Fake reply: ${WORDS[1]}`)).toBeVisible(TURN);
    await expect(page.locator(".bubble", { hasText: WORDS[1] })).toHaveCount(1);
    await expect(row).toHaveCount(0);
    await expect(box).toHaveValue("half a thought");
    expect(calls.filter((c) => c.method === "session.prompt").at(-1)!.params).toMatchObject({ text: WORDS[1], reply_to: expect.any(String) });
    // Studio follows: its buttons are gone as well.
    await expect(win.getByText(`Fake reply: ${WORDS[1]}`, { exact: true })).toBeVisible(TURN);
    await expect(win.getByRole("group", { name: "Quick replies" })).toHaveCount(0);
  });
});
