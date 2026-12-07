import { expect, test } from "./fixtures";

// The manual check of T-112/T-110: Stop while a command runs ends the turn at once, nothing more is
// said after it, and the next message works.
test("Stop ends a running command's turn; the next turn works", async ({ studio }) => {
  const { win } = studio;
  await studio.send("slow");
  await expect(win.getByText("Running a slow command.")).toBeVisible();
  const stop = win.getByRole("button", { name: "Stop" });
  await expect(stop).toBeVisible();
  await stop.click();
  await expect(stop).toBeHidden({ timeout: 5_000 });
  await expect(win.getByText(/Fake reply/)).toHaveCount(0);

  await studio.send("after stop");
  await expect(win.getByText("Fake reply: after stop")).toBeVisible();
});
