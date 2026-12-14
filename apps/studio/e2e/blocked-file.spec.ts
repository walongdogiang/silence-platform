import { expect, test } from "./fixtures";

// T-218: a write the core refuses outright (the fake's "locked-file" script writes
// `.claude/settings.local.json`) leaves a notice under the turn naming the file. The "Open in VS Code"
// button itself is not checked here: it only shows when `code` is on PATH (not on CI).
test("a refused file write shows which file the agent couldn't edit", async ({ studio }) => {
  const { win } = studio;
  await studio.send("locked-file");
  await expect(win.getByText("Fake reply: I may not edit that file.", { exact: true })).toBeVisible();
  const notice = win.getByRole("region", { name: "File the agent couldn't edit" });
  await expect(notice).toBeVisible();
  await expect(notice.getByText(".claude/settings.local.json", { exact: true })).toBeVisible();
  await expect(notice.getByText("blocked by a safety rule", { exact: false })).toBeVisible();
});
