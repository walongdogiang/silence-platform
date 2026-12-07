// Real Claude CLI (uses a little quota, on Haiku): run by hand with `npm run test:e2e:live` after
// changing the Claude adapter or Stop. Same check as the manual T-112 test: Stop while a command runs
// ends the turn, Claude says nothing more, and the next turn works.
import { expect, test } from "@playwright/test";
import { launchStudio, openNewChat, type Studio } from "../fixtures";

let studio: Studio | undefined;
test.afterEach(async () => {
  // Also deletes this run's Claude session folder (fixtures.ts → dispose).
  await studio?.dispose();
  studio = undefined;
});

test("real Claude: Stop during a running command, then the next turn works", async () => {
  studio = await launchStudio({ fakeAi: false });
  const { win } = studio;

  // T-153 workaround: the renderer asks "is the core running?" once at start; when the core comes up
  // later the model menu stays empty until a chat has talked to Claude. Reload once the core is up.
  await win.reload();
  await openNewChat(win);

  // Record the core's events so the test can read which model Claude really started with.
  await win.evaluate(() => {
    const w = window as unknown as { __e2eEvents: unknown[]; silence: { onEvent(cb: (p: unknown) => void): void } };
    w.__e2eEvents = [];
    w.silence.onEvent((p) => w.__e2eEvents.push(p));
  });
  const readyModel = () =>
    win.evaluate(() => {
      const evs = (window as unknown as { __e2eEvents: Array<{ event?: { type?: string; event?: string; detail?: { model?: string } } }> }).__e2eEvents;
      const ready = evs.find((p) => p.event?.type === "trace" && p.event.event === "ready");
      return ready?.event?.detail?.model ?? "";
    });

  // Haiku keeps the run cheap; the test fails rather than silently running a bigger model.
  // The list may still be loading when the chat opens (opening the menu asks again): retry.
  await expect(async () => {
    await win.keyboard.press("Escape");
    await win.getByRole("button", { name: "AI, model and effort" }).click();
    await win.getByRole("menuitem", { name: /Haiku/ }).first().click({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });

  await studio.send("Use the Bash tool to run exactly `sleep 30 && echo done`, then tell me the output.");
  await expect.poll(readyModel, { timeout: 60_000 }).toMatch(/haiku/i);
  const stop = win.getByRole("button", { name: "Stop" });
  await expect(win.getByText(/sleep 30/).first()).toBeVisible({ timeout: 120_000 });
  await stop.click();
  await expect(stop).toBeHidden({ timeout: 10_000 });

  // Nothing new appears after the stop (no "the command was blocked…" reply).
  const chat = win.getByRole("main");
  const after = await chat.innerText();
  await win.waitForTimeout(5_000);
  expect(await chat.innerText()).toBe(after);

  await studio.send("Reply with exactly the word: pong");
  await expect(win.getByText("pong", { exact: true }).last()).toBeVisible({ timeout: 120_000 });
});
