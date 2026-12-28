// T-224: Ctrl+K opens a quick box that jumps to a chat by its title (accents ignored) or runs a command,
// also while the file view has focus. T-372.15: of every project, with what is said in the chats, which comes later.
import { chatName, expect, test, newChatButton, searchBox, showFiles } from "./fixtures";

test("Ctrl+K jumps to a chat by title without accents, runs a command, and closes with Esc", async ({ studio }) => {
  const { win } = studio;
  const box = searchBox(win);

  await studio.send("Chào buổi sáng Đà Nẵng");
  await expect(win.getByText("Fake reply: Chào buổi sáng Đà Nẵng")).toBeVisible();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();

  await newChatButton(win).click();
  await expect(win.getByText("What should the AI do in")).toBeVisible();
  await expect(async () => {
    await studio.send("something else entirely");
    await expect(win.getByRole("main").getByText("something else entirely", { exact: true })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(win.getByText("Fake reply: something else entirely")).toBeVisible();

  // Type the first chat's title without accents: Enter opens it.
  await win.keyboard.press("Control+K");
  await expect(box).toBeVisible();
  await win.keyboard.type("chao buoi sang da nang");
  await expect(box.getByRole("group", { name: "Chats" }).getByRole("option")).toHaveCount(1);
  await expect(box.getByRole("option").first()).toContainText("repo");
  await win.keyboard.press("Enter");
  await expect(box).toHaveCount(0);
  await expect(chatName(win)).toHaveText("Chào buổi sáng Đà Nẵng");

  // As it was left: the text is there, and the first key replaces it.
  await win.keyboard.press("Control+K");
  await expect(box.getByRole("combobox")).toHaveValue("chao buoi sang da nang");
  await expect(box.getByRole("option", { selected: true })).toContainText("Chào buổi sáng Đà Nẵng");
  await win.keyboard.press("Escape");

  // A command: Terminal opens the pane on its tab.
  await win.keyboard.press("Control+K");
  await win.keyboard.type("term");
  await win.keyboard.press("Enter");
  await expect(win.getByRole("tab", { name: "Terminal", exact: true })).toHaveAttribute("aria-selected", "true");

  // Esc closes; Ctrl+K again closes too.
  await win.keyboard.press("Control+K");
  await expect(box).toBeVisible();
  await win.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await win.keyboard.press("Control+K");
  await expect(box).toBeVisible();
  await win.keyboard.press("Control+K");
  await expect(box).toHaveCount(0);
});

test("Ctrl+K still opens while the file view has focus", async ({ studio }) => {
  const { win } = studio;
  await studio.send("hello quick open");
  await expect(win.getByText("Fake reply: hello quick open")).toBeVisible();
  await (await showFiles(win)).getByRole("treeitem", { name: "README.md" }).click();
  const editor = win.getByRole("region", { name: "Code of README.md" });
  await expect(editor).toBeVisible({ timeout: 20_000 });
  await editor.click();
  await win.keyboard.press("Control+K");
  await expect(searchBox(win)).toBeVisible();
});

test("what comes late goes below, and changes neither the highlighted row nor what Enter runs", async ({ studio }, info) => {
  const { win, app } = studio;
  await studio.send("terminal velocity of a swallow");
  await expect(win.getByText("Fake reply: terminal velocity of a swallow")).toBeVisible();
  await newChatButton(win).click();
  await expect(win.getByRole("button", { name: /^Worktree:/ })).toBeVisible();
  // The core takes its time to look in the messages, and Claude desktop has a session with the word too.
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const rpc = handlers.get("silence-rpc")!;
    handlers.set("silence-rpc", async (e, method, params) => {
      if (method === "session.external") return { result: { sessions: [{ backend_session_id: "x1", title: "Terminal colours", workspace: "D:/elsewhere/site", updated_at: "" }] } };
      if (method === "session.search") await new Promise((r) => setTimeout(r, 1500));
      return rpc(e, method, params);
    });
  });
  await win.reload();
  await expect(win.getByText("What should the AI do in")).toBeVisible();
  await expect(win.getByRole("button", { name: /^Worktree:/ })).toBeVisible();

  await win.locator("aside.history-panel").getByRole("button", { name: "Search", exact: true }).click();
  const box = searchBox(win);
  await win.keyboard.type("terminal");
  const rows = box.getByRole("option");
  const picked = box.getByRole("option", { selected: true });
  await expect(rows).toHaveCount(2);
  await expect(box.getByText("Searching messages…")).toBeVisible();
  await win.keyboard.press("ArrowDown");
  await expect(picked).toContainText("Terminal");
  const before = await picked.textContent();
  // A pointer that lies where the late rows come up does not take the highlight.
  const last = (await rows.last().boundingBox())!;
  await win.mouse.move(last.x + 40, last.y + last.height + 60);

  await expect(box.getByRole("group", { name: "In messages" }).getByRole("option")).toHaveCount(2);
  await expect(box.getByRole("group", { name: "Claude desktop / terminal" }).getByRole("option")).toContainText("Terminal colours");
  await expect(box.getByRole("group")).toHaveCount(4);
  expect(await box.getByRole("group").evaluateAll((xs) => xs.map((x) => x.getAttribute("aria-label")))).toEqual(["Chats", "Commands", "In messages", "Claude desktop / terminal"]);
  expect(await picked.textContent()).toBe(before);
  await win.screenshot({ path: info.outputPath("search.png"), animations: "disabled" });
  await win.keyboard.press("Enter");
  await expect(box).toHaveCount(0);
  await expect(win.getByRole("tab", { name: "Terminal", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("typing on after the list was scrolled brings the highlighted row back in view", async ({ studio }) => {
  const { win } = studio;
  await win.evaluate(() => {
    const at = Date.now();
    const xs = Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, sessionId: "", workspace: localStorage.getItem("silence.shell.workspace"), title: `Swallow ${i}`, titleSource: "user", preview: "", updatedAt: at - i, lines: [], started: true }));
    addEventListener("beforeunload", () => localStorage.setItem("silence.chat.history", JSON.stringify(xs)));
  });
  await win.reload();
  await expect(win.locator(".history-item").first()).toBeVisible();
  await win.keyboard.press("Control+K");
  await win.keyboard.type("swal");
  const picked = searchBox(win).getByRole("option", { selected: true });
  await expect(picked).toContainText("Swallow 0");
  await win.locator(".quick-list").evaluate((e) => (e.scrollTop = e.scrollHeight));
  await expect(picked).not.toBeInViewport();
  await win.keyboard.type("l");
  await expect(picked).toBeInViewport();
});
