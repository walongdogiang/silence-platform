// Real Claude CLI (a little quota, on Haiku), run by hand with `npm run test:e2e:live` after changing
// the agent browser (T-152): the agent opens a local app in its headless browser, clicks a button by
// ref, reads the result, and the Studio "Agent browser" tab shows the page. Needs Edge or Chrome.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { launchStudio, openNewChat, type Studio } from "../fixtures";

let studio: Studio | undefined;
let server: http.Server | undefined;
test.afterEach(async () => {
  await studio?.dispose();
  studio = undefined;
  server?.closeAllConnections();
  server?.close();
});

test("real Claude: opens a local app in its browser, clicks a button, the Browser tab shows it", async () => {
  const hits: string[] = [];
  server = http.createServer((req, res) => {
    hits.push(req.url ?? "");
    if (req.url === "/clicked") return void res.end("ok");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      `<title>Counter</title><h1>Counter</h1><p id="n">Count: 0</p>` +
        `<button onclick="const p=document.getElementById('n');const v=Number(p.textContent.split(': ')[1])+1;p.textContent='Count: '+v;document.title='Counter '+v;fetch('/clicked')">Add one</button>`,
    );
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

  studio = await launchStudio({ fakeAi: false });
  const { win } = studio;
  await openNewChat(win);
  await expect(async () => {
    await win.keyboard.press("Escape");
    await win.getByRole("button", { name: "AI, model and effort" }).click();
    await win.getByRole("menuitem", { name: /Haiku/ }).first().click({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });

  await studio.send(
    `Use your browser tools (not Bash, not curl): browser_open ${url}, then browser_snapshot, then browser_act click on the "Add one" button using its ref, then browser_snapshot again. Reply with only the count line shown on the page, like "Count: N".`,
  );

  // A new localhost address is asked about once per chat: allow it (and any other card the run shows).
  const allow = win.getByRole("button", { name: /^Allow\b/ }).first(); // "Allow Enter": the label shows the key
  await expect(async () => {
    if (await allow.isVisible()) await allow.click();
    expect(hits).toContain("/clicked");
  }).toPass({ timeout: 180_000, intervals: [1_000] });
  await expect(win.getByText(/Count: 1/).last()).toBeVisible({ timeout: 120_000 });

  // The Agent browser tab mirrors the page: its address, title and a frame.
  await win.keyboard.press("Control+KeyJ");
  await win.getByRole("tab", { name: "Agent browser" }).click();
  const panel = win.locator(".browser-pane");
  await expect(panel).toBeVisible();
  await expect(panel.getByText("Counter 1")).toBeVisible();
  await expect(panel.getByRole("img", { name: /127\.0\.0\.1/ })).toBeVisible();
  await win.screenshot({ path: "test-results/browser-live.png" });
});
