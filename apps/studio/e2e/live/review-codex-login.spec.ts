// Real Claude CLI (a little quota, on Haiku) + real Codex CLI with no login, run by hand with
// `pnpm test:e2e:live` after changing how a side AI's failure is told (T-173). Codex runs on an empty
// CODEX_HOME, so the user's own Codex login is not touched. Claude edits files; Codex, the chat's
// reviewer, cannot run: the review card must say it is not logged in, not show a raw error.
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { launchStudio, openNewChat, removeTemp, type Studio } from "../fixtures";

let studio: Studio | undefined;
let codexHome: string | undefined;
test.afterEach(async () => {
  await studio?.dispose();
  studio = undefined;
  if (codexHome) await removeTemp(codexHome);
});

test("real Claude edits, Codex (not logged in) reviews: the card says Codex is not logged in", async () => {
  test.setTimeout(420_000);
  codexHome = mkdtempSync(path.join(os.tmpdir(), "silence-e2e-codex-"));
  studio = await launchStudio({ fakeAi: false, env: { CODEX_HOME: codexHome } });
  const { win } = studio;

  // Review every edit turn (Settings → Chat). Set before the app's own scripts run on reload, so the
  // app does not write its old prefs back over it.
  await win.addInitScript(() => {
    const raw = localStorage.getItem("silence.prefs.v1");
    const prefs = raw ? (JSON.parse(raw) as Record<string, unknown>) : { version: 1 };
    localStorage.setItem("silence.prefs.v1", JSON.stringify({ ...prefs, version: 1, autoReview: "every" }));
  });
  await win.reload();
  const composer = await openNewChat(win);
  await expect(async () => {
    await win.keyboard.press("Escape");
    await win.getByRole("button", { name: "AI, model and effort" }).click();
    await win.getByRole("menuitem", { name: /Haiku/ }).first().click({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });

  // Codex as this chat's reviewer, as the user does it: model menu → Review → Add reviewer → Codex + a model.
  // Its model list loads without a login; only running it needs one.
  await win.getByRole("button", { name: "AI, model and effort" }).click();
  await win.getByText("Review", { exact: true }).click();
  await win.getByRole("button", { name: /Add reviewer/ }).click();
  const [ai, model] = [win.locator("select").nth(0), win.locator("select").nth(1)];
  await ai.selectOption({ label: "Codex" });
  await expect(model.locator("option")).not.toHaveCount(1, { timeout: 60_000 });
  await model.selectOption({ index: 1 });
  await win.keyboard.press("Escape");
  await expect(async () => {
    await win.keyboard.press("Escape");
    await win.getByRole("button", { name: "AI, model and effort" }).click();
    await expect(win.getByText(/^Review/).locator("..")).not.toContainText("Off", { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  await win.keyboard.press("Escape");

  await composer.fill(
    "Create three files in the workspace root: a.ts with `export const a = 1;`, b.ts with `export const b = 2;`, c.ts with `export const c = 3;`. Use your file edit/write tool, not the shell. Then reply with only: done.",
  );
  await win.getByRole("button", { name: "Send", exact: true }).click();

  // Auto mode may still ask about a step: allow it while waiting for the review card.
  const allow = win.getByRole("button", { name: /^Allow\b/ }).first();
  await expect(async () => {
    if (await allow.isVisible()) await allow.click();
    await expect(win.getByText(/this AI is not logged in/).last()).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 300_000, intervals: [1_000] });
  await expect(win.getByText(/401|Unauthorized|bearer/i)).toHaveCount(0);
  await win.screenshot({ path: "test-results/review-codex-login.png" });
});
