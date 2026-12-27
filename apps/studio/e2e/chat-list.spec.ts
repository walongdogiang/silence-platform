// T-372.3: the chats of every project in one list. Two throwaway repos; what a chat's AI works in is read from the core.
import type { ElectronApplication, Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { expect, listArchived, newChatButton, startAgain, test, type Studio } from "./fixtures";

const list = (win: Page) => win.locator("aside.history-panel");
const project = (win: Page, name: string) => list(win).getByRole("region", { name, exact: true });
const row = (win: Page, name: string) => list(win).locator(".history-item").filter({ has: win.locator(".history-open", { hasText: name }) });
const open = (win: Page, name: string) => row(win, name).locator(".history-open").click();
const box = (win: Page) => win.getByRole("textbox", { name: /for skills, @ for context/ });
const card = (win: Page) => win.locator(".chat-card");
const projects = (win: Page) => list(win).locator(".history-head-name").allInnerTexts();
const size = (app: ElectronApplication, w: number, h: number) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]!.setSize(s[0]!, s[1]!), [w, h]);
/** Name of the open folder, as the app keeps it. */
const openFolder = (win: Page) => win.evaluate(() => localStorage.getItem("silence.shell.workspace") ?? "").then((p) => path.basename(p));

/** Folder of each chat in the core, by its first message. */
async function folders(win: Page): Promise<Record<string, string>> {
  const got = await win.evaluate(async () => {
    const chats = JSON.parse(localStorage.getItem("silence.chat.history") ?? "[]") as { sessionId: string; title: string }[];
    const out: [string, string][] = [];
    for (const c of chats) out.push([c.title, ((await window.silence.rpc("session.folder", { session_id: c.sessionId })) as { folder: string | null }).folder ?? ""]);
    return out;
  });
  return Object.fromEntries(got.map(([t, f]) => [t, path.basename(f)]));
}

/** Send in the chat that is open and wait for the end of the turn, which comes a moment after the answer. */
async function say(win: Page, text: string, answer = `Fake reply: ${text}`): Promise<void> {
  await box(win).fill(text);
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect(win.getByRole("main").getByText(answer, { exact: true })).toBeVisible();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
}

const blank = (win: Page) => expect(win.getByText("How do you want to start?")).toBeVisible();

async function newChat(win: Page): Promise<void> {
  await newChatButton(win).click();
  await blank(win);
}

/** A second repo, `site`; the folder dialog answers with it from now on. */
async function secondRepo(studio: Studio): Promise<string> {
  const site = path.join(path.dirname(studio.repo), "site");
  mkdirSync(site);
  writeFileSync(path.join(site, "README.md"), "# site\n");
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", ...a], { cwd: site, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  await studio.app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog;
  }, site);
  return site;
}

/** `alpha` in the first project, `bravo` in the second, which is the open one then. */
async function twoProjects(studio: Studio): Promise<string> {
  const { win } = studio;
  await say(win, "alpha");
  const site = await secondRepo(studio);
  await win.keyboard.press("Control+O");
  await blank(win);
  await expect.poll(() => openFolder(win)).toBe("site");
  await say(win, "bravo");
  return site;
}

test("two projects: a click opens the chat and its folder, the groups stay where they are; + and Fork work in their own project", async ({ studio }) => {
  test.setTimeout(150_000);
  const { win } = studio;
  await twoProjects(studio);
  await expect(project(win, "site").locator(".history-item")).toHaveCount(1);
  await expect(project(win, "repo").locator(".history-item")).toHaveCount(1);
  expect(await projects(win)).toEqual(["site", "repo"]);

  await open(win, "Alpha");
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  await expect.poll(() => openFolder(win)).toBe("repo");
  expect(await projects(win)).toEqual(["site", "repo"]);

  // The + of the other project, from a blank chat of this one: a chat there, not the blank one again.
  await newChat(win);
  await project(win, "site").getByRole("button", { name: "New chat in site" }).click();
  await expect.poll(() => openFolder(win)).toBe("site");
  await blank(win);
  await say(win, "charlie");
  expect(await projects(win)).toEqual(["site", "repo"]);

  // A fork of a chat of the project that is not open.
  await row(win, "Alpha").hover();
  await row(win, "Alpha").locator(".history-more").click();
  await win.getByRole("menuitem", { name: "Fork" }).click();
  await expect(project(win, "repo").locator(".history-item.child")).toHaveCount(1);
  await expect.poll(() => openFolder(win)).toBe("repo");
  await say(win, "delta");
  await expect.poll(async () => Object.entries(await folders(win)).map(([t, f]) => `${t}: ${f}`).sort()).toEqual(["Alpha: repo", "Bravo: site", "Charlie: site", "Fork · Alpha: repo"]);

  // Folded, the chat has the dot of its fork; the open one has none.
  await win.getByRole("button", { name: "Fold", exact: true }).click();
  await expect(project(win, "repo").locator(".history-item")).toHaveCount(1);
  await list(win).getByRole("button", { name: "Show 1 chat inside" }).click();
  await expect(project(win, "repo").locator(".history-item.child .history-open")).toHaveText("Alpha");
  // Started again, the open project is at the top.
  await win.reload();
  await expect(row(win, "Bravo")).toHaveCount(1);
  expect(await projects(win)).toEqual(["repo", "site"]);
});

