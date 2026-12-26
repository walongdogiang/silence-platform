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

test("Auto-archive (T-351.4): off at first, kept over a restart, waits for the turn, and leaves a chat alone that was opened again", async ({ studio }, info) => {
  test.setTimeout(180_000);
  await studio.send("alpha");
  await expect(studio.win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  const [id] = (await chatIds(studio.win)) as [string];
  const toggle = (win: Page) => win.getByRole("menuitemcheckbox", { name: "Auto-archive on merge or close" });
  const openMenu = (win: Page) => block(win).getByRole("button", { name: "Actions for #7" }).click();

  await show(studio.app, [pr(7, id)]);
  await openMenu(studio.win);
  await expect(toggle(studio.win)).toHaveAttribute("aria-checked", "false");
  await toggle(studio.win).click();
  await expect(toggle(studio.win)).toHaveAttribute("aria-checked", "true");
  await studio.win.screenshot({ path: info.outputPath("switch.png") });
  await studio.app.close();
  writeFileSync(path.join(studio.dataDir, "prs.json"), JSON.stringify({ v: 1, prs: [pr(7, id)] }));

  const app = await electron.launch({ args: [studioDir, `--user-data-dir=${studio.profileDir}`], env: studio.env });
  try {
    const win = await app.firstWindow();
    const history = win.locator("aside.history-panel");
    const row = history.locator(".history-item").filter({ hasText: "alpha" });
    const group = history.getByRole("button", { name: /^Archived/ });
    const inCore = async () => {
      const { sessions } = (await win.evaluate(() => window.silence.rpc("session.list", { external: false }))) as { sessions: { session_id: string; archived: boolean }[] };
      return sessions.find((s) => s.session_id === id)?.archived;
    };
    await row.locator(".history-open").click();
    // The core has tried to read the PR and failed (no GitHub here): it says nothing more, so what `show` sends stays.
    await expect(rows(win).first()).toContainText("Could not refresh");
    await openMenu(win);
    await expect(toggle(win)).toHaveAttribute("aria-checked", "true");
    await win.keyboard.press("Escape");

    await win.getByRole("textbox", { name: /for skills, @ for context/ }).fill("slow beta");
    await win.getByRole("button", { name: "Send", exact: true }).click();
    const stop = win.getByRole("button", { name: /^Stop/ }).first();
    await expect(stop).toBeVisible();
    await show(app, [pr(7, id, { state: "merged" })]);
    await expect(rows(win).first()).toContainText("Merged");
    await win.waitForTimeout(1000);
    await expect(stop).toBeVisible();
    await expect(group).toHaveCount(0);

    // The chat pane is hidden, and the user types somewhere else while the blank chat that takes its place starts.
    const pane = win.getByRole("button", { name: /^(Show|Hide) Chat Workspace/ });
    await stop.click();
    await pane.click();
    await expect.poll(inCore, { timeout: 45_000 }).toBe(true);
    const filter = win.getByPlaceholder("Filter files");
    await filter.pressSequentially("zzz zzz zzz zzz", { delay: 200 });
    await expect(filter).toBeFocused();
    await expect(filter).toHaveValue("zzz zzz zzz zzz");
    await expect(win.getByRole("textbox", { name: /for skills, @ for context/ })).toHaveCount(0);
    await filter.fill("");
    await pane.click();
    await expect(group).toHaveText(/Archived \(1\)/);
    await expect(row).toHaveCount(0);
    const notice = win.getByRole("status").filter({ hasText: "pull requests are merged or closed" });
    await expect(notice).toBeVisible();
    expect(await inCore()).toBe(true);
    await win.screenshot({ path: info.outputPath("archived.png") });

    await notice.getByRole("button", { name: "Open" }).click();
    await expect(rows(win)).toHaveCount(1);
    await expect(group).toHaveCount(0);
    await expect(notice).toHaveCount(0);
    await expect.poll(inCore).toBe(false);
    await show(app, [pr(7, id, { state: "merged", title: "read again" })]);
    await expect(rows(win).first()).toContainText("read again");
    await win.waitForTimeout(1500);
    await expect(group).toHaveCount(0);
    // Another PR counts again; a draft in the box keeps the chat until it is gone.
    const box = win.getByRole("textbox", { name: /for skills, @ for context/ });
    await box.fill("half a thought");
    await show(app, [pr(7, id, { state: "merged" }), pr(8, id, { state: "closed" })]);
    await expect(rows(win)).toHaveCount(2);
    await win.waitForTimeout(1000);
    await expect(group).toHaveCount(0);
    // So does typing in the terminal (one for all chats), and a name being typed, also when it ends without a change.
    await win.keyboard.press("Control+j");
    const shell = win.locator(".xterm-helper-textarea");
    await shell.focus();
    await box.evaluate((el: HTMLTextAreaElement) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, "");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(box).toHaveValue("");
    await win.waitForTimeout(3000);
    await expect(shell).toBeFocused();
    await expect(group).toHaveCount(0);
    await box.fill("again");
    await win.keyboard.press("Control+j"); // the history column may be folded beside the pane
    await row.hover();
    await row.locator(".history-more").click();
    await win.getByRole("menuitem", { name: "Rename" }).click();
    const name = history.locator(".history-rename input");
    await expect(name).toBeFocused();
    await box.evaluate((el: HTMLTextAreaElement) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, "");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(box).toHaveValue("");
    await win.waitForTimeout(1000);
    await expect(name).toBeFocused();
    await expect(group).toHaveCount(0);
    await name.press("Escape");
    await expect(group).toHaveText(/Archived \(1\)/);

    // Opened again at once, before the blank chat that takes its place is ready: it keeps the front, and what is typed in it.
    await group.click();
    await row.locator(".history-open").click();
    await box.fill("typed at once");
    await win.waitForTimeout(4000);
    await expect(box).toHaveValue("typed at once");
    await expect(rows(win)).toHaveCount(2);
    // The file picker of Windows is outside the page.
    await show(app, [pr(7, id, { state: "merged" }), pr(8, id, { state: "closed" }), pr(9, id, { state: "merged" })]);
    const [picker] = await Promise.all([win.waitForEvent("filechooser"), win.locator("input[type=file]").first().evaluate((el: HTMLInputElement) => el.click())]);
    await box.fill("");
    await win.waitForTimeout(3000);
    await expect(rows(win)).toHaveCount(3);
    await picker.setFiles([]);
    await win.locator("input[type=file]").first().dispatchEvent("cancel");
    await expect(history.getByRole("button", { name: /^Archived/ })).toBeVisible();
  } finally {
    await app.close().catch(() => {});
  }
});
