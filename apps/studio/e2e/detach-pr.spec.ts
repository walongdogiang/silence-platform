// T-259: ⋯ → Detach PR #n takes a PR off one chat at once, and it stays off after Studio starts again.
// The PRs are written into the core's prs.json while Studio is closed; they are merged, so `gh` is never asked.
import { _electron as electron, type ElectronApplication, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, newChatButton, studioDir, test, type Studio } from "./fixtures";

const pr = (repo: string, number: number, sessions: string[]) => ({
  url: `https://github.com/${repo}/pull/${number}`,
  repo,
  number,
  title: `PR ${number}`,
  state: "merged",
  draft: false,
  conflict: false,
  checks: "pass",
  additions: 3,
  deletions: 1,
  sessions,
  linked_at: number,
  checked_at: 1,
});

/** Start Studio again on the same data and profile (the first one must be closed). */
async function reopen(studio: Studio): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await electron.launch({ args: [studioDir, `--user-data-dir=${studio.profileDir}`], env: studio.env });
  return { app, win: await app.firstWindow() };
}

/** The history row of a chat (its open button, PR icon and ⋯). */
const rowOf = (win: Page, title: string) => win.locator("aside.history-panel .history-item").filter({ hasText: title });

async function openMenu(win: Page, title: string) {
  const row = rowOf(win, title);
  await row.hover();
  await row.getByRole("button", { name: "Chat actions" }).click();
  return win.getByRole("menu").getByRole("menuitem", { name: /PR/ });
}

test("Detach PR takes one PR off one chat, also after a restart", async ({ studio }) => {
  test.setTimeout(150_000);
  const ids: string[] = [];
  for (const [i, text] of ["alpha", "bravo", "charlie"].entries()) {
    if (i) {
      await newChatButton(studio.win).click();
      await expect(studio.win.getByRole("main").getByRole("tab")).toHaveCount(i + 1);
    }
    await studio.win.getByRole("textbox", { name: /for skills, @ for context/ }).fill(text);
    await studio.win.getByRole("button", { name: "Send", exact: true }).click();
    await expect(studio.win.getByText(`Fake reply: ${text}`)).toBeVisible();
    const { sessions } = (await studio.win.evaluate(() => window.silence.rpc("session.list", { external: false }))) as { sessions: { session_id: string }[] };
    ids.push(sessions.map((s) => s.session_id).find((id) => !ids.includes(id))!);
  }
  const [alpha, bravo] = ids as [string, string, string];
  await studio.app.close();
  const prsFile = path.join(studio.dataDir, "prs.json");
  writeFileSync(
    prsFile,
    JSON.stringify({ v: 1, prs: [pr("acme/app", 12, [alpha, bravo]), pr("me/app", 7, [alpha]), pr("acme/app", 7, [alpha])] }),
  );

  let { app, win } = await reopen(studio);
  try {
    await expect(rowOf(win, "alpha").getByRole("img", { name: /3 PRs/ })).toBeVisible();
    await expect(await openMenu(win, "charlie")).toHaveText(["Attach PR…"]);
    await win.keyboard.press("Escape");
    await expect(await openMenu(win, "bravo")).toHaveText(["Open PR #12", "Attach PR…", "Detach PR #12"]);
    await win.keyboard.press("Escape");

    // By number; PRs that share one show their repo.
    const items = await openMenu(win, "alpha");
    await expect(items).toHaveText([/^Open PR #\d+$/, "Attach PR…", "Detach PR acme/app#7", "Detach PR me/app#7", "Detach PR #12"]);
    await items.filter({ hasText: "Detach PR #12" }).click();
    await expect(win.getByRole("menu")).toHaveCount(0);
    await expect(win.getByRole("dialog")).toHaveCount(0);
    await expect(rowOf(win, "alpha").getByRole("img", { name: /2 PRs/ })).toBeVisible();
    await expect(rowOf(win, "bravo").getByRole("img", { name: /^#12 / })).toBeVisible();

    // Quit only once the core has written its book: the badge goes a moment before that.
    await expect.poll(() => (JSON.parse(readFileSync(prsFile, "utf8")) as { prs: { number: number; sessions: string[] }[] }).prs.find((p) => p.number === 12)?.sessions).toEqual([bravo]);
    await app.close();
    ({ app, win } = await reopen(studio));
    await expect(rowOf(win, "bravo").getByRole("img", { name: /^#12 / })).toBeVisible();
    await expect(rowOf(win, "alpha").getByRole("img", { name: /2 PRs/ })).toBeVisible();
    await (await openMenu(win, "bravo")).filter({ hasText: "Detach" }).click();
    await expect(rowOf(win, "bravo").getByRole("img", { name: /#12/ })).toHaveCount(0);
  } finally {
    await app.close().catch(() => {});
  }
});
