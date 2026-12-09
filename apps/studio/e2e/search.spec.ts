import { expect, test } from "./fixtures";

// T-180: the history's Search box also finds words in the chats' messages (core `session.search`);
// clicking a hit opens that chat and scrolls to the message.
test("search finds a word in another chat's messages and opens that chat at it", async ({ studio }) => {
  const { win } = studio;
  await studio.send("tell me about the pineapple orchard");
  await expect(win.getByText("Fake reply: tell me about the pineapple orchard")).toBeVisible();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();

  // A second chat becomes the open one.
  await win.getByRole("button", { name: "New Agent" }).first().click();
  await expect(win.getByRole("main").getByRole("tab")).toHaveCount(2);
  await expect(win.getByText("How do you want to start?")).toBeVisible();
  await expect(async () => {
    await studio.send("something else entirely");
    await expect(win.getByRole("main").getByText("something else entirely", { exact: true })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(win.getByText("Fake reply: something else entirely")).toBeVisible();
  await expect(win.getByText("Fake reply: tell me about the pineapple orchard")).toHaveCount(0);

  // Accents and case do not matter; the title list does not match, the messages do.
  await win.getByPlaceholder("Search").fill("PINEÁPPLE");
  const hits = win.locator(".history-hit");
  await expect(win.getByText(/^Messages \(\d+\)$/)).toBeVisible();
  await expect(hits).toHaveCount(2); // the user's message and the fake AI's reply
  await expect(hits.locator("mark").first()).toHaveText("pineapple");
  await expect(hits.filter({ hasText: "AI" }).first()).toContainText("Fake reply: tell me about the");

  await hits.filter({ hasText: "Fake reply" }).first().click();
  const reply = win.getByRole("main").getByText("Fake reply: tell me about the pineapple orchard");
  await expect(reply).toBeVisible();
  await expect(reply).toBeInViewport();
  await expect(win.locator(".msg-turn.search-hit")).toHaveCount(1);

  await win.getByPlaceholder("Search").fill("zzqx nothing");
  await expect(win.getByText("No messages match")).toBeVisible();
});
