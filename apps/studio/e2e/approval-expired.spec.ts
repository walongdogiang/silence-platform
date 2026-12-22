import { expect, test } from "./fixtures";

// T-107: the AI's CLI dies while its approval card waits (the fake's "cli-crash" script, 3 s after asking).
// The card goes away by itself and the log says why; nothing ran.
// T-268: Retry then runs in a new process, so the same question comes up again instead of a turn that never ends.
test("approval card expires when the AI stops before an answer, and Retry asks again", async ({ studio }) => {
  const { win } = studio;
  await studio.send("cli-crash");
  const deny = win.getByRole("button", { name: "Deny", exact: true });
  await expect(deny).toBeVisible();
  await expect(win.getByText("Approval expired: the AI stopped before you answered. Not run: npm install left-pad", { exact: true })).toBeVisible();
  await expect(deny).toBeHidden();
  await win.getByRole("alert").getByRole("button", { name: "Retry" }).click();
  await expect(deny).toBeVisible();
});
