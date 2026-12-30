// T-381: Studio and the core show and count the same messages, after a CLI that hangs in a rewind or a fork, after the page was
// loaded again in the middle of a rewind, after 5ilence was killed before Chromium wrote the chat list to the disk, and when a
// message is sent before the core is up.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, killStudio, launchStudio, openOnlyChat, startAgain, test, type Studio } from "./fixtures";

/** The user's messages the core has, one list for each chat with a message. */
const inCore = (studio: Studio): string[][] => {
  const dir = path.join(studio.dataDir, "chats");
  return readdirSync(dir)
    .map((id) => readFileSync(path.join(dir, id, "chat.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { type: string; text: string }))
    .map((rs) => rs.filter((r) => r.type === "user").map((r) => r.text))
    .filter((x) => x.length > 0)
    .sort((a, b) => a.length - b.length);
};
const said = (win: Page, text: string) => win.getByRole("main").getByText(text, { exact: true });
const veil = (win: Page) => win.locator(".busy-veil");
const send = (win: Page) => win.getByRole("button", { name: "Send", exact: true });

async function two(studio: Studio, second: string): Promise<void> {
  await studio.send("hello");
  await expect(said(studio.win, "Fake reply: hello")).toBeVisible();
  await studio.send(second);
  await expect(said(studio.win, `Fake reply: ${second}`)).toBeVisible();
  await expect(studio.win.getByText(/^Worked for/)).toHaveCount(2);
}

async function rewindAll(win: Page): Promise<void> {
  await said(win, "hello").click({ button: "right" });
  await win.getByRole("menuitem", { name: /^Rewind to here/ }).click();
  await win.getByRole("button", { name: "Rewind", exact: true }).click();
}

test("a CLI that hangs in a rewind or a fork: the window is free again, the chat says so and goes on", async () => {
  test.setTimeout(120_000);
  const studio = await launchStudio({ fakeAi: true, env: { SILENCE_E2E_CUT_MS: "3000" } });
  const { win } = studio;
  const note = win.getByText(/Claude could not go on in its session: .*did not answer within 3 seconds\. Your next message starts a new one/);
  try {
    await two(studio, "start-hangs");
    await rewindAll(win);
    await expect(veil(win)).toBeVisible();
    await expect(note).toBeVisible();
    await expect(veil(win)).toHaveCount(0);
    await expect(said(win, "Fake reply: hello")).toHaveCount(0);
    expect(inCore(studio)).toEqual([]);

    await studio.send("again start-hangs");
    await expect(said(win, "Fake reply: again start-hangs")).toBeVisible();
    await expect(win.getByText(/^Worked for/)).toHaveCount(1);
    await said(win, "Fake reply: again start-hangs").hover(); // its actions show on hover
    await win.getByRole("main").getByRole("button", { name: "Fork chat" }).click();
    await expect(veil(win)).toBeVisible();
    await expect(veil(win)).toHaveCount(0);
    await expect(win.locator(".history-item")).toHaveCount(2);
    await expect(note.last()).toBeVisible();
    await studio.send("on");
    await expect(win.getByText(/^Fake reply: [^]*on$/).last()).toBeVisible();
    await expect.poll(() => inCore(studio)).toEqual([["again start-hangs"], ["again start-hangs", "on"]]);
  } finally {
    await studio.dispose();
  }
});

test("the page is loaded again in the middle of a rewind: it shows what is left", async () => {
  test.setTimeout(120_000);
  const studio = await launchStudio({ fakeAi: true });
  const { win } = studio;
  try {
    await two(studio, "start-lags");
    await rewindAll(win);
    await expect(veil(win)).toBeVisible();
    await win.reload();
    await expect(said(win, "Fake reply: hello")).toBeVisible();
    await expect(said(win, "Fake reply: hello")).toHaveCount(0);
    await expect(said(win, "start-lags")).toHaveCount(0);
    expect(inCore(studio)).toEqual([]);
    await win.locator("textarea").first().fill("next");
    await send(win).click();
    await expect(said(win, "Fake reply: next")).toBeVisible();
    await expect(said(win, "next")).toHaveCount(1);
    expect(inCore(studio)).toEqual([["next"]]);
  } finally {
    await studio.dispose();
  }
});

test("killed right after an answer: every message is there again, once; a chat deleted a moment ago is not", async () => {
  test.setTimeout(180_000);
  const studio = await launchStudio({ fakeAi: true });
  let app;
  try {
    await two(studio, "second");
    await killStudio(studio);
    app = await startAgain(studio);
    let win = await app.firstWindow();
    await openOnlyChat(win);
    for (const text of ["hello", "Fake reply: hello", "second", "Fake reply: second"]) await expect(said(win, text)).toHaveCount(1, { timeout: 60_000 });
    await expect(win.locator(".history-item")).toHaveCount(1);
    expect(inCore(studio)).toEqual([["hello", "second"]]);

    // It goes on in the same chat, with the same count.
    await win.locator("textarea").first().fill("third");
    await send(win).click();
    await expect(said(win, "Fake reply: third")).toBeVisible();
    expect(inCore(studio)).toEqual([["hello", "second", "third"]]);

    // Quit while the delete can still be undone: the core has the chat, the user does not want it.
    await win.locator(".history-item").hover();
    await win.locator(".history-item .history-more").click();
    await win.getByRole("menuitem", { name: /^Delete/ }).click();
    await win.getByRole("alertdialog").getByRole("button", { name: /^Delete/ }).click();
    await expect(win.locator(".history-item")).toHaveCount(0);
    await win.waitForTimeout(1_000);
    await app.close();
    app = await startAgain(studio);
    win = await app.firstWindow();
    await expect(win.getByText("No chats yet.")).toBeVisible({ timeout: 30_000 });
    await win.waitForTimeout(3_000);
    await expect(win.locator(".history-item")).toHaveCount(0);
  } finally {
    await app?.close().catch(() => {});
    await studio.dispose();
  }
});

test("a message sent before the core is up goes on in the same chat", async () => {
  test.setTimeout(120_000);
  const studio = await launchStudio({ fakeAi: true });
  let app;
  try {
    await two(studio, "second");
    await studio.app.close();
    studio.env.SILENCE_E2E_CORE_DELAY_MS = "4000";
    app = await startAgain(studio);
    const win = await app.firstWindow();
    await openOnlyChat(win);
    await expect(said(win, "Fake reply: second")).toBeVisible();
    await win.locator("textarea").first().fill("third");
    await send(win).click();
    await expect(said(win, "Fake reply: third")).toBeVisible({ timeout: 30_000 });
    expect(inCore(studio)).toEqual([["hello", "second", "third"]]);
  } finally {
    await app?.close().catch(() => {});
    await studio.dispose();
  }
});

test("a long chat of an earlier run whose cache ran out: the line says so, and its button sums the chat up (T-387)", async () => {
  test.setTimeout(180_000);
  const studio = await launchStudio({ fakeAi: true });
  let app;
  try {
    await two(studio, "cached two");
    await studio.app.close();
    const dir = path.join(studio.dataDir, "chats");
    const file = readdirSync(dir).map((id) => path.join(dir, id, "chat.jsonl")).find((f) => readFileSync(f, "utf8").includes('"type":"cache"'))!;
    writeFileSync(file, readFileSync(file, "utf8").replace(/("type":"cache"[^\n]*?"at":)\d+/g, `$1${Date.now() - 2 * 3_600_000}`));
    app = await startAgain(studio);
    const win = await app.firstWindow();
    await openOnlyChat(win);
    const line = win.getByText("This chat has rested for a while: Claude will read about 208K tokens again with your next message.");
    await expect(line).toBeVisible({ timeout: 60_000 });
    await win.screenshot({ path: test.info().outputPath("cache-expired.png") });
    await win.getByRole("button", { name: "Summarize older messages…" }).click();
    await win.getByRole("dialog").getByRole("button", { name: "Summarize", exact: true }).click();
    await expect(win.getByText(/^Summarized conversation/)).toBeVisible({ timeout: 60_000 });
    await expect(said(win, "cached two")).toBeVisible();
    await expect(line).toHaveCount(0);
  } finally {
    await app?.close().catch(() => {});
    await studio.dispose();
  }
});
