// Context Usage (T-343): the ring and the panel show the AI the next message goes to, from its own numbers.
import { expect, test } from "./fixtures";

test("the panel shows what fills Claude's context, an AI without a number says so, and it is there after a reload", async ({ studio }) => {
  const { win } = studio;
  await studio.send("hello");
  await expect(win.getByText("Fake reply: hello", { exact: true })).toBeVisible();
  const ring = win.getByRole("button", { name: "Show context usage" });
  await expect(ring).toHaveAttribute("data-tip", "Claude context · 208K / 400K (52%)");

  await ring.click();
  const panel = win.locator(".ctx-report");
  await expect(panel).toContainText("208K / 400K");
  await expect(panel).toContainText("About 159K left before Claude summarizes older messages by itself.");
  await expect(panel).not.toContainText("70%");
  await panel.getByRole("button", { name: /Memory files/ }).click();
  await expect(panel.getByText("D:/ws/AGENTS.md")).toBeVisible();
  await win.screenshot({ path: test.info().outputPath("context-claude.png") });
  await win.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  // Codex is picked but has not answered yet: the ring is about Codex, Claude keeps its own line.
  await win.locator(".model-trigger").click();
  await win.getByRole("menuitemradio", { name: "Codex" }).click();
  await expect(ring).toHaveAttribute("data-tip", "Codex context · no number yet");
  await ring.click();
  await expect(panel).toContainText("Codex tells how full it is with its next answer.");
  await win.screenshot({ path: test.info().outputPath("context-codex-none.png") });
  await win.keyboard.press("Escape");

  await studio.send("and you?");
  await expect(win.getByText("Fake Codex reply.", { exact: true })).toBeVisible();
  await expect(ring).toHaveAttribute("data-tip", "Codex context · 15K / 258K (6%)");
  await ring.click();
  await expect(panel).toContainText("The split (~) is worked out by 5ilence.");
  await win.screenshot({ path: test.info().outputPath("context-codex.png") });
  await panel.getByRole("button", { name: /^Claude 52% as of turn 1/ }).click();
  await expect(panel).toContainText("Messages");
  await win.keyboard.press("Escape");

  await win.reload();
  await expect(win.getByText("Fake Codex reply.", { exact: true })).toBeVisible();
  await expect(ring).toHaveAttribute("data-tip", "Codex context · 15K / 258K (6%)");
});

