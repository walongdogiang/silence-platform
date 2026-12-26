import { expect, test, newChatButton } from "./fixtures";

// T-177: a chat asking a question in the background shows in the titlebar chip and in the history
// row (with the question), and the chip's list opens that chat on its question card.
test("attention chip: a background chat's question is counted, shown and one click away", async ({ studio }) => {
  const { win } = studio;
  await studio.send("question");
  const card = win.getByRole("dialog", { name: "Claude is asking you" });
  await expect(card).toBeVisible();
  const chip = win.getByRole("button", { name: /^Chats that need you:/ });
  await expect(chip).toHaveText("1 waiting");

  // Open a second chat: the first one keeps waiting in the background.
  await newChatButton(win).click();
  await expect(win.getByRole("main").getByRole("tab")).toHaveCount(2);
  await expect(card).toHaveCount(0);
  await expect(chip).toHaveText("1 waiting");
  const reason = win.locator(".history-list .history-reason");
  await expect(reason).toHaveCount(1);
  await expect(reason).toHaveText("Which color?");

  await chip.click();
  const menu = win.getByRole("menu", { name: "Chats that need you" });
  await expect(menu).toBeVisible();
  const row = menu.getByRole("menuitem").filter({ hasText: "Which color?" });
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(menu).toHaveCount(0);
  await expect(card).toBeVisible();

  // Answering ends the wait: the chip goes away once the turn is over.
  await card.getByRole("radio", { name: /Red/ }).click();
  await card.getByRole("button", { name: /Send/ }).click();
  await expect(win.getByText("Fake reply: you picked Red.", { exact: true })).toBeVisible();
  await expect(chip).toHaveCount(0);
  await expect(reason).toHaveCount(0);
});

// T-329: the marks of the phone app. A question is a bubble with "?", an approval a circle with "!", wherever the chat is shown.
test("waiting marks: ? for a question, ! for an approval, one ! for both together", async ({ studio }, info) => {
  const { win } = studio;
  const chip = win.locator(".attention-part.waiting");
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
  await expect(chip.locator(ask)).toHaveCount(1);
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
  await expect(chip).toHaveText("2 waiting");
  await expect(chip.locator(approve)).toHaveCount(1);
  await expect(win.locator(".msg-pulse")).toContainText("Waiting for approval");
  await expect(win.locator(".msg-pulse").locator(approve)).toHaveCount(1);
  await expect(win.locator(".history-list").locator(ask)).toHaveCount(1);
  await expect(win.locator(".history-list").locator(approve)).toHaveCount(1);

  await win.getByRole("button", { name: /^Chats that need you:/ }).click();
  const menu = win.getByRole("menu", { name: "Chats that need you" });
  await expect(menu.locator(ask)).toHaveCount(1);
  await expect(menu.locator(approve)).toHaveCount(1);
  await looks("both");
});
