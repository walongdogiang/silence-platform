import { expect, test } from "./fixtures";

// T-213: the page reloads (Ctrl+R, or main reloads it after a crash) while an approval card waits. The card
// shows again with the turn still running (Stop), and answering it lets the turn go on.
test("approval card comes back after the page reloads, and still answers", async ({ studio }) => {
  const { win } = studio;
  await studio.send("ask");
  const allow = win.getByRole("button", { name: "Allow", exact: true });
  await expect(allow).toBeVisible();

  await win.reload();
  await expect(allow).toBeVisible({ timeout: 15_000 });
  await expect(win.getByRole("button", { name: "Stop" })).toBeVisible();

  await allow.click();
  await expect(win.getByText("Fake reply: installed.", { exact: true })).toBeVisible();
  await expect(win.getByRole("button", { name: "Stop" })).toBeHidden();
});

// T-214: the same for the plan card: after a reload "Approve plan" is back and still starts the work in Agent mode.
test("plan card comes back after the page reloads, and still approves", async ({ studio }) => {
  const { win } = studio;
  await win.getByRole("button", { name: "Agent", exact: true }).click();
  await win.getByRole("menuitem", { name: /^Plan/ }).click();
  await studio.send("propose");
  const approve = win.getByRole("button", { name: "Approve plan" });
  await expect(win.getByText("Fake reply: plan handed in.", { exact: true })).toBeVisible();
  await expect(approve).toBeVisible();

  await win.reload();
  await expect(approve).toBeVisible({ timeout: 15_000 });
  await expect(win.locator(".plan-md")).toContainText("Run the tests");

  // The reply shows just before the turn ends, and the button ignores clicks while it still runs.
  await expect(win.getByRole("button", { name: "Stop" })).toBeHidden();
  await approve.click();
  await expect(win.getByText("Fake reply: Plan approved — implement.", { exact: true })).toBeVisible();
  await expect(approve).toBeHidden();
  await expect(win.getByRole("button", { name: "Agent", exact: true })).toBeVisible();

  // Answered: a second reload does not bring the card back.
  await win.reload();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(approve).toBeHidden();
});

// T-216: after a reload the mode selector shows the mode the core holds for the open chat, not "Agent".
test("mode selector keeps Plan and Ask after the page reloads", async ({ studio }) => {
  const { win } = studio;
  let shown = "Agent";
  // The message must not say "ask": the fake AI would then ask for approval.
  for (const [mode, note] of [["Plan", "first note"], ["Ask", "second note"]] as const) {
    await win.getByRole("button", { name: shown, exact: true }).click();
    await win.getByRole("menuitem", { name: new RegExp(`^${mode}`) }).click();
    await studio.send(note);
    await expect(win.getByText(`Fake reply: ${note}`, { exact: true })).toBeVisible();
    await expect(win.getByRole("button", { name: "Stop" })).toBeHidden();

    await win.reload();
    await expect(win.getByRole("button", { name: mode, exact: true })).toBeVisible({ timeout: 15_000 });
    shown = mode;
  }
});
