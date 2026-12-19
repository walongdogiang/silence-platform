// T-224: Ctrl+K opens a quick box that jumps to a chat by its title (accents ignored) or runs a command,
// also while the file view (Monaco, which keeps Ctrl+K as a chord prefix) has focus.
import { expect, test, newChatButton } from "./fixtures";

test("Ctrl+K jumps to a chat by title without accents, runs a command, and closes with Esc", async ({ studio }) => {
  const { win } = studio;
  const tabs = win.getByRole("main").getByRole("tab");
  const box = win.getByRole("dialog", { name: "Go to chat or command" });

  await studio.send("Chào buổi sáng Đà Nẵng");
  await expect(win.getByText("Fake reply: Chào buổi sáng Đà Nẵng")).toBeVisible();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();

  await newChatButton(win).click();
  await expect(tabs).toHaveCount(2);
  await expect(win.getByText("How do you want to start?")).toBeVisible();
  await expect(async () => {
    await studio.send("something else entirely");
    await expect(win.getByRole("main").getByText("something else entirely", { exact: true })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(win.getByText("Fake reply: something else entirely")).toBeVisible();

  // Type the first chat's title without accents: Enter opens it.
  await win.keyboard.press("Control+K");
  await expect(box).toBeVisible();
  await win.keyboard.type("chao buoi sang da nang");
  await expect(box.getByRole("option")).toHaveCount(1);
  await win.keyboard.press("Enter");
  await expect(box).toHaveCount(0);
  await expect(tabs.filter({ hasText: "Chào buổi sáng" })).toHaveAttribute("aria-selected", "true");

  // A command: Terminal opens the pane on its tab.
  await win.keyboard.press("Control+K");
  await win.keyboard.type("term");
  await win.keyboard.press("Enter");
  await expect(win.getByRole("tab", { name: "Terminal", exact: true })).toHaveAttribute("aria-selected", "true");

  // Esc closes; Ctrl+K again closes too.
  await win.keyboard.press("Control+K");
  await expect(box).toBeVisible();
  await win.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await win.keyboard.press("Control+K");
  await expect(box).toBeVisible();
  await win.keyboard.press("Control+K");
  await expect(box).toHaveCount(0);
});

test("Ctrl+K still opens while the file view has focus", async ({ studio }) => {
  const { win } = studio;
  await studio.send("hello quick open");
  await expect(win.getByText("Fake reply: hello quick open")).toBeVisible();
  await win.getByRole("complementary", { name: "Explorer" }).getByRole("treeitem", { name: "README.md" }).click();
  const editor = win.locator(".monaco-editor").first();
  await expect(editor).toBeVisible({ timeout: 20_000 });
  await editor.click();
  await win.keyboard.press("Control+K");
  await expect(win.getByRole("dialog", { name: "Go to chat or command" })).toBeVisible();
});
