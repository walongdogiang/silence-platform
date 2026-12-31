import { mkdirSync } from "node:fs";
import path from "node:path";
import type { ElectronApplication, Page, TestInfo } from "@playwright/test";
import { blankChat, chatName, expect, newChatButton, test } from "./fixtures";

// T-372.16: each choice under the box says what it does, and a new chat picks its project there.
const size = (app: ElectronApplication, w: number, h: number) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]!.setContentSize(s[0]!, s[1]!), [w, h]);

async function look(win: Page, info: TestInfo, name: string): Promise<void> {
  for (const theme of ["light", "dark"]) {
    await win.evaluate((t) => void (document.documentElement.dataset.theme = t), theme);
    await win.screenshot({ path: info.outputPath(`${name}-${theme}.png`), animations: "disabled" });
  }
}

test("mode, permission and AI: each says in a line what it does; the AI how much of its limit is used, nothing when unknown", async ({ studio }, info) => {
  const { win, app } = studio;
  await size(app, 1366, 728);
  await win.getByRole("button", { name: "Agent", exact: true }).click();
  await expect(win.getByRole("menuitem", { name: "Plan" })).toContainText("Writes a plan first. Nothing changes until you approve it.");
  await look(win, info, "mode");
  await win.keyboard.press("Escape");
  await win.getByRole("button", { name: "Agent", exact: true }).click();

  const perm = win.getByRole("button", { name: /^Permission mode/ });
  await perm.click();
  await expect(win.getByRole("menuitemradio", { name: /^Auto/ })).toContainText("Safe steps run on their own. Risky ones ask you first.");
  // One that cannot be picked says why instead.
  await expect(win.getByRole("menuitemradio", { name: /^Bypass/ })).toContainText("Turn it on in Settings");
  await look(win, info, "permission");
  await win.getByRole("menuitemradio", { name: /^Manual/ }).click();
  await expect(win.getByRole("button", { name: "Permission mode: Manual" })).toBeVisible();

  await win.evaluate(() => localStorage.setItem("silence.quotaUse", JSON.stringify({ claude: { at: Date.now(), used: 0.62 } })));
  await win.reload();
  await expect(win.locator(".composer textarea")).toBeVisible({ timeout: 30_000 });
  const model = win.getByRole("button", { name: "AI, model and effort" });
  await expect(model).toContainText("Claude", { timeout: 30_000 });
  await model.click();
  const ais = win.getByRole("group", { name: "AI for this chat" });
  await expect(ais.getByRole("menuitemradio", { name: "Claude", exact: true })).toHaveText("Claude62%");
  await expect(ais.locator(".usage-ok")).toHaveText("62%");
  await expect(ais.getByRole("menuitemradio", { name: "Codex", exact: true })).toHaveText("Codex");
  const menu = (await win.locator(".model-menu").boundingBox())!;
  expect(menu.y + menu.height).toBeLessThanOrEqual(728);
  await look(win, info, "ai");
  await ais.getByRole("menuitemradio", { name: "Codex", exact: true }).click();
  await expect(ais.getByRole("menuitemradio", { name: "Codex", exact: true })).toHaveAttribute("aria-checked", "true");
  await win.keyboard.press("Escape");
  await studio.send("hello");
  await expect(win.getByRole("main").getByText("Fake Codex reply.").first()).toBeVisible({ timeout: 30_000 });
  await expect(model).toContainText("Codex");
});

