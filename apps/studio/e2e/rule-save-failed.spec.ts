import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "./fixtures";

// "Always allow" with a broken .claude/settings.local.json (T-206): the step still runs once, the file is left
// as it was, and the chat says why the rule was not saved. Uses the fake AI's "ask" script (npm install left-pad).
test("Always allow with a broken settings.local.json runs the step once and says why", async ({ studio }) => {
  const { win, repo } = studio;
  const file = path.join(repo, ".claude", "settings.local.json");
  const broken = '{ "env": { "KEY": "sk-secret-123" }, "permissions": { "allow": [ ';
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, broken);

  await studio.send("ask");
  // A settings file the core cannot read is a repo-config change: the trust dialog comes first (existing behaviour).
  await win.getByRole("alertdialog", { name: "The repo config changed" }).getByRole("button", { name: "Allow", exact: true }).click();
  await win.getByRole("button", { name: "Choose how long to allow" }).click();
  await win.getByRole("menuitem", { name: /^Always allow/ }).click();

  await expect(win.getByText("Fake reply: installed.", { exact: true })).toBeVisible();
  // The line sits with the turn's steps, folded under "Worked for…" then "Tool details", like the other system lines.
  await win.getByText(/^Worked for/).click();
  await win.getByText("Tool details", { exact: true }).click();
  await expect(win.getByText(/Could not save "Always allow": \.claude\/settings\.local\.json is not valid JSON\. This step ran once/)).toBeVisible();
  // The broken file is untouched and its text is nowhere in the chat.
  expect(readFileSync(file, "utf8")).toBe(broken);
  await expect(win.getByText("sk-secret-123")).toHaveCount(0);
});
