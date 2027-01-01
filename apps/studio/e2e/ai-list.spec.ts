// T-367.3: the AIs of Studio and the phone come from the core. One that no code of Studio knows is there by itself; one that was
// removed keeps its name, and its chat goes on only once the user picked another AI.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, killStudio, launchStudio, startAgain, test } from "./fixtures";
import { camera, openPhone, rpc } from "./phoneApp";

const PORT = 47697;
const pickAi = async (win: Page, name: string) => {
  await win.locator(".model-trigger").click();
  await win.getByRole("menuitemradio", { name, exact: true }).click();
};

test("an AI the core lists is offered everywhere and answers; once removed, its chat waits for the user to pick another", async ({}, info) => {
  test.setTimeout(240_000);
  const studio = await launchStudio({ fakeAi: true, env: { SILENCE_REMOTE_PORT: String(PORT) } });
  let app;
  try {
    const { win } = studio;
    let shot = camera(win, info);
    await pickAi(win, "Demo AI");
    await expect(win.getByRole("group", { name: "AI for this chat" }).getByRole("menuitemradio")).toHaveText(["Claude", "Codex", "Demo AI"]);
    await win.locator(".model-menu").getByText("Review", { exact: true }).click();
    await win.getByRole("button", { name: "Add reviewer" }).click();
    await expect(win.getByRole("combobox", { name: "Reviewer AI" }).getByRole("option")).toHaveText(["Claude", "Codex", "Demo AI"]);
    await shot("menu");
    await win.keyboard.press("Escape");
    await win.keyboard.press("Escape");
    await expect(win.getByRole("button", { name: "Add images" })).toBeDisabled();
    // Nobody knows what this AI runs from a repository, so the user is asked before it starts there (T-367.7).
    mkdirSync(path.join(studio.repo, ".demo"));
    writeFileSync(path.join(studio.repo, ".demo", "hooks.json"), "{}");
    await studio.send("hello demo");
    const trust = win.getByRole("alertdialog", { name: "Let Demo AI work in this repo?" });
    await expect(trust).toBeVisible({ timeout: 30_000 });
    await expect(trust.getByRole("button", { name: "Run without repo config" })).toHaveCount(0);
    await shot("allow");
    await trust.getByRole("button", { name: /^Show / }).click();
    await expect(trust.getByText(".demo/hooks.json", { exact: true })).toBeVisible();
    await shot("allow-open");
    await trust.getByRole("button", { name: "Allow", exact: true }).click();
    await expect(win.getByText("Demo reply.", { exact: true })).toBeVisible({ timeout: 30_000 });

    // Settings: the default of new chats.
    await win.getByRole("button", { name: "Settings", exact: true }).click();
    await win.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "AI roles", exact: true }).click();
    await expect(win.getByRole("radiogroup", { name: "AI", exact: true }).getByRole("radio")).toHaveText(["Claude", "Codex", "Demo AI"]);
    await shot("settings");
    await win.waitForTimeout(7_000); // Chromium writes the page's storage down
    await killStudio(studio);

    studio.env.SILENCE_E2E_NO_DEMO = "1";
    app = await startAgain(studio);
    const again = await app.firstWindow();
    shot = camera(again, info);
    const row = again.locator(".history-item", { hasText: "hello demo" });
    await expect(row).toHaveCount(1, { timeout: 60_000 });
    await row.click();
    const gone = again.getByText("Demo AI is no longer in 5ilence. Pick another AI to go on with this chat.");
    await expect(gone).toBeVisible({ timeout: 30_000 });
    await expect(again.getByText("Demo reply.", { exact: true })).toBeVisible();
    const box = again.getByRole("textbox", { name: /for skills, @ for context/ });
    await box.fill("go on");
    await box.press("Enter");
    await expect(again.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    await expect(box).toHaveValue("go on");
    await shot("gone");
    // No Retry: it would first take the message out of the chat.
    await again.getByRole("main").getByText("hello demo", { exact: true }).click({ button: "right" });
    await expect(again.getByRole("menuitem", { name: /^Rewind/ })).toBeVisible();
    await expect(again.getByRole("menuitem", { name: /^Retry/ })).toHaveCount(0);
    await again.keyboard.press("Escape");

    // The phone: the same, and it sends nothing.
    await rpc(again, "phone.set", { allow: studio.repo });
    const { page, calls } = await openPhone({ ...studio, app, win: again }, PORT);
    await page.getByText("Earlier chats").click();
    await page.getByText("hello demo", { exact: true }).click();
    // This phone never saw the AI, so it has no name for it.
    await expect(page.getByText("acp-demo can't be used now. Send the next message from Studio: it says why, or lets you pick another AI.")).toBeVisible({ timeout: 30_000 });
    await page.getByPlaceholder("Message").fill("from the phone");
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    await camera(page, info)("phone-gone");
    expect(calls.filter((c) => c.method === "session.prompt")).toEqual([]);

    await again.getByRole("button", { name: "Switch to Codex" }).click();
    await expect(gone).toHaveCount(0);
    await again.getByRole("button", { name: "Send", exact: true }).click();
    await expect(again.getByText("Fake Codex reply.", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(again.locator(".msg-ai-by")).toHaveText(["Demo AI", "Codex"]);
    await expect(page.getByText(/^Next turn: Codex · /)).toBeVisible({ timeout: 30_000 });
  } finally {
    await app?.close().catch(() => {});
    await studio.dispose();
  }
});

test("another AI picked while a turn runs keeps its own usage limit when that turn ends", async ({ studio }) => {
  const { win, app } = studio;
  await app.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send("silence-event", { ai_limits: { limits: { codex: { out: { at: Date.now() } } } } });
  });
  await win.waitForTimeout(100); // before the turn starts, or its report would count as newer
  await studio.send("retry-busy");
  await expect(win.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await pickAi(win, "Codex");
  await win.keyboard.press("Escape");
  const bar = win.locator(".quota-bar").filter({ hasText: "Codex usage limit reached" });
  await expect(bar).toBeVisible();
  await expect(win.getByText("Fake reply: back again.")).toBeVisible({ timeout: 60_000 });
  await expect(win.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, { timeout: 60_000 });
  await expect(bar).toBeVisible();
});