test("the model menu: AIs beside models, effort in one click, a search through every AI, Review under the pointer", async ({ studio }, info) => {
  const { win, app } = studio;
  await size(app, 1366, 728);
  const model = win.getByRole("button", { name: "AI, model and effort" });
  await expect(model).toContainText("Claude", { timeout: 30_000 });
  await model.click();
  const menu = win.locator(".model-menu");
  const effort = win.getByRole("group", { name: "Effort" });
  const reviewRow = win.locator(".review-row");
  const review = win.getByRole("dialog", { name: "Review" });
  const box = async (sel: string) => (await win.locator(sel).boundingBox())!;
  expect((await box(".model-ais")).x + (await box(".model-ais")).width).toBeLessThanOrEqual((await box(".model-side")).x + 1);

  // Esc closes it from the search box, where the menu starts.
  await expect(win.getByPlaceholder("Search all models")).toBeFocused();
  await win.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await model.click();

  // Effort: one click, and the menu stays for a model.
  await effort.getByRole("menuitemradio", { name: "High" }).click();
  await expect(effort.getByRole("menuitemradio", { name: "High" })).toHaveAttribute("aria-checked", "true");
  await expect(model).toContainText("High");

  // Its value and arrow stand on one line, whole.
  expect(await reviewRow.evaluate((r) => [...r.children].every((c) => c.scrollWidth <= c.clientWidth + 1 && Math.abs(c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2 - r.getBoundingClientRect().top - r.clientHeight / 2) < 3))).toBe(true);
  await reviewRow.hover();
  await expect(review).toBeVisible();
  await look(win, info, "review-hover");
  // A click on the row it already opened does not close it.
  await reviewRow.click();
  await expect(review).toBeVisible();
  await win.locator(".model-list .model-row").first().hover();
  await expect(review).toHaveCount(0);

  // Reviewers being edited stay, whatever the pointer crosses.
  await reviewRow.hover();
  await review.getByRole("button", { name: "Add reviewer" }).click();
  await win.locator(".model-list .model-row").first().hover();
  await win.waitForTimeout(500);
  await expect(review).toBeVisible();
  await win.keyboard.press("Escape");
  await expect(review).toHaveCount(0);
  if (!(await menu.count())) await model.click();

  // A model of another AI, found by the AI's name: one click takes both.
  await win.getByPlaceholder("Search all models").fill("codex");
  const found = win.locator(".model-list .model-row", { hasText: "Codex" });
  await expect(found.first()).toBeVisible();
  await expect(win.locator(".model-list .model-row", { hasText: "Claude" })).toHaveCount(0);
  await look(win, info, "search");
  await found.first().click();
  await expect(menu).toHaveCount(0);
  await expect(model).toContainText("Codex");

  // No room for two columns: the AIs stand above the models. No room beside the menu: only a click opens Review, over it.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setMinimumSize(300, 300));
  await size(app, 500, 728);
  await expect.poll(() => win.evaluate(() => window.innerWidth)).toBeLessThan(520);
  await model.click();
  // At once: the menu moves a little as it opens.
  const [aisEnd, sideTop] = await win.evaluate(() => [document.querySelector(".model-ais")!.getBoundingClientRect().bottom, document.querySelector(".model-side")!.getBoundingClientRect().top]);
  expect(aisEnd).toBeLessThanOrEqual(sideTop! + 1);
  const at = await box(".model-menu");
  expect(at.x).toBeGreaterThanOrEqual(0);
  expect(at.x + at.width).toBeLessThanOrEqual(await win.evaluate(() => window.innerWidth));
  expect(at.y + at.height).toBeLessThanOrEqual(728);
  await look(win, info, "narrow");
  await reviewRow.hover();
  await win.waitForTimeout(400);
  await expect(review).toHaveCount(0);
  await reviewRow.click();
  await expect(review).toBeVisible();
});

