import { expect, test } from "./fixtures";

// T-171: the option Claude recommends ("(Recommended)" label suffix) shows a badge on the question
// card, is listed first, is not preselected, and Send does not answer until the user picks (the fake's
// "question" script): it says "Pick an answer first" and moves focus to the options instead.
test("question card: recommended badge, nothing preselected, the user's pick is sent", async ({ studio }) => {
  const { win } = studio;
  await studio.send("question");
  const card = win.getByRole("dialog", { name: "Claude is asking you" });
  await expect(card).toBeVisible();

  const blue = card.getByRole("radio", { name: /Blue/ });
  const red = card.getByRole("radio", { name: /Red/ });
  await expect(blue).toContainText("Recommended");
  await expect(blue).not.toContainText("(Recommended)");
  await expect(red).not.toContainText("Recommended");
  await expect(card.getByRole("radio")).toHaveText([/^Blue/, /^Red/]);
  await expect(blue).toHaveAttribute("aria-checked", "false");
  await expect(red).toHaveAttribute("aria-checked", "false");
  const send = card.getByRole("button", { name: /Send/ });
  await expect(send).toBeDisabled();

  // Enter with nothing picked does not answer for the user: it asks for a pick and focuses the options.
  await card.press("Enter");
  await expect(card).toBeVisible();
  await expect(card.getByRole("status")).toHaveText("Pick an answer first");
  await expect(blue).toBeFocused();
  if (process.env.SILENCE_E2E_SHOT) await card.screenshot({ path: process.env.SILENCE_E2E_SHOT });

  await red.click();
  await expect(red).toHaveAttribute("aria-checked", "true");
  await expect(send).toBeEnabled();
  await expect(card.getByRole("status")).toHaveCount(0);
  await send.click();
  await expect(win.getByText("Fake reply: you picked Red.", { exact: true })).toBeVisible();
});
