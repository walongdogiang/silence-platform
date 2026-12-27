// The phone app in a window of a phone's size, for the phone specs (T-280.10, T-191).
import { randomBytes } from "node:crypto";
import type { Page, TestInfo } from "@playwright/test";
import { TEXT } from "../src/remote/text";
import { expect, launchStudio, type Studio } from "./fixtures";

export type Json = Record<string, unknown>;
type Rpc = <T>(method: string, params?: unknown) => Promise<T>;
export const rpc = <T>(win: Page, method: string, params?: unknown) => win.evaluate(([m, p]) => (window as unknown as { silence: { rpc: Rpc } }).silence.rpc(m as string, p), [method, params] as const) as Promise<T>;

/** `lang`: English unless told otherwise, whatever this computer speaks. */
export type PhoneOptions = { answers?: Record<string, unknown>; init?: () => void; hash?: string; lang?: "en" | "vi" };

/** Instead of an answer the connection is cut. */
export const CUT = Symbol("cut");
/** The core says no, with its word for why (`PhoneErrorCode`). */
export const refused = (code: string, more: Json = {}) => Object.assign(new Error("see Studio on the computer"), { reason: code, more });

/** On, and a phone may ask. Again while a core that is just ending still holds the port. */
const letAsk = (win: Page) => expect.poll(async () => (await rpc<{ listening: boolean }>(win, "remote.set", { enabled: true, pairing: true })).listening).toBe(true);

/** The user's click on what Studio asks: `Allow` or `Deny`, without its panel. Answers with the number shown there. */
export async function answerPhone(win: Page, allow = true): Promise<number> {
  let asking: { id: string; number: number } | undefined;
  await expect.poll(async () => (asking = (await rpc<{ asking?: typeof asking }>(win, "remote.status")).asking)).toBeTruthy();
  await rpc(win, "remote.answer", { id: asking!.id, allow });
  return asking!.number;
}

/** A phone's key without its app: asked for and allowed as the app does it (T-345). */
export async function pairedKey(win: Page, port: number): Promise<string> {
  await letAsk(win);
  const key = randomBytes(32).toString("base64url");
  const at = `http://127.0.0.1:${port}`;
  const ask = async () => (await fetch(`${at}/pair`, { method: "POST", headers: { "Content-Type": "application/json", Origin: at }, body: JSON.stringify({ key, ask: true, device: "iphone" }) })).json();
  expect(await ask()).toEqual({ number: await answerPhone(win) });
  expect(await ask()).toEqual({ ok: true });
  return key;
}

/** The phone app in its own window. `answers`: instead of the core's; a function sees the params, and may answer late. */
export async function openPhone({ app, win }: Studio, port: number, o: PhoneOptions = {}): Promise<{ page: Page; calls: Array<{ method: string; params: Json }>; answers: Record<string, unknown> }> {
  await letAsk(win);
  const opened = app.waitForEvent("window");
  await app.evaluate(({ BrowserWindow }) => void new BrowserWindow({ width: 390, height: 844, useContentSize: true, show: true, webPreferences: { partition: `phone-${Date.now()}` } }).loadURL("about:blank"));
  const page = await opened;
  const calls: Array<{ method: string; params: Json }> = [];
  const answers = o.answers ?? {};
  await page.routeWebSocket(/\/rpc$/, (ws) => {
    const core = ws.connectToServer();
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { id: number; method: string; params?: Json };
      calls.push({ method: m.method, params: m.params ?? {} });
      if (!(m.method in answers)) return core.send(raw);
      const a = answers[m.method];
      const answer = (result: unknown): void => {
        if (result === CUT) return void ws.close();
        const { reason, more } = (result ?? {}) as { reason?: string; more?: Json };
        ws.send(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...(result instanceof Error ? { error: { code: -32600, message: result.message, ...(reason ? { data: { code: reason, ...more } } : {}) } } : { result }) }));
      };
      const result = typeof a === "function" ? (a as (p: Json) => unknown)(m.params ?? {}) : a;
      if (result instanceof Promise) void result.then(answer);
      else answer(result);
    });
  });
  await page.addInitScript((lang) => {
    if (location.protocol === "http:" && !localStorage.getItem("silence.remote.lang")) localStorage.setItem("silence.remote.lang", lang);
  }, o.lang ?? "en");
  if (o.init) await page.addInitScript(o.init);
  const connected = page.getByLabel(TEXT["conn.open"][o.lang === "vi" ? 1 : 0]);
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.getByRole("button", { name: TEXT["pair.do"][o.lang === "vi" ? 1 : 0], exact: true }).click();
  await answerPhone(win);
  await expect(connected).toBeVisible();
  if (o.hash) {
    calls.length = 0;
    await page.goto("about:blank");
    await page.goto(`http://127.0.0.1:${port}/${o.hash}`);
    await expect(connected).toBeVisible();
  }
  return { page, calls, answers };
}

