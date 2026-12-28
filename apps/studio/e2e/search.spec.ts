import { blankChat, expect, test, newChatButton, searchBox } from "./fixtures";

// T-180, T-372.15: Search also finds words in the chats' messages (core `session.search`);
// clicking a hit opens that chat and scrolls to the message.
test("search finds a word in another chat's messages and opens that chat at it", async ({ studio }) => {
  const { win } = studio;
  await studio.send("tell me about the pineapple orchard");
  await expect(win.getByText("Fake reply: tell me about the pineapple orchard")).toBeVisible();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();

  // A second chat becomes the open one.
  await newChatButton(win).click();
  await expect(blankChat(win)).toBeVisible();
  await expect(async () => {
    await studio.send("something else entirely");
    await expect(win.getByRole("main").getByText("something else entirely", { exact: true })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(win.getByText("Fake reply: something else entirely")).toBeVisible();
  await expect(win.getByText("Fake reply: tell me about the pineapple orchard")).toHaveCount(0);

  // Accents and case do not matter; no title matches, the messages do.
  await win.locator("aside.history-panel").getByRole("button", { name: "Search", exact: true }).click();
  await win.keyboard.type("PINEÁPPLE");
  const hits = searchBox(win).getByRole("group", { name: "In messages" }).getByRole("option");
  await expect(hits).toHaveCount(2); // the user's message and the fake AI's reply
  await expect(hits.locator("mark").first()).toHaveText("pineapple");
  await expect(hits.filter({ hasText: "AI" }).first()).toContainText("Fake reply: tell me about the");

  await hits.filter({ hasText: "Fake reply" }).first().click();
  const reply = win.getByRole("main").getByText("Fake reply: tell me about the pineapple orchard");
  await expect(reply).toBeVisible();
  await expect(reply).toBeInViewport();
  await expect(win.locator(".msg-turn.search-hit")).toHaveCount(1);

  await win.keyboard.press("Control+K");
  await win.keyboard.type("zzqx nothing");
  await expect(searchBox(win).getByText("Nothing matches")).toBeVisible();
});