test("a new chat in another project takes two clicks, and what was typed and chosen goes along", async ({ studio }, info) => {
  const { win, app, repo } = studio;
  await size(app, 1366, 728);
  await studio.send("alpha");
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  // Its project is chosen once: a chat with messages does not offer it.
  await expect(win.getByRole("button", { name: /^Project:/ })).toHaveCount(0);

  const other = path.join(path.dirname(repo), "second-project");
  mkdirSync(other, { recursive: true });
  await app.evaluate(({ ipcMain }, dir) => {
    ipcMain.removeHandler("silence-pick-folder");
    ipcMain.handle("silence-pick-folder", () => dir);
  }, other);
  await newChatButton(win).click();
  await expect(blankChat(win)).toBeVisible();
  const box = win.locator(".composer textarea");
  await box.fill("bravo");
  await win.getByRole("button", { name: `Project: ${path.basename(repo)}` }).click();
  await win.getByRole("menuitem", { name: "Open another folder…" }).click();
  await expect(win.getByRole("button", { name: "Project: second-project" })).toBeVisible({ timeout: 20_000 });
  await expect(win.getByText("What should the AI do in second-project?")).toBeVisible();
  await expect(box).toHaveValue("bravo");
  await win.getByRole("button", { name: "Send", exact: true }).click({ timeout: 20_000 });
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toBeVisible({ timeout: 30_000 });

  // Now both are known: one click opens the list, one picks. The model goes along.
  await newChatButton(win).click();
  await expect(blankChat(win)).toBeVisible();
  const model = win.getByRole("button", { name: "AI, model and effort" });
  await model.click();
  await win.getByRole("menuitemradio", { name: "Codex", exact: true }).click();
  await win.keyboard.press("Escape");
  await expect(model).toContainText("Codex");
  await box.fill("charlie");
  await win.getByRole("button", { name: "Project: second-project" }).click();
  await look(win, info, "project");
  await win.getByRole("menuitemradio", { name: new RegExp(`^${path.basename(repo)}`) }).click();
  await expect(win.getByRole("button", { name: `Project: ${path.basename(repo)}` })).toBeVisible();
  await expect(box).toHaveValue("charlie");
  await expect(box).toBeFocused();
  await expect(model).toContainText("Codex");
  await win.getByRole("button", { name: "Send", exact: true }).click({ timeout: 20_000 });
  await expect(chatName(win)).toHaveText("Charlie", { timeout: 30_000 });
  await expect(win.locator(".history-item", { hasText: "Charlie" })).toBeVisible();
  const made = await win.evaluate(() => (JSON.parse(localStorage.getItem("silence.chat.history") ?? "[]") as { title: string; workspace: string }[]).find((x) => /charlie/i.test(x.title))?.workspace);
  await expect.poll(async () => made ?? (await win.evaluate(() => (JSON.parse(localStorage.getItem("silence.chat.history") ?? "[]") as { title: string; workspace: string }[]).find((x) => /charlie/i.test(x.title))?.workspace))).toBe(repo);
});

test("images still being read go along to another project; a folder that is gone keeps the draft; many projects fit", async ({ studio }, info) => {
  const { win, app, repo } = studio;
  await size(app, 1366, 728);
  await studio.send("alpha");
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  const dirs = Array.from({ length: 9 }, (_, i) => path.join(path.dirname(repo), `project-${i}`));
  for (const d of dirs.slice(1)) mkdirSync(d, { recursive: true });
  // As the page starts: it saves its own list when it goes.
  await win.addInitScript((all) => {
    const chats = JSON.parse(localStorage.getItem("silence.chat.history") ?? "[]") as Record<string, unknown>[];
    const one = chats.find((c) => /alpha/i.test(String(c.title)));
    if (!one || chats.length > 5) return;
    localStorage.setItem("silence.chat.history", JSON.stringify([...chats, ...all.map((workspace, i) => ({ ...one, id: `p${i}`, sessionId: "", title: `In ${i}`, workspace, updatedAt: 1000 + i }))]));
  }, dirs);
  await win.reload();
  await expect(win.getByRole("button", { name: /^Project:/ }).or(newChatButton(win)).first()).toBeVisible({ timeout: 30_000 });
  await newChatButton(win).click();
  const project = win.getByRole("button", { name: /^Project:/ });
  await expect(project).toBeVisible({ timeout: 30_000 });
  const box = win.locator(".composer textarea");
  await box.fill("keep me");

  await project.click();
  const menu = (await win.locator(".project-menu").boundingBox())!;
  expect(menu.y + menu.height).toBeLessThanOrEqual(728);
  await expect(win.getByRole("menuitem", { name: "Open another folder…" })).toBeInViewport({ ratio: 1 });
  await look(win, info, "many-projects");
  let said = "";
  win.once("dialog", (d) => ((said = d.message()), void d.accept()));
  await win.getByRole("menuitemradio", { name: /^project-0/ }).click();
  await expect.poll(() => said).toContain("project-0");
  await expect(box).toHaveValue("keep me");

  // Reading takes a while.
  await win.evaluate(() => {
    const real = window.createImageBitmap.bind(window);
    window.createImageBitmap = (async (...a: Parameters<typeof real>) => (await new Promise((r) => setTimeout(r, 1500)), real(...a))) as typeof window.createImageBitmap;
  });
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
  await win.locator('.composer input[type="file"]').setInputFiles({ name: "a.png", mimeType: "image/png", buffer: png });
  await expect(win.getByText("Adding images…")).toBeVisible();
  await project.click();
  await win.getByRole("menuitemradio", { name: /^project-5/ }).click();
  await expect(win.getByRole("button", { name: "Project: project-5" })).toBeVisible();
  await expect(win.locator(".composer-images img")).toHaveCount(1, { timeout: 20_000 });
  await expect(box).toHaveValue("keep me");
});

