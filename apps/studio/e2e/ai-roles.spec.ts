// T-413: Settings → AI roles. The AI and model picked for "Reviews when you ask" get the review; the step in the chat names them; the
// choice is still there after the page and the core start again.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, killStudio, launchStudio, startAgain, test } from "./fixtures";
import type { Locator, Page } from "@playwright/test";

const settings = (win: Page) => win.getByRole("dialog", { name: "Settings" });
async function openRoles(win: Page) {
  await win.getByRole("button", { name: "Settings", exact: true }).click();
  await settings(win).getByRole("button", { name: "AI roles", exact: true }).click();
}
const box = (win: Page, role: string, what: string): Locator => settings(win).getByRole("combobox", { name: `${role}: ${what}` });
const REVIEW = "Reviews when you ask";

test("a review goes to the AI and model of its role, and the choice stays", async ({}, info) => {
  test.setTimeout(180_000);
  const studio = await launchStudio({ fakeAi: true });
  let app;
  try {
    const { win } = studio;
    await openRoles(win);
    await expect(box(win, REVIEW, "AI")).toHaveValue("");
    await expect(box(win, "Looks things up", "AI")).toHaveValue("");
    await box(win, REVIEW, "AI").selectOption({ label: "Demo AI" });
    await box(win, REVIEW, "Model").selectOption({ label: "Demo One" });
    await expect(settings(win).getByText("What it needs of your code goes to Demo AI.")).toBeVisible();
    // Claude's models have other ids in the picker than the core keeps (`opus`).
    const LOOKUP = "Looks things up";
    await box(win, LOOKUP, "AI").selectOption({ label: "Claude" });
    await box(win, LOOKUP, "Model").selectOption({ label: "Claude Opus" });
    const file = path.join(studio.dataDir, "roles.json");
    const kept = () => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { research?: unknown }).research : undefined);
    await expect.poll(kept).toEqual({ cli: "claude", model: "opus" });
    await expect(box(win, LOOKUP, "Model").locator("option:checked")).toHaveText("Claude Opus");
    // Handing over by itself (T-414): off at first, kept with another model, off again with another AI.
    const auto = (w: Page) => settings(w).getByRole("switch", { name: "Look things up without being asked" });
    await expect(auto(win)).toHaveAttribute("aria-checked", "false");
    await auto(win).click();
    await expect.poll(kept).toEqual({ cli: "claude", model: "opus", auto: true });
    await box(win, LOOKUP, "Model").selectOption({ label: "Default" });
    await expect.poll(kept).toEqual({ cli: "claude", auto: true });
    await expect(auto(win)).toHaveAttribute("aria-checked", "true");
    await box(win, LOOKUP, "AI").selectOption({ label: "Demo AI" });
    await expect.poll(kept).toEqual({ cli: "acp-demo" });
    await expect(auto(win)).toHaveAttribute("aria-checked", "false");
    await box(win, LOOKUP, "AI").selectOption({ label: "Claude" });
    await box(win, LOOKUP, "Model").selectOption({ label: "Claude Opus" });
    await auto(win).click();
    await expect.poll(kept).toEqual({ cli: "claude", model: "opus", auto: true });
    for (const theme of ["dark", "light"]) {
      await win.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
      for (const [name, id] of [["top", "chat-new-pick"], ["roles", "chat-review-stats"]] as const) {
        await settings(win).locator(`[data-setting="${id}"]`).scrollIntoViewIfNeeded();
        await win.waitForTimeout(400); // the colours fade over
        await win.screenshot({ path: info.outputPath(`${name}-${theme}.png`) });
      }
    }
    // Searching finds the page.
    await settings(win).getByRole("searchbox").fill("second opinion");
    await settings(win).getByRole("button", { name: new RegExp(REVIEW) }).click();
    await expect(box(win, REVIEW, "Model")).toHaveValue("demo-1");
    await settings(win).getByRole("button", { name: "Close", exact: true }).click();
    await expect(settings(win)).toHaveCount(0);

    await studio.send("hand-over ends");
    await expect(win.getByText(/^Fake reply: \d answers, 0 stopped\.$/)).toBeVisible({ timeout: 30_000 });
    const step = win.getByText(/Demo AI · demo-1 \(new session\)/);
    await win.getByText(/^Worked for/).click(); // a turn that is over is folded, and so are its steps
    await win.getByText("1 step", { exact: true }).click();
    await expect(step.first()).toBeVisible();
    await win.screenshot({ path: info.outputPath("step.png") });

    await killStudio(studio);
    app = await startAgain(studio);
    const again = await app.firstWindow();
    await openRoles(again);
    await expect(box(again, REVIEW, "AI")).toHaveValue("acp-demo", { timeout: 30_000 });
    await expect(box(again, REVIEW, "Model")).toHaveValue("demo-1");
    await expect(box(again, "Looks things up", "Model").locator("option:checked")).toHaveText("Claude Opus");
    await expect(auto(again)).toHaveAttribute("aria-checked", "true");
    await box(again, REVIEW, "AI").selectOption({ label: "Same AI as the chat" });
    await expect(box(again, REVIEW, "Model")).toHaveCount(0);
    await expect(settings(again).getByText("goes to Demo AI")).toHaveCount(0);
  } finally {
    await app?.close().catch(() => undefined);
    await studio.dispose();
  }
});
