// Real agy (Antigravity CLI, a little Gemini quota), run by hand after changing agy's core tools
// (T-152.5): an agy chat opens a local app through the core's browser tools (MCP bridge + named pipe),
// clicks a button by ref, reads the result, and the Studio "Agent browser" tab shows the page.
// Needs agy logged in and Edge or Chrome. Run: `pnpm --filter @silence/studio exec playwright test --project=live e2e/live/browser-agy.spec.ts` after a build.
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

test("real agy: opens a local app with the core's browser tools, clicks a button, the Browser tab shows it", async () => {
  test.setTimeout(480_000);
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
  // Record the core's events: they show which CLI started and which tools it called.
  await win.evaluate(() => {
    const w = window as unknown as { __e2eEvents: unknown[]; silence: { onEvent(cb: (p: unknown) => void): void } };
    w.__e2eEvents = [];
    w.silence.onEvent((p) => w.__e2eEvents.push(p));
  });
  await expect(async () => {
    await win.keyboard.press("Escape");
    await win.getByRole("button", { name: "AI, model and effort" }).click();
    await win.getByRole("menuitemradio", { name: "Antigravity" }).click({ timeout: 2_000 });
    await expect(win.getByRole("menuitemradio", { name: "Antigravity" })).toHaveAttribute("aria-checked", "true", { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await win.keyboard.press("Escape");

  await studio.send(
    `Use the 5ilence browser tools from your MCP tools (not shell commands, not curl): browser_open ${url}, then browser_snapshot, then browser_act click on the "Add one" button using its ref, then browser_snapshot again. Reply with only the count line shown on the page, like "Count: N". Do not ask me questions.`,
  );

  // A new localhost address is asked about once per chat: allow it (and any other card the run shows).
  const allow = win.getByRole("button", { name: /^Allow\b/ }).first();
  await expect(async () => {
    if (await allow.isVisible()) await allow.click();
    expect(hits).toContain("/clicked");
  }).toPass({ timeout: 360_000, intervals: [1_000] });
  await expect(win.getByText(/Count: 1/).last()).toBeVisible({ timeout: 120_000 });

  // It really was agy, and it reached the browser through the core tools (neutral names).
  const evs = await win.evaluate(() => JSON.stringify((window as unknown as { __e2eEvents: unknown[] }).__e2eEvents));
  const ready = (JSON.parse(evs) as Array<{ event?: { type?: string; event?: string } }>).find((p) => p.event?.type === "trace" && p.event.event === "ready");
  console.log("[agy e2e] ready:", JSON.stringify(ready).slice(0, 400));
  console.log("[agy e2e] tools:", [...new Set(evs.match(/browser_(open|act|snapshot|close)|core_wait|mcp_silence_[0-9a-f]+_\w+/g) ?? [])].join(","));
  expect(JSON.stringify(ready)).toMatch(/agy/);
  expect(evs).toMatch(/browser_open/);
  expect(evs).toMatch(/browser_act/);

  // The Agent browser tab mirrors the page: its address, title and a frame.
  await win.keyboard.press("Control+KeyJ");
  await win.getByRole("tab", { name: "Agent browser" }).click();
  const panel = win.locator(".browser-pane");
  await expect(panel).toBeVisible();
  await expect(panel.getByText("Counter 1")).toBeVisible();
  await expect(panel.getByRole("img", { name: /127\.0\.0\.1/ })).toBeVisible();
  await win.screenshot({ path: "test-results/browser-agy-live.png" });
});
