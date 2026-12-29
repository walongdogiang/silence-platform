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

test("with the cursor in the terminal, the app's keys are the app's: the shell does not get them", async ({ studio }) => {
  const { win } = studio;
  await studio.send("hello keys");
  await expect(win.getByText("Fake reply: hello keys")).toBeVisible();

  await win.keyboard.press("Control+J");
  await win.getByRole("button", { name: /^Terminal/ }).click();
  const xterm = win.locator(".xterm");
  const rows = win.locator(".xterm-rows");
  await expect(xterm).toBeVisible();
  await xterm.click();
  await win.keyboard.type("echo pty-$((6*7))ok");
  await expect(rows).toContainText("echo pty-$((6*7))ok", { timeout: 20_000 });
  await win.keyboard.press("Control+J");
  await expect(xterm).toBeHidden();

  await win.keyboard.press("Control+J");
  await expect(win.getByRole("tab", { name: "Terminal", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(xterm).toBeVisible();
  await expect(rows).toContainText("echo pty-$((6*7))ok");
  // A line break would have run the command: give the shell the time it takes to answer one.
  await win.waitForTimeout(2_000);
  await expect(rows).not.toContainText("pty-42ok");
  await xterm.click();
  await win.keyboard.press("Enter");
  await expect(rows).toContainText("pty-42ok", { timeout: 20_000 });

  // Another of the app's keys, which worked in the terminal before.
  await win.keyboard.press("Control+Shift+D");
  await expect(win.getByRole("tab", { name: "Changes", exact: true })).toHaveAttribute("aria-selected", "true");
});
