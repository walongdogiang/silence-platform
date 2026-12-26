import { expect, openNewChat, startAgain, test } from "./fixtures";

// T-192: deleting a chat in the middle of a turn must not leave its "running" state behind.
// Seen from outside: Studio keeps the computer awake while any chat runs (Settings → Notifications),
// so the awake request must end once the deleted chat is gone for good.
test("deleting a running chat says so and ends its run at once; Undo brings back the chat, not the turn", async ({ studio }, info) => {
  const { win, app } = studio;
  // Count the keep-awake requests the main process holds.
  await app.evaluate(({ powerSaveBlocker }) => {
    const g = globalThis as unknown as { __awake: number };
    g.__awake = 0;
    const start = powerSaveBlocker.start.bind(powerSaveBlocker);
    const stop = powerSaveBlocker.stop.bind(powerSaveBlocker);
    powerSaveBlocker.start = (type) => {
      g.__awake++;
      return start(type);
    };
    powerSaveBlocker.stop = (id) => {
      if (powerSaveBlocker.isStarted(id)) g.__awake--;
      return stop(id);
    };
  });
  const awake = () => app.evaluate(() => (globalThis as unknown as { __awake: number }).__awake);

  // Turn the preference on, then reload so the app picks it up (the chat list survives a reload).
  await win.evaluate(() => {
    localStorage.setItem("silence.prefs.v1", JSON.stringify({ keepAwake: true }));
  });
  await win.reload();
  const composer = await openNewChat(win);
  await composer.fill("slow");
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect.poll(awake).toBe(1);

  const agents = win.getByRole("complementary").filter({ has: win.getByRole("button", { name: "Hide chat history" }) });
  await agents.getByText("Slow", { exact: true }).first().hover();
  await agents.getByRole("button", { name: "More actions" }).first().click();
  await win.getByRole("menuitem", { name: /^Delete/ }).click();
  const dialog = win.getByRole("alertdialog", { name: "Delete chat?" });
  await expect(dialog).toContainText("It is still running.");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await win.screenshot({ path: info.outputPath("delete.png") });
  await win.locator(".delete-chat-confirm").click();

  // The AI stops at once, while the chat can still come back (T-351.5).
  const toast = win.locator(".undo-toast");
  await toast.hover(); // holds its countdown
  await expect.poll(awake, { timeout: 15_000 }).toBe(0);
  await expect(toast).toBeVisible();
  // The blank chat that takes its place comes a moment later, and to the front.
  await expect(win.getByRole("main").getByRole("tab", { name: "New chat" })).toBeVisible();

  // Undo: the chat is back with the turn ended, and goes on.
  await toast.getByRole("button", { name: /Undo/ }).click();
  await expect(win.getByText("Running a slow command.")).toBeVisible();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await win.getByRole("textbox", { name: /for skills, @ for context/ }).fill("hello again");
  await win.getByRole("button", { name: "Send", exact: true }).click();
  await expect(win.getByText("Fake reply: hello again")).toBeVisible({ timeout: 20_000 });
  await expect.poll(awake).toBe(0);
});

