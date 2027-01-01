// T-372.7: the AIs that work for a chat's AI stand under its row in the list; one can be read, and stopped by itself. They have no
// cards (T-416); one of the chat is never out of sight without a word while a child is read.
import type { Page } from "@playwright/test";
import { blankChat, expect, newChatButton, test, type Studio } from "./fixtures";

const rows = (win: Page) => win.locator("aside.history-panel [data-ai]");
const open = (win: Page, i = 0) => rows(win).nth(i).locator(".history-open").click();
const view = (win: Page) => win.getByRole("region", { name: /Claude · Review the login fix/ });
const card = (win: Page) => win.locator(".perm-dock");
const stopIn = async (win: Page, i: number) => {
  await rows(win).nth(i).hover();
  await rows(win).nth(i).getByRole("button", { name: /^Stop Claude/ }).click();
};
const reply = (win: Page, text: string) => win.getByText(`Fake reply: ${text}`, { exact: true });

async function shots(studio: Studio, name: string, to: (file: string) => string) {
  for (const theme of ["dark", "light"]) {
    await studio.win.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await studio.win.waitForTimeout(400); // the colours fade over
    await studio.win.screenshot({ path: to(`${name}-${theme}.png`) });
  }
  await studio.win.evaluate(() => (document.documentElement.dataset.theme = "dark"));
}

test("a child stands under its chat, is read as it works, and goes when it is done", async ({ studio }, info) => {
  const { win } = studio;
  await studio.send("hand-over ends");
  await expect(rows(win)).toHaveCount(1, { timeout: 20_000 });
  await expect(rows(win)).toContainText("Claude · Review the login fix");
  // Opened late: what it said before is there too. Only its own row is marked as open.
  await open(win);
  await expect(win.locator(".history-item.active")).toHaveCount(1);
  await expect(rows(win)).toHaveClass(/active/);
  await expect(view(win).getByText("Looking at the change.")).toBeVisible();
  await expect(view(win).getByRole("status").first()).toHaveText("Works for this chat's AI, read only");
  await expect(win.locator(".composer textarea")).toHaveCount(0);
  await shots(studio, "view", (f) => info.outputPath(f));
  await expect(view(win).getByText("No bugs found.")).toBeVisible();
  await expect(view(win).getByText("Finished. Its answer is in the chat.")).toBeVisible();
  // The row stays while it is open, and goes with it.
  await win.mouse.move(700, 5);
  await expect(rows(win)).toHaveCount(1);
  await view(win).getByRole("button", { name: /^Back to/ }).click();
  await expect(rows(win)).toHaveCount(0);
  await expect(reply(win, "1 answers, 0 stopped.")).toBeVisible();
  await expect(win.locator(".composer textarea")).toBeFocused();
});

test("stopping one leaves the other and the chat running; a page loaded again still shows it", async ({ studio }, info) => {
  const { win } = studio;
  await studio.send("hand-over reads reads");
  await expect(rows(win)).toHaveCount(2, { timeout: 20_000 });
  // From another chat too.
  await newChatButton(win).click();
  await expect(blankChat(win)).toBeVisible();
  await expect(rows(win)).toHaveCount(2);
  await win.reload();
  await expect(rows(win)).toHaveCount(2, { timeout: 30_000 });
  await rows(win).nth(0).hover();
  for (const width of [180, 420, 220]) {
    await win.locator("aside.history-panel").evaluate((e, w) => (e.style.width = `${w}px`), width);
    await win.locator("aside.history-panel").screenshot({ path: info.outputPath(`list-${width}.png`) });
  }
  // A folded project hides them with their chat.
  await win.locator(".history-head-name").first().click();
  await expect(rows(win)).toHaveCount(0);
  await win.locator(".history-head-name").first().click();
  await expect(rows(win)).toHaveCount(2);
  await stopIn(win, 0);
  // It stays under the pointer: the next click must not hit another row.
  await expect(rows(win).nth(0)).toHaveClass(/over/);
  await expect(rows(win)).toHaveCount(2);
  await win.mouse.move(700, 5);
  await expect(rows(win)).toHaveCount(1);
  // Read, and stopped from there.
  await open(win);
  await expect(view(win).getByText("Looking at the change.")).toBeVisible();
  await view(win).getByRole("button", { name: "Stop", exact: true }).click();
  await expect(view(win).getByText("Stopped", { exact: true })).toBeVisible();
  await view(win).getByRole("button", { name: /^Back to/ }).click();
  await expect(rows(win)).toHaveCount(0);
  await expect(reply(win, "0 answers, 2 stopped.")).toBeVisible();
});

