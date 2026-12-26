// T-351.1: the open chat's PRs at the top of the history column, at the size of a small laptop screen.
// The states are sent to the window as main sends them (`pr_changed`), so GitHub is never asked; Detach runs in the
// real core, on merged PRs written into prs.json while Studio is closed.
import { _electron as electron, type ElectronApplication, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { expect, newChatButton, studioDir, test } from "./fixtures";

type Over = Record<string, unknown>;
const pr = (number: number, session: string, over: Over = {}) => ({
  url: `https://github.com/acme/app/pull/${number}`,
  repo: "acme/app",
  number,
  title: `feat(studio): a rather long title that does not fit in the column ${number}`,
  state: "open",
  draft: false,
  conflict: false,
  checks: "pass",
  additions: 2456,
  deletions: 202,
  sessions: [session],
  linked_at: number,
  checked_at: Date.now(),
  ...over,
});

const block = (win: Page) => win.getByRole("region", { name: "Changes" });
const rows = (win: Page) => block(win).locator(".chat-pr");
const show = (app: ElectronApplication, prs: unknown[]) =>
  app.evaluate(({ BrowserWindow }, list) => BrowserWindow.getAllWindows()[0]!.webContents.send("silence-event", { pr_changed: { prs: list } }), prs);

async function chatIds(win: Page): Promise<string[]> {
  const { sessions } = (await win.evaluate(() => window.silence.rpc("session.list", { external: false }))) as { sessions: { session_id: string }[] };
  return sessions.map((s) => s.session_id);
}

test("the Changes block shows each PR's state and leaves the chat list its room", async ({ studio }, info) => {
  const { win, app } = studio;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1366, 728));
  await studio.send("alpha");
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  await expect(block(win)).toHaveCount(0);
  const [id] = (await chatIds(win)) as [string];

  await show(app, [
    pr(9, id, { conflict: true, checks: "fail", failed_checks: ["studio-e2e (Playwright, fake AI, 1/2)", "unit"] }),
    pr(8, id, { checks: "pending" }),
    pr(7, id),
    pr(6, id, { draft: true }),
    pr(5, id, { state: "merged" }),
    pr(4, id, { state: "closed" }),
    pr(3, id, { state: "merged" }),
    pr(2, id, { state: "merged" }),
    pr(99, "another-chat"),
  ]);
  await expect(rows(win)).toHaveCount(3);
  await expect(rows(win).nth(0)).toContainText("Merge conflicts");
  await expect(rows(win).nth(0)).toContainText("CI failed (2): studio-e2e (Playwright, fake AI, 1/2)");
  await expect(rows(win).nth(1).getByRole("img", { name: "CI running" })).toBeVisible();
  await expect(rows(win).nth(2)).toContainText("+2,456");
  await win.screenshot({ path: info.outputPath("three.png") });
  const theme = await win.evaluate(() => {
    const el = document.querySelector<HTMLElement>("[data-theme]")!;
    const was = el.dataset.theme!;
    el.dataset.theme = "light";
    return was;
  });
  await win.screenshot({ path: info.outputPath("light.png") });
  await win.evaluate((was) => void (document.querySelector<HTMLElement>("[data-theme]")!.dataset.theme = was), theme);

  await block(win).getByRole("button", { name: "Show 5 more" }).click();
  await expect(rows(win)).toHaveCount(8);
  await win.screenshot({ path: info.outputPath("all.png") });
  const room = await win.evaluate(() => {
    const el = (s: string) => document.querySelector<HTMLElement>(s)!;
    const [b, list, panel] = [el(".chat-overview"), el(".history-list"), el(".history-panel")];
    return { wide: b.scrollWidth - b.clientWidth, block: b.offsetHeight / panel.clientHeight, list: list.offsetHeight };
  });
  expect(room.wide).toBeLessThanOrEqual(0);
  expect(room.block).toBeLessThanOrEqual(0.51);
  expect(room.list).toBeGreaterThan(150);

  // Folded: how many, and that one needs a look; kept for the next chat.
  await block(win).getByRole("button", { name: /^Changes/ }).click();
  await expect(rows(win)).toHaveCount(0);
  await expect(block(win)).toContainText("8 PRs");
  await expect(block(win).getByRole("img", { name: /conflict or failed CI/ })).toBeVisible();
  await newChatButton(win).click();
  await expect(block(win)).toHaveCount(0);
});

test("⋯ of a PR: copy link, and Detach takes it off the chat and its badge", async ({ studio }, info) => {
  test.setTimeout(120_000);
  await studio.send("alpha");
  await expect(studio.win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  const [id] = (await chatIds(studio.win)) as [string];
  await studio.app.close();
  writeFileSync(path.join(studio.dataDir, "prs.json"), JSON.stringify({ v: 1, prs: [pr(12, id, { state: "merged" }), pr(7, id, { state: "merged" })] }));

  const app = await electron.launch({ args: [studioDir, `--user-data-dir=${studio.profileDir}`], env: studio.env });
  try {
    const win = await app.firstWindow();
    const row = win.locator("aside.history-panel .history-item").filter({ hasText: "alpha" });
    await row.locator(".history-open").click();
    await expect(rows(win)).toHaveCount(2);

    // The user's clipboard is left alone.
    await win.evaluate(() => {
      navigator.clipboard.writeText = async (t) => void (document.body.dataset.copied = t);
    });
    const more = block(win).getByRole("button", { name: "Actions for #12" });
    await more.click();
    // A merged PR is not read again: no Refresh.
    await expect(win.getByRole("menu").getByRole("menuitem")).toHaveText(["Open on GitHub", "View changes on GitHub", "Copy link", "Detach from this chat"]);
    await win.screenshot({ path: info.outputPath("menu.png") });
    await win.getByRole("menuitem", { name: "Copy link" }).click();
    await expect(rows(win).first()).toContainText("Link copied");
    await expect(more).toBeFocused();
    expect(await win.evaluate(() => document.body.dataset.copied)).toBe("https://github.com/acme/app/pull/12");

    await more.click();
    await win.getByRole("menuitem", { name: "Detach from this chat" }).click();
    await expect(rows(win)).toHaveCount(1);
    await expect(row.getByRole("button", { name: /^#7 / })).toBeVisible();
  } finally {
    await app.close().catch(() => {});
  }
});
