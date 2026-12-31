// Google wants the Antigravity account verified (T-417): what the card, the AI picker, Settings and the phone say, and going on after it.
// The AI is a fake; `agy` in the terminal is a script of this test, first on PATH, and the real one is taken off it.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, launchStudio, removeTemp, test } from "./fixtures";
import { camera, looks, openPhone, rpc } from "./phoneApp";

const PORT = 47697;

test.skip(process.platform !== "win32", "the terminal of this test is PowerShell");

test("the card opens agy in the terminal, asks it whether it answers, and Retry goes on once it does", async ({}, info) => {
  test.setTimeout(180_000);
  const bin = mkdtempSync(path.join(os.tmpdir(), "silence-e2e-agy-"));
  const done = path.join(bin, "verified");
  const where = path.join(bin, "cwd.txt");
  writeFileSync(path.join(bin, "agy.cmd"), `@echo off\r\ncd > "${where}"\r\necho Please verify your account in your browser to continue:\r\npause\r\necho ok> "${done}"\r\n`);
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const rest = (process.env[pathKey] ?? "").split(";").filter((d) => d && !["agy.exe", "agy.cmd"].some((f) => existsSync(path.join(d, f))));
  const studio = await launchStudio({ fakeAi: true, env: { SILENCE_E2E_AGY: done, SILENCE_REMOTE_PORT: String(PORT), [pathKey]: [bin, ...rest].join(";") } });
  try {
    const { win } = studio;
    const shot = async (name: string) => {
      for (const theme of ["dark", "light"]) {
        await win.evaluate((v) => (document.documentElement.dataset.theme = v), theme);
        await win.screenshot({ path: info.outputPath(`${name}-${theme}.png`), animations: "disabled" });
      }
    };
    const picker = win.locator(".model-cli");
    const openPicker = () => win.locator(".model-trigger").click();
    await openPicker();
    await picker.getByRole("menuitemradio", { name: "Antigravity" }).click();
    await win.keyboard.press("Escape");
    await studio.send("hello");

    const cards = win.getByRole("alert").filter({ hasText: "Verify your Antigravity account" });
    const card = cards.last();
    await expect(card).toContainText("Google wants you to verify you@example.invalid");
    await expect(card.getByRole("button", { name: "Verify" })).toBeEnabled();
    await shot("card");
    await openPicker();
    const agyRow = picker.getByRole("menuitemradio", { name: "Antigravity" });
    await expect(agyRow).toHaveAttribute("aria-description", "Needs verification");
    // Why shows only with the pointer on the sign itself.
    const reason = win.getByRole("tooltip").filter({ hasText: "Google wants this account verified before Antigravity can answer." });
    await agyRow.hover({ position: { x: 20, y: 12 } });
    await expect(reason).toHaveCount(0);
    await agyRow.locator(".model-cli-verify").hover();
    await expect(reason).toBeVisible();
    await shot("picker");
    await win.keyboard.press("Escape");
    await win.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = win.getByRole("dialog", { name: "Settings" });
    await settings.getByRole("button", { name: "Accounts" }).click();
    await expect(settings.locator('[data-setting="account-shared-agy"]')).toContainText("Needs verification");
    await win.keyboard.press("Escape");

    await rpc(win, "phone.set", { allow: studio.repo });
    const { page } = await openPhone(studio, PORT);
    await page.locator(".line .go").first().click();
    await page.getByPlaceholder("Message").fill("from the phone");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const why = page.locator("main .err");
    await expect(why).toContainText("Google wants you to verify you@example.invalid");
    await expect(why).toContainText("Do this on your computer");
    await looks(page, camera(page, info))("phone");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(cards).toHaveCount(3);
    // agy did not open the conversation, so the message that failed came back: once, and not the older "hello".
    await expect(page.getByPlaceholder("Message")).toHaveValue("from the phone");
    await expect(win.getByRole("main").getByText("from the phone", { exact: true })).toHaveCount(2);
    await page.close();

    await card.getByRole("button", { name: "Verify" }).click();
    await expect(win.getByRole("group", { name: "What the terminal shows" }).getByRole("button", { name: "agy" })).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => existsSync(where)).toBe(true);
    expect(readFileSync(where, "utf8")).toContain("silence-agy-verify-");
    await expect(card.getByRole("button", { name: "Show terminal" })).toBeVisible();
    await win.waitForTimeout(500);
    await shot("terminal");
    await expect(win.locator(".xterm-helper-textarea")).toBeFocused();
    await card.getByRole("button", { name: "Check" }).click();
    await expect(card).toContainText("Google still wants this account verified");
    await shot("not-yet");
    await win.locator(".xterm-helper-textarea").focus();
    await win.keyboard.press("Enter");
    await expect.poll(() => existsSync(done)).toBe(true);
    // The terminal closed: it is asked again by itself.
    await expect(card).toContainText("Verified. Antigravity answers again.");
    await expect(card.getByRole("button", { name: "Verify" })).toHaveCount(0);
    await shot("verified");
    await openPicker();
    await expect(picker.getByRole("menuitemradio", { name: "Antigravity" })).not.toHaveAttribute("aria-description", "Needs verification");
    await win.keyboard.press("Escape");

    await card.getByRole("button", { name: "Retry" }).click();
    await expect(win.getByText("Fake Antigravity reply.")).toBeVisible();
    await shot("after");
  } finally {
    await studio.dispose();
    await removeTemp(bin);
  }
});
