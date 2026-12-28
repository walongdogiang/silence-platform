// T-359: 5ilence goes away in the middle of a turn (power cut, crash). Opened again, the chat says so, in Studio and on the
// phone, and one click lets the AI go on in the same chat.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, killStudio, launchStudio, openOnlyChat, startAgain, test, type Studio } from "./fixtures";
import { camera, english, looks, openPhone, rpc } from "./phoneApp";

const PORT = 47697;

const records = (studio: Studio): Array<Record<string, unknown>> => {
  const dir = path.join(studio.dataDir, "chats");
  return readdirSync(dir).flatMap((id) => readFileSync(path.join(dir, id, "chat.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>));
};

/** A chat with one answer, then a turn that is cut off once Chromium has written the page's storage down. */
async function cutOff(studio: Studio): Promise<void> {
  await studio.send("hello");
  await expect(studio.win.getByText("Fake reply: hello")).toBeVisible({ timeout: 30_000 });
  await studio.send("slow");
  await expect(studio.win.getByText("Running a slow command.")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => records(studio).filter((r) => r.type === "assistant").length).toBe(2);
  await studio.win.waitForTimeout(7_000);
  await killStudio(studio);
}

const bar = (win: Page) => win.getByText("Interrupted: 5ilence closed before Claude finished.");
const row = (win: Page) => win.locator(".history-item");
/** What the chat's card says; the chat 5ilence starts with is the open one, so its row has no dot (T-372.3). */
const card = async (win: Page) => {
  await win.mouse.move(900, 300);
  await row(win).locator(".history-open").hover();
  return win.locator(".chat-card");
};

test("a chat cut off by a power cut says so, and goes on with one click", async ({}, info) => {
  test.setTimeout(180_000);
  const studio = await launchStudio({ fakeAi: true });
  let app;
  try {
    await cutOff(studio);
    app = await startAgain(studio);
    const win = await app.firstWindow();
    const shot = camera(win, info);
    // The start screen says it, of whichever project.
    const since = win.getByRole("region", { name: "Since you were last here" });
    await expect(since.getByRole("button")).toContainText("Interrupted", { timeout: 60_000 });
    await shot("studio-start");
    await since.getByRole("button").click();
    await expect(bar(win)).toBeVisible();
    await expect(since).toHaveCount(0);
    await expect(await card(win)).toContainText("Interrupted");
    await shot("studio-list");
    await row(win).locator(".history-open").click();
    await expect(bar(win)).toBeVisible();
    await expect(win.getByText("Running a slow command.")).toBeVisible();
    for (const theme of ["dark", "light"]) {
      await win.evaluate((x) => void (document.documentElement.dataset.theme = x), theme);
      await shot(`studio-${theme}`);
    }
    // What is being written stays in the box.
    await win.locator("textarea").first().fill("a draft");
    await win.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(bar(win)).toHaveCount(0);
    await expect(await card(win)).not.toContainText("Interrupted");
    await expect(win.getByText("Continue where you stopped.", { exact: true })).toBeVisible();
    await expect(win.locator("textarea").first()).toHaveValue("a draft");
    await expect.poll(() => records(studio).filter((r) => r.type === "user").map((r) => [r.turn, r.text])).toEqual([[1, "hello"], [2, "slow"], [3, "Continue where you stopped."]]);
    expect(records(studio).find((r) => r.type === "turn_end" && r.turn === 2)).toMatchObject({ stop: "lost" });
  } finally {
    await app?.close().catch(() => {});
    await studio.dispose();
  }
});

test("on the phone: in the list, and goes on from there", async ({}, info) => {
  test.setTimeout(240_000);
  const studio = await launchStudio({ fakeAi: true, env: { SILENCE_REMOTE_PORT: String(PORT) } });
  let app;
  try {
    await cutOff(studio);
    app = await startAgain(studio);
    const win = await app.firstWindow();
    await openOnlyChat(win);
    await expect(bar(win)).toBeVisible({ timeout: 60_000 });
    await rpc(win, "phone.set", { allow: studio.repo });
    const { page, calls } = await openPhone({ ...studio, app, win }, PORT, { lang: "vi" });
    const seen = looks(page, camera(page, info));
    const line = page.locator(".line", { hasText: "Bị ngắt giữa chừng" });
    await expect(line).toHaveCount(1, { timeout: 20_000 });
    await seen("phone-list");
    await line.locator(".go").click();
    const go = page.getByRole("button", { name: "Chạy tiếp" });
    await expect(go).toBeVisible();
    expect(await english(page)).toEqual([]);
    await seen("phone-chat");
    await go.click();
    await expect(page.locator(".bubble", { hasText: "Làm tiếp từ chỗ bị ngắt." })).toBeVisible({ timeout: 30_000 });
    await expect(go).toHaveCount(0);
    expect(calls.filter((c) => c.method === "session.prompt")).toHaveLength(1);
    await expect(bar(win), "Studio hears of it").toHaveCount(0, { timeout: 20_000 });
  } finally {
    await app?.close().catch(() => {});
    await studio.dispose();
  }
});