test("Compact: Claude's memory gets smaller, the messages stay, and Stop leaves the chat usable (T-344)", async ({ studio }) => {
  const { win } = studio;
  const ring = win.getByRole("button", { name: "Show context usage" });
  const panel = win.locator(".ctx-report");
  await studio.send("hello");
  await expect(ring).toHaveAttribute("data-tip", "Claude context · 208K / 400K (52%)");

  await ring.click();
  await win.screenshot({ path: test.info().outputPath("compact-ready.png") });
  await panel.getByRole("button", { name: "Compact", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Compacting…" })).toBeDisabled();
  await win.screenshot({ path: test.info().outputPath("compact-running.png") });
  await win.getByRole("button", { name: "Stop" }).click();
  await expect(win.getByRole("button", { name: "Stop" })).toHaveCount(0);
  await expect(ring).toHaveAttribute("data-tip", "Claude context · 208K / 400K (52%)");

  if (!(await panel.isVisible())) await ring.click();
  await panel.getByRole("button", { name: "Compact", exact: true }).click();
  await expect(win.getByText("Claude compacted its memory of this chat. The messages here stay.")).toBeVisible();
  await expect(ring).toHaveAttribute("data-tip", "Claude context · 38K / 400K (9%)");
  await expect(win.getByText("Fake reply: hello", { exact: true })).toBeVisible();
  await win.screenshot({ path: test.info().outputPath("compact-done.png") });
  await win.keyboard.press("Escape");
  await studio.send("again");
  await expect(win.getByText("Fake reply: again", { exact: true })).toBeVisible();
});

test("another model in a long chat: a line above the box says what is read again, and goes when the old one is back (T-387)", async ({ studio }) => {
  const { win } = studio;
  await studio.send("hello");
  await expect(win.getByText("Fake reply: hello", { exact: true })).toBeVisible();
  await win.locator(".model-trigger").click();
  await win.getByRole("menuitem", { name: "Default" }).click();
  await studio.send("cached one");
  await expect(win.getByText("Fake reply: cached one", { exact: true })).toBeVisible();
  await expect(win.getByRole("button", { name: "Stop" })).toHaveCount(0);
  const line = win.getByText("The model changed: Claude will read about 208K tokens again with your next message.");
  await expect(line).toHaveCount(0);
  await win.getByRole("button", { name: "Show context usage" }).click();
  await expect(win.locator(".ctx-report")).toContainText("Cache: about 60 min left.");
  await win.screenshot({ path: test.info().outputPath("cache-left.png") });
  await win.keyboard.press("Escape");

  await win.locator(".model-trigger").click();
  await win.getByRole("menuitem", { name: "Fake" }).click();
  await expect(line).toBeVisible();
  await win.screenshot({ path: test.info().outputPath("cache-model.png") });
  await win.locator(".quota-bar").getByRole("button", { name: "Use the default model" }).click();
  await expect(line).toHaveCount(0);

  await win.locator(".model-trigger").click();
  await win.getByRole("menuitem", { name: "Fake" }).click();
  await win.locator(".quota-bar").getByRole("button", { name: "Hide" }).click();
  await expect(line).toHaveCount(0);
});

/** Answers of `session.context` wait for `go`; `lost`: from then on they say that the account changed. */
type Held = { go: () => void; asked: number; lost: boolean };

test("a message sent before the context is known does not lose it, and a change of account the core tells later shows (T-387)", async ({ studio }) => {
  const { win, app } = studio;
  await studio.send("cached one");
  await expect(win.getByText("Fake reply: cached one", { exact: true })).toBeVisible();
  const ring = win.getByRole("button", { name: "Show context usage" });
  await expect(ring).toHaveAttribute("data-tip", "Claude context · 208K / 400K (52%)");

  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const rpc = handlers.get("silence-rpc")!;
    const held: Held = { go: () => undefined, asked: 0, lost: false };
    const wait = new Promise<void>((r) => (held.go = r));
    (globalThis as unknown as { held: Held }).held = held;
    handlers.set("silence-rpc", async (e, method, params) => {
      if (method !== "session.context") return rpc(e, method, params);
      held.asked++;
      await wait;
      const got = (await rpc(e, method, params)) as { result: { ais: Array<{ cache?: object }> } };
      return held.lost ? { result: { ais: got.result.ais.map((a) => (a.cache ? { ...a, cache: { ...a.cache, lost: "account" } } : a)) } } : got;
    });
  });
  await win.reload();
  await expect(win.getByText("Fake reply: cached one", { exact: true })).toBeVisible();
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { held: Held }).held.asked)).toBeGreaterThan(0);
  await expect(ring).toHaveAttribute("data-tip", "Claude context · no number yet");
  await studio.send("slow");
  await expect(win.getByRole("button", { name: "Stop" })).toBeVisible();
  await win.evaluate(() => window.dispatchEvent(new Event("focus")));
  await app.evaluate(() => (globalThis as unknown as { held: Held }).held.go());
  await expect(ring).toHaveAttribute("data-tip", "Claude context · 208K / 400K (52%)");
  await expect(win.getByRole("button", { name: "Stop" })).toBeVisible();
  await win.getByRole("button", { name: "Stop" }).click();
  await expect(win.getByRole("button", { name: "Stop" })).toHaveCount(0);

  await studio.send("cached two");
  await expect(win.getByText("Fake reply: cached two", { exact: true })).toBeVisible();
  await expect(win.getByRole("button", { name: "Stop" })).toHaveCount(0);
  const line = win.locator(".quota-bar").getByText("The account changed: Claude will read about 208K tokens again with your next message.");
  await expect(line).toHaveCount(0);
  await app.evaluate(({ BrowserWindow }) => {
    (globalThis as unknown as { held: Held }).held.lost = true;
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send("silence-event", { context_changed: { cli: "claude" } });
  });
  await expect(line).toBeVisible();
});
