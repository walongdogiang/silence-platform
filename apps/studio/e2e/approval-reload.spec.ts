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
