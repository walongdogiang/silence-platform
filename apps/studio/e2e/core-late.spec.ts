import { expect, launchStudio, test } from "./fixtures";

// T-153: the window asks the core before it is up (slow machine, first import). Once the core is up,
// the model menu must list Claude's models without waiting for a chat to talk to Claude first.
test("model menu lists models when the core starts after the window", async () => {
  const studio = await launchStudio({ fakeAi: true, env: { SILENCE_E2E_CORE_DELAY_MS: "3000" } });
  try {
    const { win } = studio;
    await win.getByRole("button", { name: "AI, model and effort" }).click();
    await expect(win.locator(".model-list .model-row:not(.model-auto)").first()).toBeVisible();
    // Nothing failed on the way: no "core not running" line in the chat.
    await expect(win.getByText(/core is not running/i)).toHaveCount(0);
  } finally {
    await studio.dispose();
  }
});
