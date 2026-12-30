import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures";

// T-348: the AI's list of steps at the end of its turn, one picture per state. The fake AI has no `update_steps`, so the test sends the
// core's `steps` events itself while a turn runs. What the core sends is tested in `packages/core/src/sessions/steps.test.ts`,
// and that the real AIs use the tool in `packages/core/src/steps/steps.live.test.ts`.
const STEPS = ["Đọc quy trình và thiết kế", "Lập kế hoạch", "Viết hàng chờ ở lõi", "Viết test cho từng ca lỗi, kể cả ca mất mạng giữa chừng và ca hai chat cùng ghi một file", "Cập nhật docs"];
const INTRO = "Tôi viết hàng chờ ở lõi theo kế hoạch đã duyệt, test từng ca lỗi rồi cập nhật docs.";
const WORK = [
  { ms: 40_000, files: [], commands: [] },
  { ms: 180_000, files: ["packages/core/src/queue/queue.ts", "packages/core/src/queue/queue.test.ts"], commands: [{ text: "pnpm --filter @silence/core exec vitest run src/queue/queue.test.ts", ok: true }, { text: "pnpm --filter @silence/core typecheck", ok: false }] },
];

test("the list of steps follows the turn", async ({ studio }, info) => {
  test.slow(); // two turns, each with a git snapshot (seconds on Windows)
  const { app, win } = studio;
  await win.evaluate(() => {
    const w = window as unknown as { sid?: string; silence: { onEvent: (cb: (p: { session_id?: string }) => void) => void } };
    w.silence.onEvent((p) => (w.sid = p.session_id ?? w.sid));
  });
  const send = async (current: number, runs = true) => {
    const session_id = await win.evaluate(() => (window as unknown as { sid?: string }).sid);
    const work = STEPS.map((_s, i) => (i < 2 && i < current ? WORK[i] : i <= current ? { ms: 65_000, files: [], commands: [], ...(i === current && runs ? { since: Date.now() } : {}) } : null));
    await app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0]!.webContents.send("silence-event", p), { session_id, event: { type: "steps", steps: STEPS, current, intro: INTRO, work } });
  };
  const picture = async (name: string, of: Locator) => {
    for (const theme of ["dark", "light"]) {
      await win.evaluate((v) => (document.documentElement.dataset.theme = v), theme);
      await of.screenshot({ path: info.outputPath(`${name}-${theme}.png`), animations: "disabled" });
    }
  };
  const card = win.locator(".steps-card").last();
  /** The step the AI is on, on top of the details column (T-388). */
  const now = win.locator(".chat-details").getByRole("region", { name: "Steps", exact: true });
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
  await expect(card.locator(".steps-head")).toHaveText(`${INTRO}3/5 · 4m`);
  await expect(card.locator(".steps-row .steps-time")).toHaveText(["40s", "3m", "1m"]);
  await expect(card.locator("li.now .steps-doing")).toContainText("echo slow");
  await expect(card).toBeInViewport({ ratio: 1 });
  await picture("working", card);
  await picture("working-window", win.locator("body"));
  await expect(now.getByRole("listitem")).toHaveCount(1);
  await expect(now).toContainText("3/5 · 4m");
  await expect(now.getByRole("listitem")).toContainText(STEPS[2]!);
  await now.getByRole("button", { name: /^Steps/ }).click();
  await expect(now.getByRole("listitem")).toHaveCount(5);
  expect(await win.locator(".chat-overview").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  // Its rows stand in line with those of the other parts.
  const left = (sel: string) => win.locator(sel).first().evaluate((el) => Math.round(el.getBoundingClientRect().left));
  expect(await left(".chat-overview .steps-row")).toBe(await left(".overview-foot .overview-row"));
  await picture("column-open", win.locator(".chat-details"));
  await now.getByRole("button", { name: /^Steps/ }).click();

  // What was done in a step.
  await card.locator(".steps-more > summary").click();
  await expect(card.locator(".steps-work")).toContainText("passed");
  await expect(card.locator(".steps-work")).toContainText("failed");
  await picture("step-open", card);
  await card.locator(".steps-more > summary").click();

  // Stopped half way: nothing more is ticked.
  await win.getByRole("button", { name: "Stop" }).click();
  await expect(card).toContainText("Last update: step 3 of 5");
  await expect(now).toHaveCount(0);
  await expect(state(2)).toHaveAccessibleName("Not reported as done");
  await expect(card.locator(".steps-doing")).toHaveCount(0);
  await picture("unfinished", card);

  // The chat is busy, but no turn runs: nothing is called in progress.
  await win.getByRole("button", { name: "Show context usage" }).click();
  const panel = win.locator(".ctx-report");
  await panel.getByRole("button", { name: "Compact", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Compacting…" })).toBeDisabled();
  await expect(now).toHaveCount(0);
  await win.getByRole("button", { name: "Stop" }).click();
  await expect(win.getByRole("button", { name: "Stop" })).toHaveCount(0);
  if (await panel.isVisible()) await win.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  // Something still runs without the AI: the card says what.
  const background = async (running: object[]) => {
    const session_id = await win.evaluate(() => (window as unknown as { sid?: string }).sid);
    await app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0]!.webContents.send("silence-event", p), { session_id, event: { type: "background", background: { running, finished: 0, failed: 0, stopped: 0 } } });
  };
  await background([{ id: "ci", kind: "command", title: "Wait for CI", since: Date.now() }]);
  await expect(card.locator("li.now .steps-doing")).toHaveText("Still running in the background: Wait for CI");
  await picture("background", card);
  await background([]);
  await expect(card.locator(".steps-doing")).toHaveCount(0);

  // The narrowest window: a long step wraps inside the card.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(700, 720));
  await picture("unfinished-narrow", card);
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1280, 800));

  await studio.send("ask");
  await expect(win.getByRole("button", { name: "Allow", exact: true })).toBeVisible();
  await send(3, false);
  await expect(win.locator(".steps-card")).toHaveCount(2);
  await expect(state(3)).toHaveAccessibleName("Waiting for approval");
  await expect(card.locator("li.now .steps-doing")).toHaveText("Waiting for your approval");
  await expect(now.getByRole("img")).toHaveAccessibleName("Waiting for approval");
  await picture("waiting", card);

  // All done: open while the turn runs, one line after it.
  await send(5);
  await expect(card.locator(".steps-list")).toBeVisible();
  await win.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(card.locator("> summary")).toHaveText(/^5 steps done/);
  await expect(card.locator(".steps-list")).toBeHidden();
  await picture("done", card);
  await card.locator("> summary").click();
  await expect(card.locator(".steps-list")).toBeVisible();
  await picture("done-open", card);
  await picture("done-window", win.locator("body"));
});
