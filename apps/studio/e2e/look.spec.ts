// T-372.2: the look on real screens, in both themes. Every text reads, every button can be hit, buttons are grey or white.
import type { ElectronApplication, Page } from "@playwright/test";
import { expect, newChatButton, test } from "./fixtures";
import { faintTexts } from "./phoneApp";

const size = (app: ElectronApplication, w: number, h: number) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]!.setSize(s[0]!, s[1]!), [w, h]);

/** Buttons on screen under 24×24, and filled ones that are neither grey nor the red of a risky action. */
const oddButtons = (win: Page) =>
  win.evaluate(() => {
    const out: string[] = [];
    const red = getComputedStyle(document.documentElement).getPropertyValue("--error").trim();
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = red;
    const redRgb = getComputedStyle(probe).color;
    probe.remove();
    for (const b of document.querySelectorAll<HTMLElement>("button")) {
      if (!b.checkVisibility({ visibilityProperty: true })) continue;
      const r = b.getBoundingClientRect();
      const what = `${b.className || b.parentElement!.className} "${(b.getAttribute("aria-label") ?? b.textContent ?? "").slice(0, 30)}"`;
      // A switch and a colour sample have their own shapes; a link inside a sentence is as high as its line.
      if (/\b(switch|link-btn)\b/.test(b.className) || b.closest("p, .msg-md, .set-swatches")) continue;
      if (r.width < 23.5 || r.height < 23.5) out.push(`${Math.round(r.width)}x${Math.round(r.height)} ${what}`);
      const c = getComputedStyle(b).backgroundColor;
      const [x, y, z, a = 1] = c.match(/[\d.]+/g)!.map(Number);
      if (a > 0.5 && c !== redRgb && Math.max(x!, y!, z!) - Math.min(x!, y!, z!) > 3) out.push(`${c} ${what}`);
    }
    return out;
  });

async function check(win: Page, app: ElectronApplication, name: string, shot: (file: string) => string) {
  const was = await win.evaluate(() => document.documentElement.dataset.theme!);
  const accent = await win.evaluate(() => document.documentElement.style.cssText);
  for (const [w, h] of [[1366, 728], [1100, 720]] as const) {
    await size(app, w, h);
    for (const theme of ["dark", "light"]) {
      await win.evaluate((t) => void (document.documentElement.dataset.theme = t), theme);
      // What `applyAppearance` sets with the theme: accent words are darker in the light one.
      if (theme === "light") await win.evaluate(() => ["--accent-text", "--accent-soft"].forEach((k) => document.documentElement.style.setProperty(k, "#7d5832")));
      await win.waitForTimeout(250);
      await win.screenshot({ path: shot(`${name}-${w}-${theme}.png`), animations: "disabled" });
      // The terminal takes its colours from the setting, not from the attribute switched here.
      await win.evaluate(() => document.querySelectorAll<HTMLElement>(".xterm").forEach((x) => (x.style.opacity = "0")));
      // Names on the wallpaper pictures: white with a shadow, and what is behind them is a picture.
      expect.soft((await faintTexts(win)).filter((x) => !/ (Aurora|Mountains|Forest|Desert|Ocean)$/.test(x)), `${name} ${w} ${theme}: faint`).toEqual([]);
      await win.evaluate(() => document.querySelectorAll<HTMLElement>(".xterm").forEach((x) => (x.style.opacity = "")));
      expect.soft(await oddButtons(win), `${name} ${w} ${theme}: buttons`).toEqual([]);
      await win.evaluate((css) => void (document.documentElement.style.cssText = css), accent);
    }
    await win.evaluate((t) => void (document.documentElement.dataset.theme = t), was);
  }
  await size(app, 1366, 728);
}

test("the start, a chat, a question, an approval, the pane and Settings read well in both themes", async ({ studio }, info) => {
  test.setTimeout(240_000);
  const { win, app } = studio;
  const shot = (f: string) => info.outputPath(f);
  await check(win, app, "start", shot);

  await studio.send("dev-server");
  await expect(win.getByText("Fake reply: three commands started.", { exact: true })).toBeVisible({ timeout: 60_000 });
  // Text and icon lines that are easy to read (T-397): what is said is 15 px, not squeezed, and an icon line is 1.5 px at every size.
  expect(await win.locator(".msg-ai").last().evaluate((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).lineHeight, getComputedStyle(el).letterSpacing])).toEqual(["15px", "22px", "normal"]);
  const lines = await win.evaluate(() => [...document.querySelectorAll("svg.lucide[stroke-width='2']")].map((el) => (parseFloat(getComputedStyle(el).strokeWidth) * parseFloat(el.getAttribute("width")!)) / 24));
  expect(lines.length).toBeGreaterThan(5);
  expect(lines.filter((w) => Math.abs(w - 1.5) > 0.03)).toEqual([]);
  await check(win, app, "chat", shot);
  await win.keyboard.press("Control+J");
  await expect(win.getByRole("region", { name: "Panel", exact: true })).toBeVisible();
  await check(win, app, "pane", shot);
  await win.keyboard.press("Control+J");

  // A message sent before the new chat is open is lost: send until it runs.
  const inNewChat = async (text: string) => {
    await newChatButton(win).click();
    await expect(win.getByText("How do you want to start?")).toBeVisible();
    await expect(async () => {
      await studio.send(text);
      await expect(win.locator(".msg-pulse")).toBeVisible({ timeout: 3_000 });
    }).toPass();
  };
  await inNewChat("question");
  await expect(win.getByRole("dialog", { name: "Claude is asking you" })).toBeVisible({ timeout: 30_000 });
  await check(win, app, "question", shot);

  await inNewChat("ask");
  await expect(win.getByRole("button", { name: "Allow", exact: true })).toBeVisible({ timeout: 30_000 });
  await check(win, app, "approval", shot);

  await win.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = win.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: "Appearance" }).click();
  await expect(dialog.getByRole("radiogroup", { name: "Accent Color" }).getByRole("radio")).toHaveCount(3);
  await check(win, app, "settings", shot);
});

test("a tooltip: above its button, the key beside the words; under the title bar there is no room above", async ({ studio }) => {
  const { win } = studio;
  const tip = win.locator(".app-tip.on");
  const hide = win.getByRole("button", { name: "Hide chats", exact: true });
  await hide.hover();
  await expect(tip).toContainText("Hide chats");
  await expect(tip.locator(".app-tip-keys")).toHaveText("Ctrl+B");
  expect((await tip.boundingBox())!.y).toBeGreaterThan((await hide.boundingBox())!.y);
  const below = win.locator(".composer-bar .perm-trigger").first();
  await below.hover();
  await expect(tip).not.toContainText("Hide chats");
  const [t, b] = [(await tip.boundingBox())!, (await below.boundingBox())!];
  expect(t.y + t.height).toBeLessThanOrEqual(b.y);
});