test("a chat opened while another one is still being made: each keeps its own session and folder", async ({ studio }) => {
  const { win, app } = studio;
  await twoProjects(studio);
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const rpc = handlers.get("silence-rpc")!;
    handlers.set("silence-rpc", async (e, method, params) => {
      if (method === "session.create") await new Promise((r) => setTimeout(r, 2500));
      return rpc(e, method, params);
    });
  });
  // New chat here, then a chat of the other project before it is there.
  await newChatButton(win).click();
  await open(win, "Alpha");
  await win.waitForTimeout(4000);
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  expect(await openFolder(win)).toBe("repo");
  // A tab closed meanwhile is no reason to drop the new chat that was asked for.
  await newChat(win);
  await say(win, "extra");
  await newChatButton(win).click();
  await win.keyboard.press("Control+W");
  await win.waitForTimeout(4000);
  await blank(win);
  await open(win, "Alpha");
  // The worktree choice of a blank chat makes its session anew; the user goes on to the other project meanwhile.
  await newChat(win);
  await win.getByRole("button", { name: /^Worktree: / }).click();
  await win.getByRole("menuitemradio").or(win.getByRole("menuitem")).last().click();
  await open(win, "Bravo");
  await win.waitForTimeout(4000);
  await say(win, "second");
  const at = await folders(win);
  expect(at.Bravo).toBe("site");
  expect(at.Alpha).toBe("repo");
  const ids = await win.evaluate(() => (JSON.parse(localStorage.getItem("silence.chat.history") ?? "[]") as { sessionId: string }[]).map((c) => c.sessionId));
  expect(new Set(ids).size).toBe(ids.length);
});

test("the chip and F8 reach a chat that waits in another project, also out of a folded group", async ({ studio }) => {
  const { win } = studio;
  await studio.send("question");
  const ask = win.getByRole("dialog", { name: "Claude is asking you" });
  await expect(ask).toBeVisible();
  await secondRepo(studio);
  await win.keyboard.press("Control+O");
  await blank(win);
  await expect(ask).toHaveCount(0);
  await say(win, "bravo");
  const chip = win.getByRole("button", { name: /^Chats that need you:/ });
  await expect(chip).toHaveText("1 waiting");

  const head = project(win, "repo").getByRole("button", { name: "repo", exact: true });
  await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "false");
  // Under the pointer + stands in the dot's place.
  await win.mouse.move(900, 300);
  await expect(project(win, "repo").getByRole("img", { name: "Inside: Waiting for your answer" })).toBeVisible();
  await chip.click();
  await expect(win.getByRole("menu", { name: "Chats that need you" }).getByRole("menuitem")).toContainText("repo · Which color?");
  await win.keyboard.press("Escape");
  await box(win).focus();
  await win.keyboard.press("F8");
  await expect(ask).toBeVisible();
  await expect.poll(() => openFolder(win)).toBe("repo");
  await expect(row(win, "Question")).toBeVisible();
  // Opened from outside the list, its project comes to the top.
  expect(await projects(win)).toEqual(["repo", "site"]);
});

