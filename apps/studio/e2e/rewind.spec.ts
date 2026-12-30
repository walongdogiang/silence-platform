import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, newChatButton, test } from "./fixtures";

// T-148: after rewinding the whole chat, "Undo rewind" must be fully visible without scrolling.
test("Undo rewind is fully visible and works after rewinding the whole chat", async ({ studio }) => {
  const { win, repo } = studio;
  await studio.send("slow change");
  await expect(win.getByText("Running a slow command.")).toBeVisible({ timeout: 20_000 });
  // The command starts only once the turn's undo point is taken (T-163: the message goes out before it).
  await expect(win.getByText("echo slow")).toBeVisible({ timeout: 20_000 });
  // A file changed while the turn runs gives the rewind some code to put back.
  writeFileSync(path.join(repo, "README.md"), "# changed\n");
  await win.getByRole("button", { name: /^Stop/ }).click();
  await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();

  await win.getByRole("main").getByText("slow change", { exact: true }).click({ button: "right" });
  await win.getByRole("menuitem", { name: /^Rewind to here/ }).click();
  await win.getByRole("button", { name: "Rewind", exact: true }).click();

  const undo = win.getByRole("button", { name: "Undo rewind" });
  // The rewind restores files with git first; that can take longer than the default 5s.
  await expect(undo).toBeVisible({ timeout: 20_000 });
  await expect(undo).toBeInViewport({ ratio: 1 });

  // T-156: the chat, now empty, stays in the sidebar; left and opened again, "Undo rewind" is still there.
  const row = win.locator(".history-list .history-open");
  await expect(row).toHaveCount(1);
  await expect(win.getByText("No chats yet.")).toHaveCount(0);
  await newChatButton(win).click();
  await expect(undo).toHaveCount(0);
  await row.click();
  await expect(undo).toBeVisible({ timeout: 20_000 });
  await expect(row).toHaveCount(1);

  await undo.click();
  await expect(win.getByText(/^Rewind undone/)).toBeInViewport({ ratio: 1, timeout: 20_000 });
});

// T-405: a message that never reached the core stays on the screen, and is not counted for one the core has.
test("a rewind past a message that was never sent goes to the message picked, on the screen and in the core", async ({ studio }) => {
  const { win, app, dataDir } = studio;
  const alerts: string[] = [];
  win.on("dialog", (d) => {
    alerts.push(d.message());
    void d.accept();
  });
  const main = win.getByRole("main");
  const bubble = (text: string) => win.locator(".msg-user").getByText(text, { exact: true });
  const inCore = () =>
    readdirSync(path.join(dataDir, "chats")).flatMap((id) =>
      readFileSync(path.join(dataDir, "chats", id, "chat.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as { type: string; text: string })
        .flatMap((r) => (r.type === "user" ? [r.text] : [])),
    );
  const say = async (text: string) => {
    await studio.send(text);
    await expect(win.getByText(new RegExp(`^Fake reply: [^]*${text}$`)).last()).toBeVisible({ timeout: 30_000 });
    await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  };
  await say("alpha");
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const rpc = handlers.get("silence-rpc")!;
    let failed = false;
    handlers.set("silence-rpc", async (e, method, params) => {
      if (method === "session.set_mode" && !failed) {
        failed = true;
        throw new Error("the core is away");
      }
      return rpc(e, method, params);
    });
  });
  await studio.send("go on");
  await expect(main.getByText(/the core is away/).first()).toBeVisible();
  // The same words again: only the mark on the first one tells them apart.
  await say("go on");
  await say("delta");
  expect(inCore()).toEqual(["alpha", "go on", "delta"]);

  await bubble("go on").nth(1).click({ button: "right" });
  await win.getByRole("menuitem", { name: /^Rewind to here/ }).click();
  await win.getByRole("button", { name: "Rewind", exact: true }).click();
  await expect(bubble("delta")).toHaveCount(0, { timeout: 20_000 });
  await expect(bubble("go on")).toHaveCount(1);
  await expect.poll(inCore).toEqual(["alpha"]);
  await say("echo");
  expect(inCore()).toEqual(["alpha", "echo"]);
  expect(alerts).toEqual([]);
});
