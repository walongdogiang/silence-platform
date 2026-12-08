import { expect, test } from "./fixtures";

// T-107: the AI's CLI dies while its approval card waits (the fake's "cli-crash" script, 3 s after asking).
// The card goes away by itself and the log says why; nothing ran.
test("approval card expires when the AI stops before an answer", async ({ studio }) => {
  const { win } = studio;
  await studio.send("cli-crash");
  const deny = win.getByRole("button", { name: "Deny", exact: true });
  await expect(deny).toBeVisible();
  await expect(win.getByText("Approval expired: the AI stopped before you answered. Not run: npm install left-pad", { exact: true })).toBeVisible();
  await expect(deny).toBeHidden();
});
