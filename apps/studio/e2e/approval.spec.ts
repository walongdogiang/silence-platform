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
