import { expect, test } from "./fixtures";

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
  await win.getByRole("button", { name: "New Agent" }).first().click();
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
