// Real Claude CLI (uses quota): run by hand with `npm run test:e2e:live` after changing the Claude
// adapter or Stop. Same check as the manual T-112 test: Stop while a command runs ends the turn,
// Claude says nothing more, and the next turn works.
import { expect, test } from "@playwright/test";
import { launchStudio, type Studio } from "../fixtures";

let studio: Studio | undefined;
test.afterEach(async () => {
  await studio?.dispose();
  studio = undefined;
});

test("real Claude: Stop during a running command, then the next turn works", async () => {
  studio = await launchStudio({ fakeAi: false });
  const { win } = studio;

  // Cheapest model when the picker offers Haiku; otherwise the default.
  await win.getByRole("button", { name: "AI, model and effort" }).click();
  const haiku = win.getByRole("menuitem", { name: /haiku/i }).first();
  if (await haiku.isVisible().catch(() => false)) await haiku.click();
  else await win.keyboard.press("Escape");

  await studio.send("Use the Bash tool to run exactly `sleep 30 && echo done`, then tell me the output.");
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

  // Remove the chat so the real Claude session file is deleted too.
  const agents = win.getByRole("complementary").filter({ has: win.getByRole("button", { name: "Hide Agents bar" }) });
  await agents.getByRole("button", { name: "More actions" }).first().click({ force: true });
  await win.getByRole("menuitem", { name: /^Delete/ }).click();
  await win.locator(".delete-chat-confirm").click();
  await expect(agents.getByText("No chats yet.")).toBeVisible();
});
