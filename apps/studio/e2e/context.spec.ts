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
