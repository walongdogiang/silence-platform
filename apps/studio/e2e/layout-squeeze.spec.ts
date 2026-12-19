import { expect, test } from "./fixtures";

// T-220: three display bugs seen on the real app at 1366×728.
// 1. Opening the pane left the chat ~290px wide and the AI·model·effort button shrank to nothing:
//    now the chat history bar folds while the pane is open, and the button keeps a minimum width.
// 2. A turn that only ran a command said "Explored 1 file".
// 3. The Context Usage panel ignored Esc, clicks elsewhere and a chat change.

test("opening the pane folds the chat history bar; the model button stays", async ({ studio }) => {
  const { win, app } = studio;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1366, 728));
  const hideAgents = win.getByRole("button", { name: "Hide chat history" });
  const showAgents = win.getByRole("button", { name: "Show chat history" });
  const model = win.getByRole("button", { name: "AI, model and effort" });
  await expect(hideAgents).toBeVisible();

  await win.keyboard.press("Control+j");
  await expect(win.getByRole("tab", { name: "Terminal", exact: true })).toBeVisible();
  await expect(hideAgents).toHaveCount(0);
  await expect(showAgents).toBeVisible();
  await expect(model).toBeVisible();
  expect((await model.boundingBox())?.width ?? 0).toBeGreaterThan(80);
  // T-222: the spelled-out worktree chip gives way first; the context ring stays in the row.
  await expect(win.getByRole("button", { name: "Show context usage" })).toBeVisible();

  // Shown by hand: it stays while the pane is open.
  await showAgents.click();
  await expect(hideAgents).toBeVisible();

  // Pane closed: the bar is back as the user left it; next time the pane opens it folds again.
  await win.keyboard.press("Control+j");
  await expect(hideAgents).toBeVisible();
  await win.keyboard.press("Control+j");
  await expect(hideAgents).toHaveCount(0);
});

test("a turn that only ran a command says so", async ({ studio }) => {
  const { win } = studio;
  await studio.send("ask");
  await win.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(win.getByText("Fake reply: installed.", { exact: true })).toBeVisible();
  await win.getByText(/^Worked for/).last().click();
  // The e2e repo is a git repo: the Auto chat's first `npm install` was soft-stopped before it moved to its
  // own worktree (T-228), so the turn shows that step too.
  await expect(win.getByText("Ran 2 commands", { exact: true })).toBeVisible();
  await expect(win.getByText(/^Explored/)).toHaveCount(0);
});

test("the Context Usage panel closes on Esc, a click elsewhere and a chat change", async ({ studio }) => {
  const { win } = studio;
  await studio.send("hello");
  await expect(win.getByText("Fake reply: hello", { exact: true })).toBeVisible();
  const ring = win.getByRole("button", { name: "Show context usage" });
  const panel = win.getByText("Context Usage", { exact: true });

  await ring.click();
  await expect(panel).toBeVisible();
  await win.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  await ring.click();
  await expect(panel).toBeVisible();
  await win.getByText("Fake reply: hello", { exact: true }).click();
  await expect(panel).toHaveCount(0);

  await ring.click();
  await expect(panel).toBeVisible();
  await win.keyboard.press("Control+n");
  await expect(panel).toHaveCount(0);
});
