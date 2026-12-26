// T-351.5: archiving a chat by hand while something runs in it asks first, and really stops it in the core.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const history = (win: Page) => win.locator("aside.history-panel");
const row = (win: Page) => history(win).locator(".history-item");
const ask = (win: Page) => win.getByRole("alertdialog", { name: "Stop and archive?" });
const archivedGroup = (win: Page) => history(win).getByRole("button", { name: /^Archived/ });

async function choose(win: Page, item: RegExp): Promise<void> {
  await row(win).first().hover();
  await row(win).first().locator(".history-more").click();
  await win.getByRole("menuitem", { name: item }).click();
}

const inCore = (win: Page) =>
  win.evaluate(async () => {
    const { sessions } = (await window.silence.rpc("session.list", { external: false })) as { sessions: { session_id: string; archived: boolean }[] };
    const chat = sessions.find((s) => s.archived) ?? sessions.at(-1)!;
    const { running } = (await window.silence.rpc("session.pending")) as { running: { session_id: string }[] };
    const o = (await window.silence.rpc("session.overview", { session_id: chat.session_id })) as { background?: { running: unknown[] } };
    return { archived: chat.archived, turns: running.length, commands: o.background?.running.length ?? 0 };
  });

test("a turn runs: every way to archive asks first; Cancel changes nothing", async ({ studio }, info) => {
  const { win } = studio;
  await studio.send("slow");
  await expect(win.getByText("Running a slow command.")).toBeVisible();
  const stop = win.getByRole("button", { name: /^Stop/ }).first();

  await choose(win, /^Archive/);
  await expect(ask(win)).toContainText("is still running");
  await expect(ask(win).getByRole("button", { name: "Cancel" })).toBeFocused();
  await win.screenshot({ path: info.outputPath("ask.png") });
  await win.keyboard.press("Escape");
  await expect(ask(win)).toHaveCount(0);
  await expect(stop).toBeVisible();
  expect(await inCore(win)).toEqual({ archived: false, turns: 1, commands: 0 });

  // The delete dialog's way out asks the same.
  await choose(win, /^Delete/);
  await win.getByRole("button", { name: "Archive instead" }).click();
  await ask(win).getByRole("button", { name: "Cancel" }).click();
  await expect(stop).toBeVisible();

  // The menu of the tab, by its key.
  await win.getByRole("main").getByRole("tab").first().click({ button: "right" });
  await win.keyboard.press("a");
  await ask(win).getByRole("button", { name: "Stop and archive" }).click();
  await expect(archivedGroup(win)).toHaveText(/Archived \(1\)/, { timeout: 20_000 });
  await expect.poll(() => inCore(win)).toEqual({ archived: true, turns: 0, commands: 0 });
});

test("only a background command runs: it asks and stops the command; a chat at rest is archived at once", async ({ studio }) => {
  const { win } = studio;
  await studio.send("dev-server");
  await expect.poll(async () => (await inCore(win)).commands, { timeout: 20_000 }).toBe(1);
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  // Also after the page was loaded again.
  await win.reload();
  await expect(row(win)).toHaveCount(1);
  await expect(win.getByRole("region", { name: "Background tasks" })).toBeVisible({ timeout: 20_000 });

  await choose(win, /^Archive/);
  await ask(win).getByRole("button", { name: "Stop and archive" }).click();
  await expect(archivedGroup(win)).toHaveText(/Archived \(1\)/, { timeout: 20_000 });
  await expect.poll(() => inCore(win)).toEqual({ archived: true, turns: 0, commands: 0 });

  await archivedGroup(win).click();
  await row(win).first().locator(".history-open").click();
  await expect(archivedGroup(win)).toHaveCount(0);
  await choose(win, /^Archive/);
  await expect(archivedGroup(win)).toHaveText(/Archived \(1\)/);
  await expect(ask(win)).toHaveCount(0);
});
