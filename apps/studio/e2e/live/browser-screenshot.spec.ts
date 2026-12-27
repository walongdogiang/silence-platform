// Real Claude (Haiku), Codex and agy (a little quota each), run by hand after changing how core tools
// return images (T-152.4): a local page draws a word on a <canvas> (not in the DOM, not in the
// accessibility tree, not in the page source as plain text), so the model can only read it from
// `browser_screenshot`. Needs the CLIs logged in and Edge or Chrome.
// Run: `pnpm --filter @silence/studio exec playwright test --project=live e2e/live/browser-screenshot.spec.ts` after a build.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { launchStudio, openNewChat, type Studio } from "../fixtures";

let studio: Studio | undefined;
let server: http.Server | undefined;
test.afterEach(async () => {
  await studio?.dispose();
  studio = undefined;
  server?.closeAllConnections();
  server?.close();
});

const WORDS = ["PLUM", "KITE", "MANGO", "OTTER", "CEDAR", "LEMON"];

/** A page whose only content is `secret`, painted on a canvas from char codes. */
async function canvasPage(secret: string): Promise<string> {
  const codes = [...secret].map((c) => c.charCodeAt(0) + 7).join(",");
  server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      `<title>Canvas</title><canvas id="c" width="900" height="300" aria-hidden="true"></canvas>` +
        `<script>const x=document.getElementById('c').getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,900,300);` +
        `x.fillStyle='#000';x.font='bold 120px sans-serif';x.fillText(String.fromCharCode(...[${codes}].map(n=>n-7)),40,190);</script>`,
    );
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}

async function pick(win: Page, cli: "Claude" | "Codex" | "Antigravity"): Promise<void> {
  await expect(async () => {
    await win.keyboard.press("Escape");
    await win.getByRole("button", { name: "AI, model and effort" }).click();
    if (cli === "Claude") {
      await win.getByRole("menuitem", { name: /Haiku/ }).first().click({ timeout: 2_000 });
    } else {
      await win.getByRole("menuitemradio", { name: cli }).click({ timeout: 2_000 });
      await expect(win.getByRole("menuitemradio", { name: cli })).toHaveAttribute("aria-checked", "true", { timeout: 2_000 });
    }
  }).toPass({ timeout: 30_000 });
  await win.keyboard.press("Escape");
}

for (const cli of ["Claude", "Codex", "Antigravity"] as const) {
  test(`real ${cli}: reads a word that only the screenshot shows`, async () => {
    test.setTimeout(480_000);
    const secret = `${WORDS[Math.floor(Math.random() * WORDS.length)]} ${10 + Math.floor(Math.random() * 90)}`;
    const url = await canvasPage(secret);

    studio = await launchStudio({ fakeAi: false });
    const { win } = studio;
    await openNewChat(win);
    await win.evaluate(() => {
      const w = window as unknown as { __e2eEvents: unknown[]; silence: { onEvent(cb: (p: unknown) => void): void } };
      w.__e2eEvents = [];
      w.silence.onEvent((p) => w.__e2eEvents.push(p));
    });
    await pick(win, cli);

    await studio.send(
      `Use the 5ilence browser tools (not shell commands, not curl, not reading files): browser_open ${url}, then browser_screenshot. The page draws a word and a number on a canvas, so only the screenshot shows them. Reply with only that word and number, like "WORD 12". Do not ask me questions.`,
    );

    // A new localhost address is asked about once per chat: allow it (and any other card the run shows).
    const allow = win.getByRole("button", { name: /^Allow\b/ }).first();
    const answer = win.getByText(new RegExp(`\\b${secret}\\b`)).last();
    await expect(async () => {
      if (await allow.isVisible()) await allow.click();
      await expect(answer).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 420_000, intervals: [1_000] });

    const evs = await win.evaluate(() => JSON.stringify((window as unknown as { __e2eEvents: unknown[] }).__e2eEvents));
    expect(evs).toMatch(/browser_screenshot/);
    await win.screenshot({ path: `test-results/browser-screenshot-${cli}.png` });
  });
}