test("the project folder is gone: the chat can be read, says so, and sends nothing", async ({ studio }) => {
  test.setTimeout(120_000);
  const site = await twoProjects(studio);
  await open(studio.win, "Alpha");
  await expect(studio.win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await studio.app.close();
  // Moved away and back: Windows may still hold a file in it for a moment.
  await expect(() => renameSync(site, `${site}-away`)).toPass({ timeout: 15_000 });
  const app = await startAgain(studio);
  try {
    const win = await app.firstWindow();
    // The first look at the folder takes its time: a message sent before the answer does not go out either.
    await expect(row(win, "Bravo")).toHaveCount(1);
    await app.evaluate(({ ipcMain }) => {
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
      const rpc = handlers.get("silence-rpc")!;
      const g = globalThis as unknown as { __prompts: number };
      g.__prompts = 0;
      let first = true;
      handlers.set("silence-rpc", async (e, method, params) => {
        if (method === "session.prompt") g.__prompts++;
        if (method === "fs.list" && first && /site$/.test(String((params as { workspace?: string }).workspace))) {
          first = false;
          await new Promise((r) => setTimeout(r, 6000));
        }
        return rpc(e, method, params);
      });
    });
    await open(win, "Bravo");
    await box(win).fill("too early");
    await win.getByRole("button", { name: "Send", exact: true }).click();
    await expect(win.locator(".msg-error-body", { hasText: "The project folder is not there any more" })).toBeVisible();
    expect(await app.evaluate(() => (globalThis as unknown as { __prompts: number }).__prompts)).toBe(0);
    await expect(win.getByText("Fake reply: bravo", { exact: true })).toBeVisible();
    const bar = win.getByRole("status").filter({ hasText: "The project folder is not there any more" });
    await expect(bar).toContainText("site");
    // Retry would take the answer away and send nothing.
    await expect(win.getByRole("main").getByRole("button", { name: "Retry" })).toHaveCount(0);
    await box(win).fill("go on");
    await expect(win.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    await win.keyboard.press("Enter");
    await expect(box(win)).toHaveValue("go on");
    // Its + says it too.
    const said: string[] = [];
    win.on("dialog", (d) => {
      said.push(d.message());
      void d.accept();
    });
    // Its only chat is deleted while open: no new one can be made there, and the deleted one does not stay on screen.
    await row(win, "Bravo").hover();
    await row(win, "Bravo").locator(".history-more").click();
    await win.getByRole("menuitem", { name: /^Delete/ }).click();
    await win.locator(".delete-chat-confirm").click();
    await expect.poll(() => said.length).toBe(1);
    await expect(row(win, "Bravo")).toHaveCount(0);
    await expect(win.getByText("Fake reply: bravo", { exact: true })).toHaveCount(0);
    await win.getByRole("button", { name: /^Undo/ }).click();
    await expect(win.getByText("Fake reply: bravo", { exact: true })).toBeVisible();
    await expect(bar).toContainText("site");
    said.length = 0;
    await open(win, "Alpha");
    await expect(bar).toHaveCount(0);
    await project(win, "site").getByRole("button", { name: "New chat in site" }).click();
    await expect.poll(() => said.join()).toContain("The project folder is not there any more");
    renameSync(`${site}-away`, site);
    await open(win, "Bravo");
    await expect(bar).toHaveCount(0);
    await say(win, "back again");
  } finally {
    await app.close().catch(() => {});
  }
});

const pr = (number: number, session: string, over: Record<string, unknown> = {}) => ({ url: `https://github.com/acme/app/pull/${number}`, repo: "acme/app", number, title: `Add the login page ${number}`, state: "open", draft: false, conflict: false, checks: "pass", additions: 48, deletions: 6, sessions: [session], linked_at: number, checked_at: Date.now(), ...over });

test("names have the room, the PR and the dot stand in one column at every width; the card has the rest", async ({ studio }, info) => {
  test.setTimeout(150_000);
  const { win, app } = studio;
  await size(app, 1366, 728);
  const long = ["Upgrade the payment library to the latest version and tell me what else changes", "Faster product search and filters for the whole shop, please, with the old links", "Translate the homepage and every product text to English and to French as well"];
  for (const [i, text] of long.entries()) {
    if (i) await newChat(win);
    await say(win, text);
  }
  await newChat(win);
  const saved = () => win.evaluate(() => (JSON.parse(localStorage.getItem("silence.chat.history") ?? "[]") as { sessionId: string; title: string }[]).map((c) => [c.title, c.sessionId] as const));
  // The list is saved a moment after it changed.
  await expect.poll(async () => (await saved()).filter(([t]) => /^(Upgrade|Faster|Translate)/.test(t)).length).toBe(3);
  const ids = await saved();
  const id = (t: string) => ids.find(([x]) => x.startsWith(t))![1];
  await app.evaluate(({ BrowserWindow }, prs) => BrowserWindow.getAllWindows()[0]!.webContents.send("silence-event", { pr_changed: { prs } }), [pr(1042, id("Faster")), pr(1038, id("Faster"), { state: "merged" }), pr(11, id("Translate"), { conflict: true })]);
  await expect(row(win, "Translate").getByRole("img", { name: "A pull request has a conflict or failed CI" })).toBeVisible();

  const grip = win.getByRole("separator", { name: "Resize the chat list" });
  const measure = async () => {
    await win.mouse.move(900, 300);
    return win.locator(".history-item").evaluateAll((els) =>
      els.map((e) => {
        const name = e.querySelector("strong")!;
        const at = (s: string) => (e.querySelector(s) ? Math.round(e.getBoundingClientRect().right - e.querySelector(s)!.getBoundingClientRect().left) : null);
        return { text: name.textContent!, width: Math.round(name.getBoundingClientRect().width), icon: at(".history-pr svg"), dot: at(".history-dot[role]") };
      }),
    );
  };
  for (const width of [180, 220, 420]) {
    await grip.dblclick();
    await grip.focus();
    for (let w = 220; w !== width; w += width > w ? 20 : -20) await win.keyboard.press(width > w ? "ArrowRight" : "ArrowLeft");
    await box(win).focus();
    const m = await measure();
    expect(m.map((r) => r.text)).toEqual([...long].reverse());
    expect(m.map((r) => r.icon), `PR icons at ${width}`).toEqual([m[0]!.icon, m[0]!.icon, null]);
    expect(m[0]!.dot).not.toBeNull();
    if (width === 220) {
      expect(m[0]!.width).toBeGreaterThanOrEqual(125);
      expect(m[2]!.width).toBeGreaterThanOrEqual(175);
    }
    for (const theme of ["dark", "light"]) {
      await win.evaluate((t) => void (document.documentElement.dataset.theme = t), theme);
      await win.screenshot({ path: info.outputPath(`list-${width}-${theme}.png`), animations: "disabled" });
    }
    await win.evaluate(() => void (document.documentElement.dataset.theme = "dark"));
  }
  await grip.dblclick();

  // The card, by the pointer; not over the row's own buttons. No tooltip besides it.
  await row(win, "Faster").hover();
  await expect(card(win)).toContainText(long[1]!);
  for (const words of ["#1042 Add the login page 1042", "#1038", "Merged", "repo", "Updated"]) await expect(card(win)).toContainText(words);
  await expect(win.locator(".app-tip")).toHaveCount(0);
  await win.screenshot({ path: info.outputPath("card.png"), animations: "disabled" });
  await row(win, "Faster").getByRole("button", { name: "Archive" }).hover();
  await expect(card(win)).toHaveCount(0);
  // And by the keyboard; Esc puts it away and does nothing else.
  await box(win).focus();
  await win.mouse.move(900, 300);
  await list(win).getByPlaceholder("Search").focus();
  for (let i = 0; i < 12 && !(await card(win).count()); i++) {
    await win.keyboard.press("Tab");
    await win.waitForTimeout(450);
  }
  await expect(card(win)).toBeVisible();
  const at = win.locator(".history-open:focus");
  await expect(at).toHaveAttribute("aria-describedby", "chat-card");
  await win.keyboard.press("Escape");
  await expect(card(win)).toHaveCount(0);
  await expect(at).toBeFocused();
});

test("archive from the row: Undo puts the chat back open and pinned; Esc after it does not deny a card that waits", async ({ studio }) => {
  test.setTimeout(120_000);
  const { win } = studio;
  await say(win, "alpha");
  await row(win, "Alpha").hover();
  await row(win, "Alpha").locator(".history-more").click();
  await win.getByRole("menuitem", { name: "Pin" }).click();
  await expect(row(win, "Alpha").getByRole("img", { name: "Pinned" })).toBeVisible();
  const notice = win.getByRole("status").filter({ hasText: "Archived “Alpha”" });

  // The only chat, and Undo at once: the empty chat that was on its way does not take the front (T-369 for archiving).
  await row(win, "Alpha").hover();
  await row(win, "Alpha").getByRole("button", { name: "Archive" }).click();
  await notice.getByRole("button", { name: /Undo/ }).click();
  await win.waitForTimeout(3000);
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  await expect(row(win, "Alpha").getByRole("img", { name: "Pinned" })).toBeVisible();
  await expect(win.getByRole("main").getByRole("tab")).toHaveCount(1);

  await newChat(win);
  await box(win).fill("ask");
  await win.getByRole("button", { name: "Send", exact: true }).click();
  const allow = win.getByRole("button", { name: "Allow", exact: true });
  await expect(allow).toBeVisible();
  await row(win, "Alpha").hover();
  await row(win, "Alpha").getByRole("button", { name: "Archive" }).click();
  await expect(notice).toBeVisible();
  await expect(row(win, "Alpha")).toHaveCount(0);
  await win.keyboard.press("Escape");
  await win.waitForTimeout(500);
  await expect(allow).toBeVisible();

  // The filter menu and the way back take their own button away.
  const denied = async () => {
    await win.keyboard.press("Escape");
    await win.waitForTimeout(500);
    await expect(allow).toBeVisible();
  };
  // The notice goes away with the button that was clicked.
  await notice.getByRole("button", { name: /Undo/ }).click();
  await expect(row(win, "Alpha")).toHaveCount(1);
  await denied();
  for (const item of ["Group by status", "Group by project"]) {
    await list(win).getByRole("button", { name: "Group and filter chats" }).click();
    await win.getByRole("menuitemcheckbox", { name: item }).click();
    await denied();
    // By status, this moves the row to another group.
    await row(win, "Alpha").hover();
    await row(win, "Alpha").locator(".history-more").click();
    await win.getByRole("menuitem", { name: /^Mark as/ }).click();
    await denied();
  }
  await row(win, "Alpha").hover();
  await row(win, "Alpha").getByRole("button", { name: "Archive", exact: true }).click();
  await notice.getByRole("button", { name: "Close" }).click();
  await denied();
  await listArchived(win);
  await denied();
  await list(win).getByRole("button", { name: "Back to active chats" }).click();
  await denied();
  // Among search results an archived chat stays, in another place.
  await list(win).getByPlaceholder("Search").fill("alpha");
  for (const button of ["Unarchive", "Archive"]) {
    await row(win, "Alpha").hover();
    await row(win, "Alpha").getByRole("button", { name: button, exact: true }).click();
    await denied();
  }
  await list(win).getByPlaceholder("Search").fill("");

  // Twice on a row: it is open, and its name can be typed.
  await row(win, "Ask").locator(".history-open").dblclick();
  await win.waitForTimeout(500);
  await expect(list(win).locator(".history-rename input")).toBeFocused();
  await win.keyboard.press("Control+A");
  await win.keyboard.type("Install it");
  await win.keyboard.press("Enter");
  await expect(row(win, "Install it")).toHaveCount(1);
  await win.keyboard.press("Escape");
  await expect(allow).toBeVisible();

  await listArchived(win);
  await expect(row(win, "Alpha")).toHaveCount(1);
  await expect(row(win, "Install it")).toHaveCount(0);
  await list(win).getByRole("button", { name: "Back to active chats" }).click();
  await expect(row(win, "Install it")).toHaveCount(1);
});

test("a name typed in the list: a click elsewhere ends it and keeps the focus there; the card outlives the scrolling of the chat", async ({ studio }) => {
  const { win } = studio;
  await say(win, "alpha");
  await newChat(win);
  await say(win, "bravo");
  await row(win, "Alpha").hover();
  await row(win, "Alpha").locator(".history-more").click();
  await win.getByRole("menuitem", { name: "Rename" }).click();
  await expect(list(win).locator(".history-rename input")).toBeFocused();
  await win.keyboard.type("Renamed");
  await box(win).click();
  await expect(row(win, "Renamed")).toHaveCount(1);
  await expect(box(win)).toBeFocused();
  await win.keyboard.type("fix it now");
  await expect(box(win)).toHaveValue("fix it now");
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toBeVisible();

  // Ended by Enter, the other chat is not opened: what is written stays.
  await row(win, "Renamed").hover();
  await row(win, "Renamed").locator(".history-more").click();
  await win.getByRole("menuitem", { name: "Rename" }).click();
  await win.keyboard.type("Renamed");
  await win.keyboard.press("Enter");
  await win.waitForTimeout(500);
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toBeVisible();
  await expect(box(win)).toHaveValue("fix it now");

  // The open chat scrolls by itself while an answer comes in.
  await row(win, "Renamed").locator(".history-open").hover();
  await expect(card(win)).toContainText("Renamed");
  await win.getByRole("main").evaluate((e) => void e.querySelector(".work-body")!.dispatchEvent(new Event("scroll")));
  await win.waitForTimeout(200);
  await expect(card(win)).toBeVisible();

  // Archived, then deleted while its Undo is there: only the delete can be undone.
  await row(win, "Renamed").getByRole("button", { name: "Archive" }).click();
  await expect(win.getByRole("status").filter({ hasText: "Archived “Renamed”" })).toBeVisible();
  await listArchived(win);
  await row(win, "Renamed").hover();
  await row(win, "Renamed").locator(".history-more").click();
  await win.getByRole("menuitem", { name: /^Delete/ }).click();
  await win.locator(".delete-chat-confirm").click();
  const deleted = win.getByRole("status").filter({ hasText: "Deleted “Renamed”" });
  await expect(deleted).toBeVisible();
  await deleted.getByRole("button", { name: "Close" }).click();
  await win.waitForTimeout(500);
  await expect(win.locator(".undo-toast")).toHaveCount(0);
});

test("Retry and Rewind: no other chat can be opened while the core cuts, so nothing lands in the wrong one", async ({ studio }) => {
  test.setTimeout(200_000);
  const { win, app, repo } = studio;
  // A cut the core refuses is said in a dialog; Playwright would close it unseen. The fake AI can only cut at a chat's first message.
  const alerts: string[] = [];
  win.on("dialog", (d) => {
    alerts.push(d.message());
    void d.accept();
  });
  await say(win, "alpha");
  await newChat(win);
  await say(win, "bravo");
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const rpc = handlers.get("silence-rpc")!;
    handlers.set("silence-rpc", async (e, method, params) => {
      if (method === "session.rewind") await new Promise((r) => setTimeout(r, 2500));
      return rpc(e, method, params);
    });
  });
  const veil = win.getByRole("dialog", { name: "Going back in the chat…" });
  const said = win.getByRole("main").getByText("bravo", { exact: true });
  /** The list and F8 behind it do nothing. */
  const tryToLeave = async () => {
    await expect(veil).toContainText("Going back in the chat…");
    const at = (await row(win, "Alpha").boundingBox())!;
    await win.mouse.click(at.x + 30, at.y + 10);
    await win.keyboard.press("Control+N");
    await expect(veil).toHaveCount(0);
  };
  await said.hover();
  await win.getByRole("main").getByRole("button", { name: "Retry" }).click();
  await tryToLeave();
  await expect(win.getByText("Fake reply: bravo", { exact: true })).toBeVisible();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();

  await said.click({ button: "right" });
  await win.getByRole("menuitem", { name: /^Rewind to here/ }).click();
  await win.getByRole("button", { name: "Rewind", exact: true }).click();
  await tryToLeave();
  await expect(box(win)).toHaveValue("bravo");
  await expect(box(win)).toBeFocused();
  await open(win, "Alpha");
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();

  // A fork takes its moment too: Retry cannot be clicked in between.
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const rpc = handlers.get("silence-rpc")!;
    handlers.set("silence-rpc", async (e, method, params) => {
      if (method === "session.fork") await new Promise((r) => setTimeout(r, 1500));
      return rpc(e, method, params);
    });
  });
  await row(win, "Alpha").hover();
  await row(win, "Alpha").locator(".history-more").click();
  await win.getByRole("menuitem", { name: "Fork" }).click();
  const opening = win.getByRole("dialog", { name: "Opening the chat…" });
  await expect(opening).toHaveCount(1);
  await expect(opening).toHaveCount(0);
  await expect(win.getByRole("main").getByRole("tab", { name: /^Fork · Alpha/ })).toHaveAttribute("aria-selected", "true");
  // Back in Alpha itself; the fork leaves, so its name is one chat's again.
  await win.locator(".history-item.child").hover();
  await win.locator(".history-item.child").getByRole("button", { name: "Archive" }).click();
  await open(win, "Alpha");
  // The question about the repo's own config stands above the veil and can be answered.
  mkdirSync(path.join(repo, ".claude"));
  writeFileSync(path.join(repo, ".claude", "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo hi" }] }] } }));
  await row(win, "Alpha").hover();
  await row(win, "Alpha").locator(".history-more").click();
  await win.getByRole("menuitem", { name: "Fork" }).click();
  const trust = win.locator(".repo-trust");
  await expect(trust).toBeVisible();
  await win.keyboard.press("Tab");
  await trust.locator(".btn-solid").click();
  await expect(trust).toHaveCount(0);
  await expect(opening).toHaveCount(0);
  await expect(win.getByRole("main").getByRole("tab", { name: /^Fork · Alpha/ })).toHaveAttribute("aria-selected", "true");
  await win.locator(".history-item.child").hover();
  await win.locator(".history-item.child").getByRole("button", { name: "Archive" }).click();
  await win.locator(".undo-toast").getByRole("button", { name: "Close" }).click();
  await open(win, "Alpha");

  // Nor by Undo of the notice, which lies above everything else.
  await newChat(win);
  await say(win, "delta");
  await row(win, "Delta").hover();
  await row(win, "Delta").getByRole("button", { name: "Archive" }).click();
  const undo = win.locator(".undo-toast").getByRole("button", { name: /Undo/ });
  await expect(undo).toBeVisible();
  await open(win, "Alpha");
  await win.mouse.move(700, 400);
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  const at = (await undo.boundingBox())!;
  await win.getByRole("main").getByText("alpha", { exact: true }).hover();
  await win.getByRole("main").getByRole("button", { name: "Retry" }).click();
  await expect(veil).toHaveCount(1);
  await win.mouse.click(at.x + 10, at.y + 10);
  await expect(veil).toHaveCount(0);
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  await expect(win.getByText("Fake reply: delta", { exact: true })).toHaveCount(0);

  // A new chat that was still on its way does not come in between.
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const rpc = handlers.get("silence-rpc")!;
    handlers.set("silence-rpc", async (e, method, params) => {
      if (method === "session.create") await new Promise((r) => setTimeout(r, 1500));
      return rpc(e, method, params);
    });
  });
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  // It does when the Rewind is not confirmed.
  await newChatButton(win).click();
  await win.getByRole("main").getByText("alpha", { exact: true }).click({ button: "right" });
  await win.getByRole("menuitem", { name: /^Rewind to here/ }).click();
  await win.getByRole("button", { name: "Cancel", exact: true }).click();
  await blank(win);
  await open(win, "Alpha");
  await newChatButton(win).click();
  await win.getByRole("main").getByText("alpha", { exact: true }).hover();
  await win.getByRole("main").getByRole("button", { name: "Retry" }).click();
  await expect(veil).toHaveCount(1);
  await expect(veil).toHaveCount(0);
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();

  // An AI that never answers does not lock the window for good.
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const rpc = handlers.get("silence-rpc")!;
    // Held by a timer: Electron answers for a promise that nothing holds any more.
    handlers.set("silence-rpc", async (e, method, params) => {
      const answer = await rpc(e, method, params);
      if (method === "session.rewind") await new Promise((r) => setTimeout(r, 90_000));
      return answer;
    });
  });
  await win.waitForTimeout(1000); // the message sent again is a turn of its own
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await win.getByRole("main").getByText("alpha", { exact: true }).hover();
  await win.getByRole("main").getByRole("button", { name: "Retry" }).click();
  await expect(veil).toHaveCount(1);
  /** Whether a click there reaches this button. */
  const reached = (name: string) =>
    win.getByRole("button", { name, exact: true }).first().evaluate((b) => {
      const r = b.getBoundingClientRect();
      return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    });
  for (const name of ["Minimize", "Maximize", "Close"]) expect(await reached(name), name).toBe(true);
  expect(await reached("Settings")).toBe(false);
  expect(alerts).toEqual([]);
});

