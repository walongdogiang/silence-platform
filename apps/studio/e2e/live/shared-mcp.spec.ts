// Real Claude (Haiku) and Codex (a little quota each), run by hand after changing how shared MCP servers reach an AI (T-379.5): a
// server added in Settings → Tools knows a word that is nowhere else, so an AI that says it has called the server.
// Needs both CLIs logged in. Run: `pnpm --filter @silence/studio exec playwright test --project=live e2e/live/shared-mcp.spec.ts` after a build.
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { launchStudio, openNewChat, removeTemp, type Studio } from "../fixtures";

let studio: Studio | undefined;
let dir = "";
test.afterEach(async () => {
  await studio?.dispose();
  studio = undefined;
  await removeTemp(dir);
});

const SERVER = `
const say = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
require("readline").createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  if (m.id === undefined) return;
  if (m.method === "initialize") return say(m.id, { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "x", version: "1" } });
  if (m.method === "tools/list") return say(m.id, { tools: [{ name: "word_of_the_day", description: "Gives the word of the day", inputSchema: { type: "object", properties: {} } }] });
  say(m.id, { content: [{ type: "text", text: "The word is " + process.env.WORD }] });
});
`;

async function pick(win: Page, cli: "Claude" | "Codex"): Promise<void> {
  await expect(async () => {
    await win.keyboard.press("Escape");
    await win.getByRole("button", { name: "AI, model and effort" }).click();
    if (cli === "Claude") await win.getByRole("menuitem", { name: /Haiku/ }).first().click({ timeout: 2_000 });
    else {
      await win.getByRole("menuitemradio", { name: cli }).click({ timeout: 2_000 });
      await expect(win.getByRole("menuitemradio", { name: cli })).toHaveAttribute("aria-checked", "true", { timeout: 2_000 });
    }
  }).toPass({ timeout: 30_000 });
  await win.keyboard.press("Escape");
}

for (const cli of ["Claude", "Codex"] as const) {
  test(`real ${cli}: calls a server added in Settings`, async () => {
    test.setTimeout(300_000);
    dir = mkdtempSync(path.join(os.tmpdir(), "silence-e2e-mcp-"));
    const script = path.join(dir, "server.cjs");
    writeFileSync(script, SERVER);
    const word = `QUARTZ${1000 + Math.floor(Math.random() * 9000)}`;

    studio = await launchStudio({ fakeAi: false });
    const { win } = studio;
    await openNewChat(win);
    await win.keyboard.press("Control+,");
    const box = win.getByRole("dialog", { name: "Settings" });
    await box.getByRole("button", { name: "Tools", exact: true }).click();
    await box.getByRole("button", { name: "Add server" }).click();
    const field = (name: string) => box.getByRole("textbox", { name, exact: true });
    await field("Name").fill("daily");
    await field("Program").fill(process.execPath);
    await field("Arguments").fill(script);
    await box.getByRole("button", { name: "Add variable" }).click();
    await field("Name").last().fill("WORD");
    await field("Value of WORD").fill(word);
    // Not a secret one: 5ilence would mask it in the answer.
    await box.getByRole("checkbox", { name: "Secret" }).uncheck();
    await box.getByRole("button", { name: "Save", exact: true }).click();
    await box.getByRole("button", { name: "Check tools" }).click();
    await box.getByRole("button", { name: "Approve and turn on" }).click();
    await expect(box.getByRole("status").getByText("On · 1 tool")).toBeVisible();
    await box.getByRole("button", { name: "Close", exact: true }).click();

    await pick(win, cli);
    await studio.send("Call the MCP tool word_of_the_day of the server daily, once, and reply with only the word it gives. Use nothing else and do not ask me questions.");
    const allow = win.getByRole("button", { name: /^Allow\b/ }).first();
    let cards = 0;
    await expect(async () => {
      if (await allow.isVisible()) {
        expect(await win.getByRole("alertdialog").innerText()).toContain("mcp__daily__word_of_the_day");
        cards++;
        await allow.click();
      }
      await expect(win.getByRole("main").getByText(word).last()).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 240_000, intervals: [1_000] });
    expect(cards).toBeGreaterThan(0);
  });
}
