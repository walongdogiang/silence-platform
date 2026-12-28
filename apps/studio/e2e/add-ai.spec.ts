// T-367.8: an AI is added in Settings by the command that starts it, checked, used in a chat, checked again after an update, and removed.
// The AI is a real program (fakeAcp.mjs) that reads without asking and says it cannot open web pages.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, newChatButton, test } from "./fixtures";
import { camera } from "./phoneApp";

test("an AI is added by its command, checked, used, checked again after an update, and removed", async ({ studio }, info) => {
  test.setTimeout(240_000);
  const { win } = studio;
  const shot = camera(win, info);
  const dir = path.join(path.dirname(studio.repo), "nova ai");
  mkdirSync(dir);
  const script = path.join(dir, "nova.mjs");
  copyFileSync(path.join(import.meta.dirname, "fakeAcp.mjs"), script);
  const how = (o: { version?: string; hold?: boolean }) => writeFileSync(path.join(dir, "how.json"), JSON.stringify({ version: "1.0", ...o }));
  how({});

  const settings = win.getByRole("dialog", { name: "Settings" });
  const openAis = async () => {
    await win.getByRole("button", { name: "Settings", exact: true }).click();
    await settings.getByRole("button", { name: "AIs", exact: true }).click();
  };
  const button = (name: string) => settings.getByRole("button", { name, exact: true });
  const command = settings.getByLabel("Command");

  await openAis();
  await expect(settings.getByText("None yet.")).toBeVisible();
  await shot("empty");

  // Refused: the reason, and nothing typed is lost.
  await button("Add AI").click();
  await settings.getByLabel("Name").fill("Nova");
  await command.fill("npx nova --acp");
  await button("Add and check").click();
  await expect(settings.getByRole("alert")).toContainText("`npx` cannot be used");
  await command.fill("nova-is-not-here --acp");
  await button("Add and check").click();
  await expect(settings.getByRole("alert")).toContainText("Just installed it?");
  await expect(command).toHaveValue("nova-is-not-here --acp");
  await shot("refused");
  // Esc does not lose the form without asking.
  await win.keyboard.press("Escape");
  await win.getByRole("button", { name: "Cancel", exact: true }).last().click();

  // It acts without asking: no way to use it. Another command takes its place.
  await command.fill(`node "${script}" --unsafe`);
  await button("Add and check").click();
  await expect(settings.getByText("Edited a file.")).toBeVisible({ timeout: 60_000 });
  await expect(button("Use it anyway")).toHaveCount(0);
  await shot("unsafe");
  await button("Change command").click();
  await expect(command).toHaveValue(`node "${script}" --unsafe`);
  how({ hold: true });
  await command.fill(`node "${script}"`);
  await shot("form");
  await button("Add and check").click();

  // The check goes on without the page, and can be stopped.
  await expect(settings.getByText("Asked it to make a file…")).toBeVisible({ timeout: 30_000 });
  await shot("checking");
  await win.keyboard.press("Escape");
  await expect(button("Open Nova")).toHaveCount(1);
  await expect(button("Open Nova")).toBeFocused();
  await win.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await openAis();
  await expect(settings.getByText("Asked it to make a file…")).toBeVisible();
  await button("Open Nova").click();
  await button("Stop").click();
  await expect(settings.getByText("Stopped. Nothing of the check runs any more.")).toBeVisible({ timeout: 30_000 });
  await shot("stopped");
  how({});
  await button("Check").click();
  await expect(button("Use it anyway")).toBeVisible({ timeout: 60_000 });
  await shot("ask");
  await button("Use it anyway").click();
  await expect(settings.getByText("Ready", { exact: true })).toBeVisible();
  await shot("ready");
  await button("All AIs").click();
  await shot("list");
  await button("Close").click();

  // In a chat.
  const pickNova = async () => {
    await win.locator(".model-trigger").click();
    await win.getByRole("menuitemradio", { name: "Nova", exact: true }).click();
    await win.keyboard.press("Escape");
  };
  await pickNova();
  await studio.send("hello nova");
  await win.getByRole("alertdialog", { name: "Let Nova work in this repo?" }).getByRole("button", { name: "Allow", exact: true }).click({ timeout: 30_000 });
  await expect(win.getByText("Nova reply.", { exact: true })).toHaveCount(1, { timeout: 30_000 });

  // It was updated: the chat says so and leads to its page.
  how({ version: "2.0" });
  await newChatButton(win).click();
  await expect(win.getByText("How do you want to start?")).toBeVisible();
  await pickNova();
  await studio.send("hello again");
  const bar = win.locator(".quota-bar", { hasText: "is version 2.0 now, and was checked as 1.0" });
  await expect(bar).toBeVisible({ timeout: 30_000 });
  await expect(win.getByText("no longer in 5ilence")).toHaveCount(0);
  await shot("bar");
  await bar.getByRole("button", { name: "Open in Settings" }).click();
  await expect(settings.getByText("Has to be checked again")).toBeVisible();
  await shot("again");
  await button("Check again").click();
  await button("Use it anyway").click({ timeout: 60_000 });
  await expect(settings.getByText("Ready", { exact: true })).toBeVisible();
  await button("Close").click();
  await expect(bar).toHaveCount(0);
  // Its button, which had the focus before, is gone.
  await expect(win.getByRole("textbox", { name: /for skills, @ for context/ })).toBeFocused();
  await studio.send("and now?");
  await expect(win.getByText("Nova reply.", { exact: true })).toHaveCount(1, { timeout: 30_000 });

  // Removed, not in the middle of a turn: its chat can still be read.
  await expect(win.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, { timeout: 30_000 });
  await openAis();
  await button("Open Nova").click();
  await button("Remove").click();
  await shot("remove");
  await button("Remove").click();
  await expect(settings.getByText("None yet.")).toBeVisible();
  await button("Close").click();
  await expect(win.getByText("Nova is no longer in 5ilence. Pick another AI to go on with this chat.")).toBeVisible();
  await expect(win.getByText("Nova reply.", { exact: true })).toBeVisible();
});