test("by status, and the search looks past the filter in every project", async ({ studio }) => {
  test.setTimeout(120_000);
  const { win } = studio;
  await twoProjects(studio);
  await list(win).getByRole("button", { name: "Group and filter chats" }).click();
  await win.getByRole("menuitemcheckbox", { name: "Group by status" }).click();
  // The open chat has just finished.
  expect(await projects(win)).toEqual(["Finished", "Earlier"]);
  await newChat(win);
  expect(await projects(win)).toEqual(["Earlier"]);
  await box(win).fill("later");
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect(project(win, "Working").locator(".history-item")).toHaveCount(1);
  await open(win, "Alpha");
  await expect(project(win, "Finished").locator(".history-item")).toHaveCount(1);
  // Opened, its dot is out, and its row stays where it was clicked, until another chat is opened.
  await open(win, "Later");
  await expect(win.getByText("Fake reply after a pause.")).toBeVisible();
  await expect(project(win, "Finished").locator(".history-item")).toHaveCount(1);
  await open(win, "Alpha");
  expect(await projects(win)).toEqual(["Earlier"]);

  // F8 out of the archived view: the group its chat is in unfolds.
  await newChat(win);
  await box(win).fill("question");
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect(win.getByRole("dialog", { name: "Claude is asking you" })).toBeVisible();
  await open(win, "Alpha");
  await project(win, "Needs you").getByRole("button", { name: "Needs you", exact: true }).click();
  await listArchived(win);
  await list(win).getByPlaceholder("Search").fill("alpha");
  await box(win).focus();
  await win.keyboard.press("F8");
  await expect(project(win, "Needs you").locator(".history-item")).toHaveCount(1);
  await win.getByRole("button", { name: "Stop", exact: true }).click();
  await open(win, "Alpha");

  await listArchived(win);
  await expect(list(win).getByText("No archived chats.")).toBeVisible();
  await list(win).getByPlaceholder("Search").fill("bravo");
  await expect(project(win, "site").locator(".history-item")).toHaveCount(1);
  await expect(win.locator(".history-hit").first()).toContainText("site");
  await win.locator(".history-hit").first().click();
  await expect.poll(() => openFolder(win)).toBe("site");
  // How it is grouped is kept; what it shows starts with the active chats.
  await win.reload();
  await expect(row(win, "Bravo")).toHaveCount(1);
  expect(await projects(win)).toEqual(["Earlier"]);
});