test("written to on the phone while it can still come back, a deleted chat stays (T-351.5)", async ({ studio }) => {
  const { win, app } = studio;
  await studio.send("alpha");
  await expect(win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  const ids = await win.evaluate(async () => ((await window.silence.rpc("session.list", { external: false })) as { sessions: { session_id: string }[] }).sessions.map((s) => s.session_id));
  const tell = (event: object) =>
    app.evaluate(
      ({ BrowserWindow }, evs) => evs.forEach((ev) => BrowserWindow.getAllWindows()[0]!.webContents.send("silence-event", ev)),
      ids.map((session_id) => ({ session_id, event })),
    );
  const row = win.locator("aside.history-panel .history-item").filter({ hasText: "alpha" });
  const toast = win.locator(".undo-toast");
  const remove = async () => {
    await row.hover();
    await row.locator(".history-more").click();
    await win.getByRole("menuitem", { name: /^Delete/ }).click();
    await win.locator(".delete-chat-confirm").click();
    await expect(toast).toBeVisible();
    await expect(row).toHaveCount(0);
  };

  // A turn the phone starts, and one that waits for a slot. A message that is held back runs nothing.
  await remove();
  await tell({ type: "waiting", messages: [{ id: "m", text: "later", at: 1, held: { why: "stopped" } }] });
  await expect(toast).toBeVisible();
  await tell({ type: "user_prompt", text: "from the phone" });
  await expect(toast).toHaveCount(0);
  await expect(row.locator(".history-dot.running")).toBeVisible();
  await tell({ type: "done", stop: "end_turn" });
  await expect(row.locator(".history-dot.running")).toHaveCount(0);

  await remove();
  await tell({ type: "waiting", messages: [{ id: "m", text: "later", at: 1 }] });
  await expect(toast).toHaveCount(0);
  await expect(row).toHaveCount(1);
  // Written to in Archived, it leaves it, in the core too.
  await tell({ type: "waiting", messages: [] });
  await row.hover();
  await row.locator(".history-more").click();
  await win.getByRole("menuitem", { name: /^Archive/ }).click();
  const group = win.locator("aside.history-panel").getByRole("button", { name: /^Archived/ });
  await expect(group).toHaveText(/Archived \(1\)/);
  const archived = () => win.evaluate(async () => ((await window.silence.rpc("session.list", { external: false })) as { sessions: { archived: boolean }[] }).sessions.some((s) => s.archived));
  await expect.poll(archived).toBe(true);
  await tell({ type: "user_prompt", text: "one more thing" });
  await expect(group).toHaveCount(0);
  await expect(row.locator(".history-dot.running")).toBeVisible();
  await expect.poll(archived).toBe(false);
  await tell({ type: "done", stop: "end_turn" });
  // Nothing was deleted in the core.
  await win.waitForTimeout(500);
  expect(await win.evaluate(async () => ((await window.silence.rpc("session.list", { external: false })) as { sessions: { session_id: string }[] }).sessions.map((s) => s.session_id))).toEqual(expect.arrayContaining(ids));
});

test("deleted while its message goes to a new session: the message never reaches the AI (T-351.5)", async ({ studio }) => {
  test.setTimeout(90_000);
  await studio.send("alpha");
  await expect(studio.win.getByText("Fake reply: alpha", { exact: true })).toBeVisible();
  await expect(studio.win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await studio.app.close();
  const app = await startAgain(studio);
  try {
    const win = await app.firstWindow();
    const row = win.locator("aside.history-panel .history-item").filter({ hasText: "alpha" });
    await row.locator(".history-open").click();
    // The core cannot open the old session: it gives a new one. Then the last call before the message takes its time.
    await app.evaluate(({ ipcMain }) => {
      const g = globalThis as unknown as { __prompts: number; __slow: boolean };
      g.__prompts = 0;
      g.__slow = false;
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
      const rpc = handlers.get("silence-rpc")!;
      handlers.set("silence-rpc", async (e, method, params) => {
        const p = { ...(params as Record<string, unknown>) };
        if (method === "session.create") delete p.reopen_session_id;
        if (method === "session.prompt") g.__prompts++;
        if (method === "session.set_permission") {
          g.__slow = true;
          await new Promise((r) => setTimeout(r, 6000));
        }
        return rpc(e, method, p);
      });
    });
    await win.getByRole("textbox", { name: /for skills, @ for context/ }).fill("beta");
    await win.getByRole("button", { name: "Send", exact: true }).click();
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { __slow: boolean }).__slow)).toBe(true);
    await row.hover();
    await row.locator(".history-more").click();
    await win.getByRole("menuitem", { name: /^Delete/ }).click();
    await win.locator(".delete-chat-confirm").click();
    const toast = win.locator(".undo-toast");
    await toast.hover();
    await win.waitForTimeout(8000);
    expect(await app.evaluate(() => (globalThis as unknown as { __prompts: number }).__prompts)).toBe(0);
    await toast.getByRole("button", { name: /Undo/ }).click();
    await expect(win.locator(".msg-error-body", { hasText: "This message was not sent" })).toBeVisible();
  } finally {
    await app.close().catch(() => {});
  }
});

