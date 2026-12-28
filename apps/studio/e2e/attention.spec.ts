import { blankChat, expect, test, newChatButton } from "./fixtures";

// T-177, T-372.5: a chat asking a question in the background is counted over the chat list and shows on the card of its row
// (with the question); a click on the count opens it on its question card.
test("a background chat's question is counted, shown and one click away", async ({ studio }) => {
  const { win } = studio;
  await studio.send("question");
  const card = win.getByRole("dialog", { name: "Claude is asking you" });
  await expect(card).toBeVisible();
  const chip = win.getByRole("button", { name: "1 waiting" });
  await expect(chip).toBeVisible();

  // Open a second chat: the first one keeps waiting in the background.
  await newChatButton(win).click();
  await expect(blankChat(win)).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(chip).toBeVisible();
  // The question is on the chat's card (T-372.3).
  await win.locator(".history-list .history-open").first().hover();
  await expect(win.locator(".chat-card")).toContainText("Which color?");

  await chip.click();
  await expect(card).toBeVisible();

  // Answering ends the wait: the count goes away once the turn is over.
  await card.getByRole("radio", { name: /Red/ }).click();
  await card.getByRole("button", { name: /Send/ }).click();
  await expect(win.getByText("Fake reply: you picked Red.", { exact: true })).toBeVisible();
  await expect(chip).toHaveCount(0);
  await expect(win.locator(".history-list").getByRole("img")).toHaveCount(0);
});

// T-329: the marks of the phone app. A question is a bubble with "?", an approval a circle with "!", in the
// conversation. The list of chats has a dot per chat instead (T-372.2), whose name says which of the two it is.
test("waiting marks: ? for a question, ! for an approval", async ({ studio }, info) => {
  const { win } = studio;
  const [ask, approve] = ["svg.wait-mark.lucide-message-circle-question", "svg.wait-mark.lucide-circle-alert"];
  const looks = async (name: string) => {
    const was = await win.evaluate(() => document.documentElement.dataset.theme);
    for (const theme of ["dark", "light"]) {
      await win.evaluate((t) => void (document.documentElement.dataset.theme = t), theme);
      await win.screenshot({ path: info.outputPath(`${name}-${theme}.png`), animations: "disabled" });
    }
    await win.evaluate((t) => void (document.documentElement.dataset.theme = t), was);
  };

  await studio.send("question");
  await expect(win.getByRole("dialog", { name: "Claude is asking you" })).toBeVisible();
  await expect(win.locator(".msg-pulse")).toContainText("Waiting for your answer");
  await expect(win.locator(".msg-pulse").locator(ask)).toHaveCount(1);
  await looks("question");

  await newChatButton(win).click();
  await expect(win.getByText("How do you want to start?")).toBeVisible();
  await expect(async () => {
    await studio.send("ask");
    await expect(win.locator(".msg-pulse")).toBeVisible({ timeout: 3_000 });
  }).toPass();
  await expect(win.getByRole("button", { name: "Allow", exact: true })).toBeVisible();
  await expect(win.getByRole("button", { name: "2 waiting" })).toBeVisible();
  await expect(win.locator(".msg-pulse")).toContainText("Waiting for approval");
  await expect(win.locator(".msg-pulse").locator(approve)).toHaveCount(1);
  await expect(win.locator(".history-list").getByRole("img", { name: "Waiting for your answer" })).toHaveCount(1);
  await expect(win.locator(".history-list").getByRole("img", { name: "Waiting for your approval" })).toHaveCount(1);

  await looks("both");
});

// T-372.2: one dot per chat. A chat that ended while another one was open is green until it is opened.
test("the dot of a chat: grey while it runs, green when it is done, gone once it was opened", async ({ studio }) => {
  const { win } = studio;
  await studio.send("later");
  const list = win.locator(".history-list");
  await expect(list.getByRole("img", { name: "Running" })).toHaveCount(1);
  await newChatButton(win).click();
  await expect(blankChat(win)).toBeVisible();
  const done = list.getByRole("img", { name: "Done, not opened yet" });
  await expect(done).toHaveCount(1);
  await expect(list.getByRole("img")).toHaveCount(1);
  expect(await done.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(62, 230, 92)");
  await list.locator(".history-open").first().click();
  await expect(win.getByText("Fake reply after a pause.")).toBeVisible();
  await expect(list.getByRole("img")).toHaveCount(0);
});
