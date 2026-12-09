import { writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "./fixtures";

// T-148: after rewinding the whole chat, "Undo rewind" must be fully visible without scrolling.
test("Undo rewind is fully visible and works after rewinding the whole chat", async ({ studio }) => {
  const { win, repo } = studio;
  await studio.send("slow change");
  await expect(win.getByText("Running a slow command.")).toBeVisible({ timeout: 20_000 });
  // The command starts only once the turn's undo point is taken (T-163: the message goes out before it).
  await expect(win.getByText("echo slow")).toBeVisible({ timeout: 20_000 });
  // A file changed while the turn runs gives the rewind some code to put back.
  writeFileSync(path.join(repo, "README.md"), "# changed\n");
  await win.getByRole("button", { name: /^Stop/ }).click();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();

  await win.getByRole("main").getByText("slow change", { exact: true }).click({ button: "right" });
  await win.getByRole("menuitem", { name: /^Rewind to here/ }).click();
  await win.getByRole("button", { name: "Rewind", exact: true }).click();

  const undo = win.getByRole("button", { name: "Undo rewind" });
  // The rewind restores files with git first; that can take longer than the default 5s.
  await expect(undo).toBeVisible({ timeout: 20_000 });
  await expect(undo).toBeInViewport({ ratio: 1 });

  // T-156: the chat, now empty, stays in the sidebar; closed and opened again, "Undo rewind" is still there.
  const row = win.locator(".history-list .history-open");
  await expect(row).toHaveCount(1);
  await expect(win.getByText("No chats yet.")).toHaveCount(0);
  await win.getByRole("button", { name: /^Close / }).click();
  await expect(undo).toHaveCount(0);
  await row.click();
  await expect(undo).toBeVisible({ timeout: 20_000 });
  await expect(row).toHaveCount(1);

  await undo.click();
  await expect(win.getByText(/^Rewind undone/)).toBeInViewport({ ratio: 1, timeout: 20_000 });
});
