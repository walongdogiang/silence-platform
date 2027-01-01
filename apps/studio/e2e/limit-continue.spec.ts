// T-415.1: a chat that stopped at its AI's usage limit goes on by itself when the limit resets, once; Cancel and a message of the
// user end that. In Studio, on the phone, and when 5ilence was closed at that time.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, killStudio, launchStudio, startAgain, test, type Studio } from "./fixtures";
import { camera, english, looks, openPhone, rpc } from "./phoneApp";

const PORT = 47705;
const SAY = "Continue where you stopped.";

const asked = (studio: Studio): unknown[] => {
  const dir = path.join(studio.dataDir, "chats");
  return readdirSync(dir).flatMap((id) =>
    readFileSync(path.join(dir, id, "chat.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>).filter((r) => r.type === "user").map((r) => [r.text, r.auto === true]),
  );
};
const bar = (win: Page) => win.locator(".quota-bar", { hasText: "Claude usage limit reached" });
const box = (win: Page) => win.locator("textarea").first();

test("goes on by itself, once, and Cancel stops that", async ({}, info) => {
  test.setTimeout(180_000);
  const studio = await launchStudio({ fakeAi: true });
  try {
    const { win } = studio;
    const shot = camera(win, info);
    await studio.send("limit-12 please");
    await expect(bar(win)).toContainText("continues by itself at", { timeout: 30_000 });
    await expect(box(win), "the message is in the chat, not back in the box").toHaveValue("");
    await box(win).fill("a draft");
    for (const theme of ["dark", "light"]) {
      await win.evaluate((x) => void (document.documentElement.dataset.theme = x), theme);
      await shot(`studio-waits-${theme}`);
    }
    await expect(win.getByText("Sent by 5ilence when the usage limit reset")).toBeVisible({ timeout: 40_000 });
    await expect(bar(win)).toHaveCount(0);
    await expect(win.getByText(`Fake reply: ${SAY}`)).toBeVisible({ timeout: 20_000 });
    await expect(box(win)).toHaveValue("a draft");
    await shot("studio-went-on");
    expect(asked(studio)).toEqual([["limit-12 please", false], [SAY, true]]);

    await studio.send("limit-8 again");
    await bar(win).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(bar(win)).toContainText("resets");
    await expect(bar(win).getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
    await shot("studio-cancelled");
    await win.waitForTimeout(12_000);
    expect(asked(studio)).toHaveLength(3);
    const open = win.locator(".quota-bar", { hasText: "which has reset since" });
    await expect(open).toBeVisible();
    await shot("studio-reset");
    await open.getByRole("button", { name: "Try again" }).click();
    await expect(open).toHaveCount(0);
    await expect.poll(() => asked(studio)).toEqual([["limit-12 please", false], [SAY, true], ["limit-8 again", false], [SAY, false]]);
  } finally {
    await studio.dispose();
  }
});

test("one click goes on with another AI, the one with the most left first, and keeps the draft (T-415.2)", async ({}, info) => {
  test.setTimeout(120_000);
  const studio = await launchStudio({ fakeAi: true });
  try {
    const { win, app } = studio;
    const shot = camera(win, info);
    await studio.send("limit-3000 please");
    await expect(bar(win)).toBeVisible({ timeout: 30_000 });
    const at = Date.now();
    // The fake AIs report no numbers of their own.
    await app.evaluate(({ BrowserWindow }, limits) => BrowserWindow.getAllWindows()[0]!.webContents.send("silence-event", { ai_limits: { limits } }), { claude: { out: { at, resets_at: at + 3_000_000 } }, codex: { use: { at, used: 0.38 } }, agy: { use: { at, used: 0.7 } } });
    const go = bar(win).getByRole("button", { name: /^Continue with/ });
    await expect(go.first()).toHaveText("Continue with Codex · 62% left");
    for (const theme of ["dark", "light"]) {
      await win.evaluate((x) => void (document.documentElement.dataset.theme = x), theme);
      await shot(`studio-switch-${theme}`);
    }
    await box(win).fill("a draft");
    await go.first().click();
    await expect.poll(() => asked(studio), { timeout: 30_000 }).toEqual([["limit-3000 please", false], [SAY, false]]);
    await expect(win.getByRole("button", { name: "AI, model and effort" })).toContainText("Codex");
    await expect(box(win)).toHaveValue("a draft");
    const dir = path.join(studio.dataDir, "chats");
    const last = readdirSync(dir).flatMap((id) => readFileSync(path.join(dir, id, "chat.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>)).filter((r) => r.type === "user").at(-1);
    expect(last?.cli).toBe("codex");
  } finally {
    await studio.dispose();
  }
});

test("5ilence was closed when the limit reset: it goes on when it is opened", async () => {
  test.setTimeout(180_000);
  const studio = await launchStudio({ fakeAi: true });
  let app;
  try {
    await studio.send("limit-10 please");
    await expect(bar(studio.win)).toContainText("continues by itself at", { timeout: 30_000 });
    await killStudio(studio);
    await new Promise((r) => setTimeout(r, 12_000));
    app = await startAgain(studio);
    await app.firstWindow();
    await expect.poll(() => asked(studio), { timeout: 60_000 }).toEqual([["limit-10 please", false], [SAY, true]]);
  } finally {
    await app?.close().catch(() => {});
    await studio.dispose();
  }
});

test("on the phone: when it goes on, and both buttons", async ({}, info) => {
  test.setTimeout(240_000);
  const studio = await launchStudio({ fakeAi: true, env: { SILENCE_REMOTE_PORT: String(PORT) } });
  try {
    const { win } = studio;
    await studio.send("limit-3000 please");
    await expect(bar(win)).toBeVisible({ timeout: 30_000 });
    await rpc(win, "phone.set", { allow: studio.repo });
    const { page } = await openPhone(studio, PORT, { lang: "vi" });
    const seen = looks(page, camera(page, info));
    const line = page.locator(".line", { hasText: "tự chạy tiếp lúc" });
    await expect(line).toHaveCount(1, { timeout: 20_000 });
    await seen("phone-list");
    await line.locator(".go").click();
    await expect(page.getByText("Claude đã hết hạn mức · tự chạy tiếp lúc")).toBeVisible();
    expect(await english(page)).toEqual([]);
    await seen("phone-chat");
    await page.getByRole("button", { name: "Không tự chạy" }).click();
    await expect(page.getByRole("button", { name: "Không tự chạy" })).toHaveCount(0);
    await expect(bar(win), "Studio hears of it").toContainText("resets", { timeout: 20_000 });
    await seen("phone-cancelled");
    await page.getByRole("button", { name: "Chạy tiếp", exact: true }).click();
    await expect(page.locator(".bubble", { hasText: "Làm tiếp từ chỗ bị ngắt." })).toBeVisible({ timeout: 30_000 });
    await expect(bar(win)).toHaveCount(0, { timeout: 20_000 });
  } finally {
    await studio.dispose();
  }
});