for (const closed of [false, true])
  test(`something in a deleted chat takes long and cannot be stopped: told before it is gone${closed ? ", also when the notice was closed" : ", and Undo is still there"} (T-351.5)`, async ({ studio }) => {
    test.setTimeout(90_000);
    const { win, app } = studio;
    await studio.send("slow");
    await expect(win.getByText("Running a slow command.")).toBeVisible();
    await app.evaluate(({ ipcMain }) => {
      const g = globalThis as unknown as { __calls: string[] };
      g.__calls = [];
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
      const rpc = handlers.get("silence-rpc")!;
      handlers.set("silence-rpc", async (e, method, params) => {
        if (method === "session.delete") g.__calls.push("delete");
        const r = await rpc(e, method, params);
        if (method !== "session.halt") return r;
        await new Promise((x) => setTimeout(x, 11_000)); // longer than the notice stays
        g.__calls.push("halted");
        return { result: { ok: false } };
      });
    });
    const calls = () => app.evaluate(() => (globalThis as unknown as { __calls: string[] }).__calls);
    const said: string[] = [];
    win.on("dialog", (d) => {
      said.push(d.message());
      void d.accept();
    });
    const row = win.locator("aside.history-panel .history-item").filter({ hasText: "Slow" });
    await row.hover();
    await row.locator(".history-more").click();
    await win.getByRole("menuitem", { name: /^Delete/ }).click();
    await win.locator(".delete-chat-confirm").click();
    const toast = win.locator(".undo-toast");
    await expect(toast).toBeVisible();
    if (closed) await toast.getByRole("button", { name: "Close" }).click();
    else await win.mouse.move(5, 400); // nothing but the stopping holds the time
    await expect.poll(() => said.length, { timeout: 20_000 }).toBe(1);
    expect(said[0]).toContain("could not be stopped and may still be running");
    if (closed) {
      expect(said[0]).not.toContain("Undo");
      await expect.poll(calls).toEqual(["halted", "delete"]);
      return;
    }
    expect(said[0]).toContain("Undo");
    await expect(toast).toBeVisible();
    expect(await calls()).toEqual(["halted"]);
    // Then the time runs, and it is deleted.
    await expect(toast).toHaveCount(0, { timeout: 15_000 });
    await expect.poll(calls).toEqual(["halted", "delete"]);
  });

test("a turn of the phone that starts just as the chat is archived takes it out of Archived (T-351.5)", async ({ studio }) => {
  const { win, app } = studio;
  await studio.send("slow");
  await expect(win.getByText("Running a slow command.")).toBeVisible();
  await app.evaluate(({ ipcMain, BrowserWindow }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const rpc = handlers.get("silence-rpc")!;
    handlers.set("silence-rpc", async (e, method, params) => {
      const r = await rpc(e, method, params);
      const p = params as { session_id: string; if_stopped?: boolean };
      // The core's answer is on its way when the turn starts.
      if (method === "session.archive" && p.if_stopped) BrowserWindow.getAllWindows()[0]!.webContents.send("silence-event", { session_id: p.session_id, event: { type: "user_prompt", text: "from the phone" } });
      return r;
    });
  });
  win.on("dialog", (d) => void d.accept());
  const row = win.locator("aside.history-panel .history-item").filter({ hasText: "Slow" });
  await row.hover();
  await row.locator(".history-more").click();
  await win.getByRole("menuitem", { name: /^Archive/ }).click();
  await win.getByRole("button", { name: "Stop and archive" }).click();
  await expect(row.locator(".history-dot.running")).toBeVisible({ timeout: 20_000 });
  await win.waitForTimeout(1000);
  await expect(win.locator("aside.history-panel").getByRole("button", { name: /^Archived/ })).toHaveCount(0);
  await expect.poll(() => win.evaluate(async () => ((await window.silence.rpc("session.list", { external: false })) as { sessions: { archived: boolean }[] }).sessions.some((s) => s.archived))).toBe(false);
});
