import { expect, test } from "./fixtures";

// The manual check of T-110/T-112 on the real UI: Stop while a command runs ends the turn at once
// and the next message works. The rarer path (a tool call reaching the hook after Stop) is tested in
// the core: packages/core/src/testing/fakeClaude.test.ts ("race").
test("Stop ends a running command's turn; the next turn works", async ({ studio }) => {
  const { win } = studio;
  await studio.send("slow");
  await expect(win.getByText("Running a slow command.")).toBeVisible();
  const stop = win.getByRole("button", { name: "Stop" });
  await expect(stop).toBeVisible();
  await stop.click();
  // Stop itself must be quick (~20 ms measured); only the next turn's start is slow (git snapshots, T-159).
  await expect(stop).toBeHidden({ timeout: 5_000 });

  await studio.send("after stop");
  await expect(win.getByText("Fake reply: after stop")).toBeVisible();
});