test("the row under the box keeps to its line in a narrow window", async ({ studio }, info) => {
  const { win, app } = studio;
  for (const w of [1366, 900]) {
    await size(app, w, 700);
    await win.waitForTimeout(200);
    const bar = (await win.locator(".composer-bar").boundingBox())!;
    expect(bar.height).toBeLessThan(40);
    const gauge = (await win.locator(".composer-bar > .composer-tool").boundingBox())!;
    expect(gauge.x + gauge.width).toBeLessThanOrEqual(bar.x + bar.width + 1);
    await win.screenshot({ path: info.outputPath(`bar-${w}.png`), animations: "disabled" });
  }
  // The + stands left of the send button, in the box.
  const plus = (await win.getByRole("button", { name: "Add images" }).boundingBox())!;
  const send = (await win.getByRole("button", { name: "Send", exact: true }).boundingBox())!;
  expect(send.x - plus.x).toBeGreaterThan(200);
});

test("beside the open tools the menus stay in the chat column; a message sent while a project's folder is slow to answer stays on screen", async ({ studio }, info) => {
  const { win, app, repo } = studio;
  await studio.send("alpha");
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  const other = path.join(path.dirname(repo), "slow-project");
  mkdirSync(other, { recursive: true });
  await win.addInitScript((workspace) => {
    const chats = JSON.parse(localStorage.getItem("silence.chat.history") ?? "[]") as Record<string, unknown>[];
    if (chats.length !== 1) return;
    localStorage.setItem("silence.chat.history", JSON.stringify([...chats, { ...chats[0], id: "slow", sessionId: "", title: "Slow one", workspace, updatedAt: 1000 }]));
  }, other);
  await win.reload();
  await newChatButton(win).click();
  const project = win.getByRole("button", { name: /^Project:/ });
  await expect(project).toBeVisible({ timeout: 30_000 });

  // The chat is made: what is opened now is its own.
  await expect(win.getByRole("button", { name: /^Worktree:/ })).toBeVisible({ timeout: 30_000 });
  await size(app, 1100, 720);
  await win.keyboard.press("Control+J");
  await expect(win.getByRole("region", { name: "Panel", exact: true })).toBeVisible();
  await expect.poll(async () => (await win.locator(".chat-col").boundingBox())!.width).toBeLessThan(560);
  const col = (await win.locator(".chat-col").boundingBox())!;
  const triggers = win.locator('.composer-bar button[aria-haspopup="menu"]');
  for (let i = 0; i < (await triggers.count()); i++) {
    await triggers.nth(i).click();
    const menu = (await win.locator(".mode-menu").first().boundingBox())!;
    await win.screenshot({ path: info.outputPath(`narrow-${i}.png`), animations: "disabled" });
    if (await win.locator(".model-menu").count()) {
      // Still two columns, and more than a model or two to see.
      const list = (await win.locator(".model-list").boundingBox())!;
      expect((await win.locator(".model-ais").boundingBox())!.x).toBeLessThan(list.x - 100);
      expect(list.height).toBeGreaterThan(150);
    }
    expect(menu.x, `menu ${i}`).toBeGreaterThanOrEqual(col.x);
    expect(menu.x + menu.width, `menu ${i}`).toBeLessThanOrEqual(col.x + col.width);
    await triggers.nth(i).click();
    await expect(win.locator(".mode-menu")).toHaveCount(0);
  }

  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const rpc = handlers.get("silence-rpc")!;
    handlers.set("silence-rpc", async (e, method, params) => {
      if (method === "fs.list" && /slow-project/.test(String((params as { workspace?: string })?.workspace))) await new Promise((r) => setTimeout(r, 3000));
      return rpc(e, method, params);
    });
  });
  await win.locator(".composer textarea").fill("bravo");
  await project.click();
  await win.getByRole("menuitemradio", { name: /^slow-project/ }).click();
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toBeVisible({ timeout: 20_000 });
  await win.waitForTimeout(3500);
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toBeVisible();
});
