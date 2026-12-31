// Google wants an Antigravity account verified while it is added in Settings, and on the card of a chat that runs on it (T-421): Verify,
// Continue, Ready, with no terminal. `agy login` and the AI are fakes; the page "opened in the browser" is only noted, nothing opens.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, launchStudio, removeTemp, test } from "./fixtures";

const LINK = "e2e-made-up-link";

test.skip(process.platform !== "win32", "accounts are Windows only for now");

test("an account to verify is added with the buttons of Settings, and verified again from the chat's card", async ({}, info) => {
  test.setTimeout(180_000);
  const root = mkdtempSync(path.join(os.tmpdir(), "silence-e2e-signin-"));
  const verified = path.join(root, "verified");
  const studio = await launchStudio({ fakeAi: true, env: { SILENCE_E2E_AGY: verified } });
  try {
    const { win, app } = studio;
    const shot = async (name: string) => {
      for (const theme of ["dark", "light"]) {
        await win.evaluate((v) => (document.documentElement.dataset.theme = v), theme);
        await win.screenshot({ path: info.outputPath(`${name}-${theme}.png`), animations: "disabled" });
      }
    };
    await app.evaluate(({ shell }) => {
      const seen: string[] = ((globalThis as { opened?: string[] }).opened = []);
      shell.openExternal = async (url: string) => void seen.push(url);
    });
    const opened = () => app.evaluate(() => (globalThis as { opened?: string[] }).opened!);
    const openAccounts = async () => {
      await win.getByRole("button", { name: "Settings", exact: true }).click();
      await win.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Accounts" }).click();
    };
    const agy = win.getByRole("region", { name: "Antigravity", exact: true });
    const button = (name: string) => agy.getByRole("button", { name, exact: true });

    await openAccounts();
    await win.getByRole("button", { name: "Add a Antigravity account" }).or(win.getByRole("button", { name: "Add an Antigravity account" })).click();
    await expect(agy).toContainText("Google wants to verify this account before you can use it", { timeout: 30_000 });
    await shot("settings-2-verify");
    expect(await opened()).toEqual([]);
    await button("Verify").click();
    await expect(agy).toContainText("Finished verifying?");
    await button("Open page again").click();
    await expect.poll(async () => (await opened()).length).toBe(2);
    expect((await opened())[0]).toContain(`https://accounts.google.com/v3/signin/continue?plt=${LINK}`);
    // Closing Settings loses nothing.
    await win.keyboard.press("Escape");
    await openAccounts();
    await expect(button("Continue")).toBeVisible();
    await shot("settings-3-continue");
    await button("Continue").click();
    await expect(agy).toContainText("before you can use it");
    writeFileSync(verified, "ok");
    await button("Verify").click();
    await button("Continue").click();
    await expect(agy).toContainText("Ready");
    await expect(agy).toContainText("Antigravity answered");
    await shot("settings-5-ready");
    await agy.getByRole("button", { name: "Use you@example.invalid" }).click();
    await expect(agy.getByText("In use")).toBeVisible();
    await win.keyboard.press("Escape");

    // Later Google asks again, in a chat.
    rmSync(verified);
    await win.locator(".model-trigger").click();
    await win.locator(".model-cli").getByRole("menuitemradio", { name: "Antigravity" }).click();
    await win.keyboard.press("Escape");
    await studio.send("hello");
    const card = win.getByRole("alert").filter({ hasText: "Verify your Antigravity account" }).last();
    await expect(card).toContainText("Sign in there with you@example.invalid");
    await shot("card-1");
    const press = (name: string) => card.getByRole("button", { name, exact: true }).click();
    await press("Verify");
    await expect(card).toContainText("Sign in with you@example.invalid in your browser");
    await shot("card-2-browser");
    await expect(card).toContainText("before you can use it");
    await press("Verify");
    await expect(card).toContainText("Finished verifying?");
    await shot("card-3-continue");
    // The core started anew knows nothing of it: the card says so, and Verify begins again.
    await app.evaluate(({ app: electronApp }) => {
      const core = electronApp.getAppMetrics().find((m) => m.type === "Utility" && (m.serviceName === "5ilence core" || m.name === "5ilence core"));
      process.kill(core!.pid);
    });
    await expect(win.getByText(/The core stopped unexpectedly/)).toBeVisible();
    await expect(win.locator(".core-banner")).toHaveCount(0, { timeout: 30_000 });
    await press("Continue");
    await expect(card).toContainText("That sign-in is no longer open. Try again.");
    await press("Verify");
    await expect(card).toContainText("before you can use it");
    await press("Verify");
    await expect(card).toContainText("Finished verifying?");
    // The wrong account in the browser verifies nothing.
    writeFileSync(verified, "other@example.invalid");
    await press("Continue");
    await expect(card).toContainText("You signed in with another Google account");
    await shot("card-4-other-account");
    writeFileSync(verified, "ok");
    await press("Verify");
    await expect(card).toContainText("Antigravity answered. You can retry now.");
    await shot("card-5-ready");
    expect(await win.content()).not.toContain(LINK);
    await press("Retry");
    await expect(win.getByText("Fake Antigravity reply.")).toBeVisible();
  } finally {
    await studio.dispose();
    await removeTemp(root);
  }
});
