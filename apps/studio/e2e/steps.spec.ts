import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures";

// T-348: the AI's list of steps at the end of its turn, one picture per state. The fake AI has no `update_steps`, so the test sends the
// core's `steps` events itself while a turn runs. What the core sends is tested in `packages/core/src/sessions/steps.test.ts`,
// and that the real AIs use the tool in `packages/core/src/steps/steps.live.test.ts`.
const STEPS = ["Đọc quy trình và thiết kế", "Lập kế hoạch", "Viết hàng chờ ở lõi", "Viết test cho từng ca lỗi, kể cả ca mất mạng giữa chừng và ca hai chat cùng ghi một file", "Cập nhật docs"];

test("the list of steps follows the turn", async ({ studio }, info) => {
  test.slow(); // two turns, each with a git snapshot (seconds on Windows)
  const { app, win } = studio;
  await win.evaluate(() => {
    const w = window as unknown as { sid?: string; silence: { onEvent: (cb: (p: { session_id?: string }) => void) => void } };
    w.silence.onEvent((p) => (w.sid = p.session_id ?? w.sid));
  });
  const send = async (current: number) => {
    const session_id = await win.evaluate(() => (window as unknown as { sid?: string }).sid);
    await app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0]!.webContents.send("silence-event", p), { session_id, event: { type: "steps", steps: STEPS, current } });
  };
  const picture = async (name: string, of: Locator) => {
    for (const theme of ["dark", "light"]) {
      await win.evaluate((v) => (document.documentElement.dataset.theme = v), theme);
      await of.screenshot({ path: info.outputPath(`${name}-${theme}.png`), animations: "disabled" });
    }
  };
  const card = win.locator(".steps-card").last();
  const state = (i: number) => card.locator(".steps-row").nth(i).getByRole("img");

  await studio.send("slow");
  await expect(win.getByText("Running a slow command.", { exact: true })).toBeVisible();
  await send(0);
  await expect(state(0)).toHaveAccessibleName("In progress");
  await send(2);
  await expect(win.locator(".steps-card")).toHaveCount(1);
  await expect(state(1)).toHaveAccessibleName("Done");
  await expect(state(2)).toHaveAccessibleName("In progress");
  await expect(state(3)).toHaveAccessibleName("Not started");
  await expect(card).toBeInViewport({ ratio: 1 });
  await picture("working", card);
  await picture("working-window", win.locator("body"));

  // Stopped half way: nothing more is ticked.
  await win.getByRole("button", { name: "Stop" }).click();
  await expect(card).toContainText("Last update: step 3 of 5");
  await expect(state(2)).toHaveAccessibleName("Not reported as done");
  await picture("unfinished", card);

  // The narrowest window: a long step wraps inside the card.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(700, 720));
  await picture("unfinished-narrow", card);
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1280, 800));

  await studio.send("ask");
  await expect(win.getByRole("button", { name: "Allow", exact: true })).toBeVisible();
  await send(3);
  await expect(win.locator(".steps-card")).toHaveCount(2);
  await expect(state(3)).toHaveAccessibleName("Waiting for approval");
  await picture("waiting", card);

  // All done: open while the turn runs, one line after it.
  await send(5);
  await expect(card.locator(".steps-list")).toBeVisible();
  await win.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(card.locator("summary")).toHaveText(/^5 steps done/);
  await expect(card.locator(".steps-list")).toBeHidden();
  await picture("done", card);
  await card.locator("summary").click();
  await expect(card.locator(".steps-list")).toBeVisible();
  await picture("done-open", card);
  await picture("done-window", win.locator("body"));
});
