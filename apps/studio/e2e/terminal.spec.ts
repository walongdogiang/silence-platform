// The chat's terminal is a real shell from node-pty in the core (T-169: guards the native module
// after the move to pnpm, whose install scripts must be allowed for node-pty).
import { expect, test } from "./fixtures";

test("the chat's terminal runs a command in a real shell", async ({ studio }) => {
  const { win } = studio;
  await studio.send("hello terminal");
  await expect(win.getByText("Fake reply: hello terminal")).toBeVisible();

  await win.keyboard.press("Control+J");
  await win.getByRole("button", { name: /^Terminal/ }).click();
  await expect(win.getByRole("tab", { name: "Terminal", exact: true })).toHaveAttribute("aria-selected", "true");
  const xterm = win.locator(".xterm");
  await expect(xterm).toBeVisible();
  await xterm.click();
  // The shell works out 6*7 (PowerShell and bash alike): the typed line alone never shows "pty-42ok".
  await win.keyboard.type("echo pty-$((6*7))ok");
  await win.keyboard.press("Enter");
  await expect(win.locator(".xterm-rows")).toContainText("pty-42ok", { timeout: 20_000 });
});