test("a child that wants what needs the user gets no card: it goes on without it, and so does the chat (T-416)", async ({ studio }) => {
  const { win } = studio;
  await studio.send("hand-over asks asks");
  await expect(reply(win, "2 answers, 0 stopped.")).toBeVisible({ timeout: 20_000 }); // nobody clicked anything
  await expect(card(win)).toHaveCount(0);
});

test("a card of the chat is told while a child is read", async ({ studio }, info) => {
  const { win } = studio;
  await studio.send("hand-over reads self");
  await expect(rows(win)).toHaveCount(1, { timeout: 20_000 });
  await expect(card(win)).toBeVisible();
  await open(win);
  await expect(view(win).getByRole("alert")).toContainText("is waiting for you");
  await shots(studio, "waits", (f) => info.outputPath(f));
  // Not on screen, so Esc is not for it.
  await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await win.keyboard.press("Escape");
  await expect(view(win).getByRole("alert")).toBeVisible();
  await view(win).getByRole("button", { name: "Open chat" }).click();
  await expect(card(win)).toBeVisible();
  // A child that ends leaves the card of the chat as it is.
  await stopIn(win, 0);
  await win.mouse.move(700, 5);
  await expect(rows(win)).toHaveCount(0);
  await expect(card(win)).toBeVisible();
  await card(win).getByRole("button", { name: /^Allow/ }).first().click();
  await expect(reply(win, "0 answers, 1 stopped.")).toBeVisible();
});

test("a chat that moves up in the list leaves the name being typed in another as it is", async ({ studio }) => {
  const { win } = studio;
  await studio.send("hand-over reads");
  await expect(rows(win)).toHaveCount(1, { timeout: 20_000 });
  await newChatButton(win).click();
  await expect(blankChat(win)).toBeVisible();
  await studio.send("hello");
  await expect(reply(win, "hello")).toBeVisible();
  await expect(win.getByText(/^Worked for/)).toBeVisible(); // its turn is over: the other chat ends later
  const names = win.locator("aside.history-panel [data-chat]");
  await expect(names.first()).toContainText("Hello");
  await names.first().locator(".history-open").dblclick();
  const box = win.locator("aside.history-panel").getByRole("textbox");
  await box.fill("Half a na");
  // The other chat ends its turn now. Not by a click, which would end the renaming.
  await win.evaluate(async () => {
    const rpc = (window as unknown as { silence: { rpc: (m: string, p?: unknown) => Promise<unknown> } }).silence.rpc;
    const { children } = (await rpc("session.pending")) as { children: { session_id: string; children: { id: string }[] }[] };
    await rpc("session.stop_child", { session_id: children[0]!.session_id, id: children[0]!.children[0]!.id });
  });
  await expect(names.first()).toContainText("Hand-over");
  await expect(box).toHaveValue("Half a na");
  await expect(box).toBeFocused();
});

test("a message sent from beside the child that is open brings the chat back", async ({ studio }) => {
  const { win } = studio;
  await studio.send("make-files");
  await expect(reply(win, "files made.")).toBeVisible();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await studio.send("hand-over ends");
  await expect(rows(win)).toHaveCount(1, { timeout: 20_000 });
  await open(win);
  await expect(view(win).getByText("Finished. Its answer is in the chat.")).toBeVisible();
  await win.keyboard.press("Control+Shift+D");
  await win.getByRole("region", { name: "Panel", exact: true }).getByRole("button", { name: "Explain simply" }).click();
  await expect(win.getByText(/^Fake reply: Explain everything you changed in this chat/)).toBeVisible();
  await expect(view(win)).toHaveCount(0);
});
