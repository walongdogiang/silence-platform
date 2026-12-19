import { expect, test } from "./fixtures";

// T-226: the AI reads the folder of its own chat (`chat.jsonl`) without a card, writing into it is refused
// without a card, and another chat's folder still asks. The fake's "chat-file" script does the three calls in
// that order, so the only card that ever shows is the third one.
test("the AI reads its own chat folder without a card; another chat's folder asks", async ({ studio }) => {
  const { win } = studio;
  await studio.send("chat-file");
  // The button also names its key (`Deny Esc`); "Deny with a note" is another button.
  const deny = win.getByRole("button", { name: /^Deny( Esc)?$/ });
  await expect(deny).toBeVisible();
  await expect(deny).toHaveCount(1);
  // The card is for the other chat's file, not for this chat's own.
  await expect(win.getByText("other-chat", { exact: false }).first()).toBeVisible();
  await deny.click();
  await expect(win.getByText("Fake reply: own chat read, writing it refused, another chat refused.", { exact: true })).toBeVisible();
  await expect(deny).toHaveCount(0);
});
