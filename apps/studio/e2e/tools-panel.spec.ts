// T-372.4: the pane is one place for the tools. Changes lists every file the chat changed, Files holds the tree and the
// file view, a tab is there only for what was opened, and a waiting card is never covered.
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, newChatButton, showFiles, test } from "./fixtures";

const pane = (win: Page) => win.getByRole("region", { name: "Panel", exact: true });
const tab = (win: Page, name: string) => pane(win).getByRole("tab", { name, exact: true });
const tool = (win: Page, name: string) => pane(win).getByRole("button", { name: new RegExp(`^${name}`) });
const box = (win: Page) => win.locator(".composer textarea");
const idle = (win: Page) => expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();

test("Changes: every file of the chat, who changed it, one turn or all, and Explain simply", async ({ studio }) => {
  const { win } = studio;
  await win.keyboard.press("Control+J");
  await expect(tool(win, "Changes")).toContainText("Ctrl+Shift+D");
  await tool(win, "Changes").click();
  await expect(pane(win)).toContainText("No changes yet");

  await studio.send("make-files");
  await expect(win.getByText("Fake reply: files made.", { exact: true })).toBeVisible();
  await idle(win);
  const list = pane(win).getByRole("list", { name: "Changed files" });
  // What its tool wrote is first and open; what a command left is told apart.
  await expect(list.locator(".changed-row")).toHaveCount(1);
  await expect(list.locator(".changed-row")).toHaveAttribute("aria-current", "true");
  await expect(pane(win).locator(".diff-row.add").first()).toBeVisible();
  const others = list.getByRole("button", { name: /^Also changed while the AI worked/ });
  await others.click();
  await list.locator(".changed-row", { hasText: ".png" }).click();
  await expect(pane(win)).toContainText("This file is not text");

  // A turn that changed nothing.
  await studio.send("hello again");
  await expect(win.getByText("Fake reply: hello again", { exact: true })).toBeVisible();
  await idle(win);
  await pane(win).getByRole("button", { name: "Last turn" }).click();
  await expect(pane(win)).toContainText("The last answer changed no files");
  await pane(win).getByRole("button", { name: "Whole chat" }).click();

  // The question goes out; what the user was writing stays.
  await box(win).fill("my draft");
  await pane(win).getByRole("button", { name: "Explain simply" }).click();
  await expect(win.getByText(/^Fake reply: Explain everything you changed in this chat/)).toBeVisible();
  await expect(box(win)).toHaveValue("my draft");

  // Back on the list of tools there is the number of files; the key closes the tool on screen.
  await pane(win).getByRole("button", { name: "Open another tool" }).click();
  await expect(tool(win, "Changes")).toContainText(/\d+ files/);
  await win.keyboard.press("Control+Shift+D");
  await expect(list).toBeVisible();
  await win.keyboard.press("Control+Shift+D");
  await expect(pane(win)).toBeHidden();
});

test("tabs belong to the chat, are kept, and close to their neighbour; Files keeps its filter", async ({ studio }) => {
  const { win, repo } = studio;
  writeFileSync(path.join(repo, "notes.txt"), "NOTES_TEXT\n");
  await studio.send("hello tabs");
  await expect(win.getByText("Fake reply: hello tabs", { exact: true })).toBeVisible();
  const files = await showFiles(win);
  const filter = files.getByRole("textbox", { name: "Filter files" });
  await filter.fill("notes");
  await files.getByRole("treeitem", { name: "notes.txt" }).click();
  await expect(pane(win)).toContainText("NOTES_TEXT");
  await expect(files).toBeHidden();
  const back = pane(win).getByRole("button", { name: "Back to the files" });
  await expect(back).toBeFocused();
  await back.click();
  await expect(filter).toHaveValue("notes");
  await expect(files.getByRole("treeitem")).toHaveCount(1);

  await win.keyboard.press("Control+Backquote");
  await expect(pane(win).getByRole("tab")).toHaveText(["Files", "Terminal"]);
  await newChatButton(win).click();
  await expect(pane(win)).toBeHidden();
  await win.keyboard.press("Control+J");
  await expect(pane(win).getByRole("tab")).toHaveCount(0);
  await expect(filter).toHaveCount(0);

  await win.reload();
  await win.locator(".history-open").filter({ hasText: "Hello tabs" }).click({ timeout: 30_000 });
  await expect(tab(win, "Terminal")).toHaveAttribute("aria-selected", "true");
  await pane(win).getByRole("button", { name: /^Close Terminal/ }).click();
  await expect(tab(win, "Files")).toBeFocused();
  await pane(win).getByRole("button", { name: "Close Files" }).click();
  await expect(tool(win, "Changes")).toBeFocused();

  // Output is no tool of its own: the log opens it.
  await expect(tool(win, "Output")).toHaveCount(0);
  await win.getByRole("menubar").getByRole("button", { name: "Help", exact: true }).click();
  await win.getByRole("menuitem", { name: /Logs?|Output/ }).click();
  await expect(tab(win, "Output")).toHaveAttribute("aria-selected", "true");
});

test("a pane that fills the window steps back for a card, and closing a tab denies nothing", async ({ studio }) => {
  const { win } = studio;
  await win.keyboard.press("Control+Shift+D");
  await studio.send("ask-soon");
  const fill = pane(win).getByRole("button", { name: "Fill the window" });
  await fill.click();
  await expect(win.getByRole("main")).toBeHidden();
  const allow = win.getByRole("button", { name: "Allow", exact: true });
  await expect(allow).toBeVisible({ timeout: 30_000 });
  await expect(pane(win)).toBeVisible();
  await expect(pane(win).getByRole("button", { name: /^Answer the AI first/ })).toBeDisabled();
  await pane(win).getByRole("button", { name: "Close Changes" }).click();
  await win.keyboard.press("Escape");
  await win.waitForTimeout(500);
  await expect(allow).toBeVisible();
  // Nor does opening one from the list of tools, whose row goes away, or with its key from there and from another tool.
  await tool(win, "Changes").click();
  await expect(tab(win, "Changes")).toBeFocused();
  await pane(win).getByRole("button", { name: "Close Changes" }).click();
  await expect(tool(win, "Changes")).toBeFocused();
  await win.keyboard.press("Control+Shift+F");
  await expect(tab(win, "Files")).toBeFocused();
  await pane(win).getByRole("textbox", { name: "Filter files" }).focus();
  await win.keyboard.press("Control+Shift+D");
  await expect(tab(win, "Changes")).toBeFocused();
  await win.keyboard.press("Escape");
  await win.waitForTimeout(500);
  await expect(allow).toBeVisible();
});
