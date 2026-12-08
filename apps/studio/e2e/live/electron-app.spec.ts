// Real Claude CLI (a little quota, on Haiku), run by hand with `npm run test:e2e:live` after changing
// the agent's app runner (T-152.3): the agent starts the project's Electron app (`browser_open_app`),
// clicks a button by ref, reads the result, and the Studio "Agent browser" tab shows the app's window.
// The throwaway repo gets a tiny app and `node_modules/electron` linked to this repo's Electron.
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { launchStudio, openNewChat, type Studio } from "../fixtures";

let studio: Studio | undefined;
test.afterEach(async () => {
  await studio?.dispose();
  studio = undefined;
});

function addElectronApp(repo: string): void {
  const app = path.join(repo, "desk");
  mkdirSync(app);
  writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "desk", main: "main.js" }));
  writeFileSync(
    path.join(app, "main.js"),
    `const { app, BrowserWindow } = require("electron");
app.whenReady().then(() => new BrowserWindow({ width: 480, height: 320 }).loadFile("index.html"));
app.on("window-all-closed", () => app.quit());
`,
  );
  writeFileSync(
    path.join(app, "index.html"),
    `<title>Desk</title><h1>Desk</h1><p id="n">Count: 0</p>` +
      `<button onclick="const p=document.getElementById('n');const v=Number(p.textContent.split(': ')[1])+1;p.textContent='Count: '+v;document.title='Desk '+v">Add one</button>`,
  );
  const electron = path.dirname(createRequire(fileURLToPath(import.meta.url)).resolve("electron"));
  const pkg = path.join(repo, "node_modules", "electron");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(path.join(pkg, "path.txt"), readFileSync(path.join(electron, "path.txt")));
  symlinkSync(path.join(electron, "dist"), path.join(pkg, "dist"), "junction");
}

test.setTimeout(480_000);

test("real Claude: starts the project's Electron app, clicks a button, the Browser tab shows its window", async () => {
  studio = await launchStudio({ fakeAi: false });
  const { win } = studio;
  addElectronApp(studio.repo);
  await openNewChat(win);
  await expect(async () => {
    await win.keyboard.press("Escape");
    await win.getByRole("button", { name: "AI, model and effort" }).click();
    await win.getByRole("menuitem", { name: /Haiku/ }).first().click({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });

  await studio.send(
    `Use your browser tools (not Bash): browser_open_app with path "desk", then browser_snapshot, then browser_act click on the "Add one" button using its ref, then browser_snapshot again. Leave the app open. Reply with only the count line shown in the app, like "Count: N".`,
  );

  // The first run of an app in a chat is asked about: allow it (and any other card the run shows).
  const allow = win.getByRole("button", { name: /^Allow\b/ }).first(); // "Allow Enter": the label shows the key
  const card = win.getByText("Run the project's Electron app").first();
  let asked = false;
  await expect(async () => {
    if (await card.isVisible()) asked = true;
    if (await allow.isVisible()) await allow.click();
    await expect(win.getByText(/Count: 1/).last()).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 240_000, intervals: [1_000] });
  expect(asked).toBe(true);

  // The Agent browser tab mirrors the app window: its title after the click and a frame.
  await win.keyboard.press("Control+KeyJ");
  await win.getByRole("tab", { name: "Agent browser" }).click();
  const panel = win.locator(".browser-pane");
  await expect(panel).toBeVisible();
  await expect(panel.getByText("Desk 1")).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByRole("img").first()).toBeVisible();
  await win.screenshot({ path: "test-results/electron-app-live.png" });

  // Closing it stops the app (Studio itself does not close agent apps on exit yet).
  await studio.send(`Call browser_close now. Reply with only "closed".`);
  await expect(panel.getByText("Desk 1")).toBeHidden({ timeout: 120_000 });
});