/** From the home screen to the form of a background job (T-327.5). */
export async function newJob(page: Page): Promise<void> {
  await page.getByPlaceholder("Start a chat…").click();
  await page.getByRole("button", { name: "As a background job" }).click();
}

/** One picture per state, kept with the test's results: they are looked at when the page changes. */
export const camera = (page: Page, info: TestInfo) => async (name: string) => void (await info.attach(name, { body: await page.screenshot({ path: info.outputPath(`${name}.png`), animations: "disabled", fullPage: true }), contentType: "image/png" }));

export async function withPhoneStudio(port: number, run: (studio: Studio) => Promise<void>): Promise<void> {
  const studio = await launchStudio({ fakeAi: true, env: { SILENCE_REMOTE_PORT: String(port) } });
  try {
    await run(studio);
  } finally {
    await studio.dispose();
  }
}

/** Texts on screen with less contrast than 4.5:1 to what is behind them; buttons that are off do not count. */
export const faintTexts = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    // `color-mix` comes back as `color(srgb 0.9 0.9 0.9 / 0.5)`: parts of 1, not of 255.
    const rgba = (c: string) => (c.match(/[\d.]+/g) ?? []).map((v, i) => Number(v) * (c.startsWith("color(") && i < 3 ? 255 : 1));
    const lum = (c: number[]) => [0.2126, 0.7152, 0.0722].reduce((sum, k, i) => sum + k * ((c[i]! /= 255) <= 0.03928 ? c[i]! / 12.92 : ((c[i]! + 0.055) / 1.055) ** 2.4), 0);
    const out: string[] = [];
    const check = (el: Element, color: string, text: string) => {
      let opacity = 1;
      let behind: number[] | null = null;
      for (let e: Element | null = el; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        opacity *= Number(s.opacity);
        const b = rgba(s.backgroundColor);
        if (!behind && (b[3] ?? 1) === 1) behind = b.slice(0, 3);
      }
      if (opacity === 0) return; // not on screen: shown under the pointer
      const back = behind ?? [255, 255, 255];
      const front = rgba(color).slice(0, 3).map((v, i) => v * opacity + back[i]! * (1 - opacity));
      const [a, b] = [lum(front), lum([...back])];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5) out.push(`${ratio.toFixed(2)} ${text.slice(0, 40)}`);
    };
    for (const el of document.querySelectorAll("#root *")) {
      if (!el.getClientRects().length || el.closest(":disabled")) continue;
      const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
      if (text) check(el, getComputedStyle(el).color, text);
      if ((el as HTMLInputElement).placeholder) check(el, getComputedStyle(el, "::placeholder").color, (el as HTMLInputElement).placeholder);
    }
    return out;
  });

/** Both looks: every text can be read, nothing is wider than the phone, and there is a picture of it. */
export const looks = (page: Page, shot: (name: string) => Promise<void>) => async (name: string) => {
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    // A panel that is still coming up is see-through.
    await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
    expect(await faintTexts(page), `${name} ${colorScheme}`).toEqual([]);
    expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("#root, .app, .page, .card, footer, header")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className || e.tagName)), `${name} ${colorScheme}: wider than the phone`).toEqual([]);
    await shot(`${name}-${colorScheme}`);
  }
};

/** Texts on the screen that are the app's own English. What also is a word in Vietnamese ("AI") does not count. */
export const english = (page: Page) =>
  page.evaluate((known) => {
    const own = new Set<string>(known);
    const seen = [...document.querySelectorAll("#root *")].filter((e) => e.getClientRects().length).flatMap((e) => [...[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()), e.getAttribute("aria-label") ?? "", e.getAttribute("placeholder") ?? ""]);
    return seen.filter((x) => own.has(x));
  }, Object.values(TEXT).filter(([en, vi]) => en !== vi).map(([en]) => en));