test("Preview: each project has its own page, and never the other's", async ({ studio }) => {
  test.setTimeout(120_000);
  const { win, app } = studio;
  const servers: Server[] = [];
  const serve = async (name: string) => {
    const s = createServer((_, res) => res.setHeader("content-type", "text/html").end(`<title>${name}</title><h1>${name}</h1>`));
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}/`;
  };
  try {
    const [shop, site] = [await serve("shop page"), await serve("site page")];
    await twoProjects(studio);
    const url = win.getByRole("textbox", { name: "Address" }).or(win.locator(".preview-url"));
    /** Titles of the pages main holds besides the app's window. */
    const pages = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getTitle()).filter((t) => t.endsWith(" page")));
    const kept = () => win.evaluate(() => Object.values(JSON.parse(localStorage.getItem("silence.preview.urls") ?? "{}") as Record<string, string>).sort());
    const show = async () => {
      if (!(await url.first().isVisible())) await win.keyboard.press("Control+Shift+B");
      await expect(url.first()).toBeVisible();
    };
    await show();
    await url.first().fill(site);
    await url.first().press("Enter");
    await expect.poll(pages).toEqual(["site page"]);

    // A look at the other project without its Preview: the page stays as it is.
    await open(win, "Alpha");
    await expect(url.first()).toBeHidden();
    expect(await pages()).toEqual(["site page"]);
    await show();
    await expect.poll(pages).toEqual([]);
    await expect(url.first()).toHaveValue("");
    await url.first().fill(shop);
    await url.first().press("Enter");
    await expect.poll(pages).toEqual(["shop page"]);
    await expect(win.getByRole("button", { name: "Back", exact: true }).last()).toBeDisabled();

    // Each open in its chat: going there and back shows the page of that project.
    await open(win, "Bravo");
    await expect.poll(pages).toEqual(["site page"]);
    await expect(url.first()).toHaveValue(site);
    await open(win, "Alpha");
    await expect.poll(pages).toEqual(["shop page"]);
    expect(await kept()).toEqual([shop, site].sort());
    // Main keeps the page when the window is loaded again, now with the other project open.
    await project(win, "site").getByRole("button", { name: "New chat in site" }).click();
    await blank(win);
    await say(win, "charlie");
    expect(await pages()).toEqual(["shop page"]);
    await win.reload();
    await expect(row(win, "Charlie")).toHaveCount(1);
    await show();
    await expect.poll(pages).toEqual(["site page"]);
    expect(await kept()).toEqual([shop, site].sort());
  } finally {
    for (const s of servers) s.close();
  }
});
