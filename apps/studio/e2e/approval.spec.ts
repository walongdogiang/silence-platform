import { writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "./fixtures";

// A command that needs approval shows the card; Deny and Allow each end the turn with the matching reply.
// Relies on the default policy asking before `npm install` in Auto mode (the fake's "ask" script); if
// that rule changes, the core test packages/core/src/testing/fakeClaude.test.ts fails first.
test("approval card: Deny, then Allow", async ({ studio }) => {
  const { win } = studio;
  await studio.send("ask");
  await win.getByRole("button", { name: "Deny", exact: true }).click();
  await expect(win.getByText("Fake reply: not installed.", { exact: true })).toBeVisible();

  await studio.send("ask");
  await win.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(win.getByText("Fake reply: installed.", { exact: true })).toBeVisible();
});

// T-297: a rule that asks is named on the card, and "Always allow" is not offered, since the rule would ask again. The rule sits
// in the user's own file: the chat moves to a worktree before it asks, where a file only written into the repo folder is not.
test("approval card asked by a rule: names the rule, no Always allow", async ({ studio }) => {
  const { win, env } = studio;
  writeFileSync(path.join(env.SILENCE_HOME!, "permissions.yaml"), 'ask:\n  - "Bash(npm install:*)"\n');
  await studio.send("ask");
  const card = win.getByRole("alertdialog", { name: "Needs your approval" });
  await expect(card).toContainText("The rule Bash(npm install:*) in 5ilence's permissions.yaml asks every time.");
  await expect(card.getByRole("button", { name: "Choose how long to allow" })).toHaveCount(0);
  await card.getByRole("button", { name: /^Allow/ }).click();
  await expect(win.getByText("Fake reply: installed.", { exact: true })).toBeVisible();
});
