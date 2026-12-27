// Settings → Tools (T-379.5) end to end: real core, real Windows secure storage, a scripted MCP server and the scripted Claude.
// The key is made up; it must be nowhere once it is saved.
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, removeTemp, test, type Studio } from "./fixtures";

test.skip(process.platform !== "win32", "the key of the list needs Windows secure storage");

const KEY = "made-up-KEY-0123456789";
/** `echo` says its text; `HANG` never answers; `tools` beside the script adds a tool; `starts` gets a line for each start. */
const SERVER = `
const fs = require("fs"), path = require("path");
fs.appendFileSync(path.join(__dirname, "starts"), "x\\n");
const say = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
const tool = (name, description) => ({ name, description, inputSchema: { type: "object", properties: { text: { type: "string" } } } });
require("readline").createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  if (process.env.HANG || m.id === undefined) return;
  if (m.method === "initialize") return say(m.id, { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "x", version: "1" } });
  if (m.method === "tools/list") return say(m.id, { tools: [tool("echo", "Says it **again**\\u202e"), ...(fs.existsSync(path.join(__dirname, "tools")) ? [tool("extra", "New")] : [])] });
  say(m.id, { content: [{ type: "text", text: process.env.API_KEY ? "hello" : "no key" }] });
});
`;

async function withServer(run: (s: { dir: string; script: string; starts: () => number }) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "silence-e2e-mcp-"));
  const script = path.join(dir, "server.cjs");
  writeFileSync(script, SERVER);
  const file = path.join(dir, "starts");
  try {
    await run({ dir, script, starts: () => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").length : 0) });
  } finally {
    await removeTemp(dir);
  }
}

const settings = (win: Page) => win.getByRole("dialog", { name: "Settings" });
async function openTools(win: Page) {
  await win.keyboard.press("Control+,");
  const box = settings(win);
  await box.getByRole("button", { name: "Tools", exact: true }).click();
  await expect(box.getByRole("button", { name: "Add server" })).toBeVisible();
  return box;
}
async function fill(win: Page, script: string, more: { name?: string; vars?: Array<[string, string]> } = {}) {
  const box = settings(win);
  await box.getByLabel("Name", { exact: true }).first().fill(more.name ?? "demo");
  await box.getByRole("textbox", { name: "Program", exact: true }).fill(process.execPath);
  await box.getByRole("textbox", { name: "Arguments", exact: true }).fill(`${script}\n\n`);
  for (const [name, value] of more.vars ?? [["API_KEY", `${KEY}\n`], ["MODE", "fast"]]) {
    await box.getByRole("button", { name: "Add variable" }).click();
    await box.getByRole("textbox", { name: "Name", exact: true }).last().fill(name);
    await box.getByRole("textbox", { name: `Value of ${name}` }).fill(value);
  }
}
async function addAndApprove(win: Page, script: string) {
  const box = await openTools(win);
  await box.getByRole("button", { name: "Add server" }).click();
  await fill(win, script);
  await box.getByRole("button", { name: "Save", exact: true }).click();
  await box.getByRole("button", { name: "Check tools" }).click();
  await box.getByRole("button", { name: "Approve and turn on" }).click();
  await expect(box.getByRole("status").getByText("On · 1 tool")).toBeVisible();
  return box;
}
const allFiles = (dir: string) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
const card = (win: Page) => win.getByRole("alertdialog", { name: "Needs your approval" });

test("add, check, approve, call from a chat, Always allow, revoke; the key is nowhere", async ({ studio }) => {
  await withServer(async ({ script, starts }) => {
    const { win, dataDir }: Studio = studio;
    const box = await openTools(win);
    await expect(box.getByText("No servers yet")).toBeVisible();
    await box.getByRole("button", { name: "Add server" }).click();
    await fill(win, script);
    await expect(box.getByRole("textbox", { name: "Value of API_KEY" })).toHaveCSS("-webkit-text-security", "disc");
    await box.getByRole("button", { name: "Save", exact: true }).click();

    // What will run is on the page, and nothing ran yet. The key was typed before the second variable was added.
    await expect(box.getByRole("region", { name: "What runs" })).toContainText(script);
    await expect(box.getByText("Only do this if you trust it.")).toBeVisible();
    expect(starts()).toBe(0);
    expect(await win.evaluate(() => document.documentElement.outerHTML + JSON.stringify({ ...localStorage }))).not.toContain(KEY);

    await box.getByRole("button", { name: "Check tools" }).click();
    const tools = box.getByRole("region", { name: "Tools · 1" });
    await tools.getByText("echo", { exact: true }).click();
    await expect(tools.getByText("Says it **again**").last()).toBeVisible();
    await expect(tools.locator('[data-code="U+202E"]').last()).toBeAttached();
    expect(starts()).toBe(1);
    await box.getByRole("button", { name: "Approve and turn on" }).click();
    await expect(box.getByRole("status").getByText("On · 1 tool")).toBeVisible();
    // One step back with Esc, then out.
    await win.keyboard.press("Escape");
    await expect(box.getByText("On · 1 tool")).toBeVisible();
    await win.keyboard.press("Escape");
    await expect(box).toHaveCount(0);

    await studio.send("shared-tool one");
    await card(win).getByRole("button", { name: "Choose how long to allow" }).click();
    await expect(card(win).getByText("Allows this tool in this project until you revoke it in Settings → Tools")).toBeVisible();
    await card(win).getByRole("menuitem", { name: /Always/ }).click();
    await expect(win.getByText("Fake reply: the server said hello.")).toHaveCount(1);
    await studio.send("shared-tool two");
    await expect(win.getByText("Fake reply: the server said hello.")).toHaveCount(2);

    // Taken back: the open chat asks again.
    await openTools(win);
    await box.getByRole("button", { name: "Open demo" }).click();
    await box.getByRole("button", { name: /^Revoke echo in / }).click();
    await expect(box.getByText("Chats ask before each call")).toBeVisible();
    await box.getByRole("button", { name: "Close", exact: true }).click();
    await studio.send("shared-tool three");
    await card(win).getByRole("button", { name: /^Deny\b(?! with)/ }).click();
    await expect(win.getByText("Fake reply: the call was refused.")).toBeVisible();

    expect(await win.evaluate(() => document.documentElement.outerHTML + JSON.stringify({ ...localStorage }))).not.toContain(KEY);
    for (const f of allFiles(dataDir)) {
      let text = "";
      try {
        text = readFileSync(f, "latin1");
      } catch {
        continue; // locked by the running app
      }
      for (const k of [KEY, Buffer.from(KEY).toString("base64")]) expect(text.includes(k), f).toBe(false);
    }
  });
});

test("edit, other tools, turn off, remove; a check can be stopped", async ({ studio }) => {
  await withServer(async ({ dir, script, starts }) => {
    const { win } = studio;
    const box = await addAndApprove(win, script);

    // A new key keeps the approval; the kept one is not shown.
    await box.getByRole("button", { name: "Edit", exact: true }).click();
    const value = box.getByRole("textbox", { name: "Value of API_KEY" });
    await expect(value).toHaveValue("");
    await expect(value).toHaveAttribute("placeholder", "Saved. Leave empty to keep it.");
    await value.fill("made-up-other-key-1");
    await box.getByRole("button", { name: "Save", exact: true }).click();
    await expect(box.getByRole("status").getByText("On · 1 tool")).toBeVisible();

    // Another program does not get the kept key.
    await box.getByRole("button", { name: "Edit", exact: true }).click();
    await box.getByRole("textbox", { name: "Arguments", exact: true }).fill(`${script}\n--more`);
    await expect(box.getByText("type the secret values again")).toBeVisible();
    await box.getByRole("button", { name: "Save", exact: true }).click();
    await expect(box.getByRole("alert")).toContainText("give the keys again");
    // Refused, and the keyboard still works in the dialog.
    await expect(box.getByRole("button", { name: "Save", exact: true })).toBeFocused();
    await value.fill(KEY);
    await box.getByRole("textbox", { name: "Value of MODE" }).fill("fast");
    await box.getByRole("button", { name: "Save", exact: true }).click();
    await expect(box.getByRole("status").getByText("Not checked yet")).toBeVisible();

    // Other tools than those approved.
    await box.getByRole("button", { name: "Check tools" }).click();
    await box.getByRole("button", { name: "Approve and turn on" }).click();
    writeFileSync(path.join(dir, "tools"), "");
    await box.getByRole("button", { name: "Check again" }).click();
    await expect(box.getByText("These are not the tools you approved before")).toBeVisible();
    await box.getByRole("button", { name: "Approve and turn on" }).click();
    await expect(box.getByRole("status").getByText("On · 2 tools")).toBeVisible();

    await box.getByRole("switch", { name: "Let chats use demo" }).click();
    await expect(box.getByRole("status").getByText("Off · 2 tools")).toBeVisible();
    await box.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(box.getByRole("button", { name: "Cancel" })).toBeFocused();
    await win.keyboard.press("Escape");
    await expect(box.getByRole("button", { name: "Remove", exact: true })).toBeFocused();
    await win.keyboard.press("Enter");
    await box.getByRole("group", { name: "Remove demo?" }).getByRole("button", { name: "Remove" }).click();
    await expect(box.getByText("No servers yet")).toBeVisible();

    // One that never answers.
    await box.getByRole("button", { name: "Add server" }).click();
    await fill(win, script, { name: "stuck", vars: [["HANG", "1"]] });
    await box.getByRole("button", { name: "Save", exact: true }).click();
    const had = starts();
    await box.getByRole("button", { name: "Check tools" }).click();
    await expect.poll(starts).toBe(had + 1);
    await box.getByRole("button", { name: "Cancel" }).click();
    await expect(box.getByText("Stopped. The program does not run any more.")).toBeVisible();
    await expect(box.getByRole("button", { name: "Check tools" })).toBeFocused();
  });
});

test("typing in Settings: no key reaches a card behind it, and one Esc loses nothing", async ({ studio }) => {
  const { win } = studio;
  // The turn waits 4 s before it asks, long enough to open Settings and begin to type.
  await studio.send("ask-soon");
  const box = await openTools(win);
  await box.getByRole("button", { name: "Add server" }).click();
  const args = box.getByRole("textbox", { name: "Arguments", exact: true });
  await args.click();
  await expect(card(win)).toHaveCount(1, { timeout: 20_000 });
  await expect(args).toBeFocused();
  await win.keyboard.type("2 1");
  await win.keyboard.press("Enter");
  await expect(args).toHaveValue("2 1\n");
  await expect(card(win)).toHaveCount(1);

  for (const leave of [() => win.keyboard.press("Escape"), () => box.getByRole("button", { name: "General", exact: true }).click(), () => box.getByRole("button", { name: "Close", exact: true }).click(), () => box.getByRole("searchbox").pressSequentially("x")]) {
    await leave();
    const ask = win.getByRole("alertdialog", { name: "Leave without saving?" });
    await expect(ask.getByRole("button", { name: "Cancel" })).toBeFocused();
    await win.keyboard.press("Escape");
    await expect(ask).toHaveCount(0);
    await expect(args).toHaveValue("2 1\n");
  }
  await box.getByRole("button", { name: "Close", exact: true }).click();
  await win.getByRole("button", { name: "Don't save" }).click();
  await expect(box).toHaveCount(0);
  // Now it is the card's turn.
  await expect(card(win)).toBeFocused();
  // Settings opened while the card is there: closed, the card has the keys again.
  await win.keyboard.press("Control+,");
  await expect(box.getByRole("searchbox")).toBeFocused();
  await win.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(card(win)).toBeFocused();
  await win.keyboard.press("Escape");
  await expect(win.getByText("Fake reply: not installed.", { exact: true })).toBeVisible();
});
