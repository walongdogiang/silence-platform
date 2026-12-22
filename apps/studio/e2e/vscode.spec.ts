// "Open in VS Code" (T-165). A copy of Node stands in for VS Code: started with the repo as its first
// argument it runs `repo/index.js`, which records the rest. No real VS Code window is ever opened.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { launchStudio, removeTemp } from "./fixtures";

const win32 = process.platform === "win32";
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
/** PATH without any real `code`. */
const cleanPath = (process.env[pathKey] ?? "")
  .split(path.delimiter)
  .filter((d) => d && !existsSync(path.join(d, win32 ? "code.cmd" : "code")))
  .join(path.delimiter);

function fakeVsCode(dir: string): string {
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  if (win32) {
    writeFileSync(path.join(bin, "code.cmd"), "@echo off\r\n");
    copyFileSync(process.execPath, path.join(dir, "Code.exe"));
  } else {
    writeFileSync(path.join(bin, "code"), `#!/bin/sh\nexec "${process.execPath}" "$@"\n`);
    chmodSync(path.join(bin, "code"), 0o755);
  }
  return bin;
}

test("opens the folder and the viewed file", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "silence-e2e-code-"));
  const record = path.join(dir, "argv.json");
  const studio = await launchStudio({ fakeAi: true, env: { [pathKey]: `${fakeVsCode(dir)}${path.delimiter}${cleanPath}` } });
  try {
    const { win, repo } = studio;
    writeFileSync(path.join(repo, "index.js"), `require("fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)))`);
    const argv = () => (existsSync(record) ? readFileSync(record, "utf8") : "");

    await win.getByRole("button", { name: "Open folder in VS Code" }).click();
    await expect.poll(argv).toBe("[]");

    rmSync(record);
    await win.getByRole("treeitem", { name: "README.md" }).click();
    await win.getByRole("button", { name: "Open in VS Code", exact: true }).click();
    await expect.poll(argv).toBe(JSON.stringify([path.join(repo, "README.md")]));

    // A `file:line` reference in a reply scrolls the viewer there, and VS Code opens at that line.
    writeFileSync(path.join(repo, "long.ts"), Array.from({ length: 300 }, (_, i) => `// line ${i + 1}`).join("\n"));
    await studio.send("see `long.ts:200`");
    rmSync(record);
    await win.getByRole("button", { name: "long.ts:200", exact: true }).last().click();
    await expect(win.locator(".diff-editor").getByText("// line 200")).toBeVisible();
    await win.getByRole("button", { name: "Open in VS Code", exact: true }).click();
    await expect.poll(argv).toBe(JSON.stringify(["--goto", `${path.join(repo, "long.ts")}:200`]));
  } finally {
    await studio.dispose();
    await removeTemp(dir);
  }
});

test("opens the file the agent couldn't edit, from the notice under the turn (T-218)", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "silence-e2e-code-"));
  const record = path.join(dir, "argv.json");
  const studio = await launchStudio({ fakeAi: true, env: { [pathKey]: `${fakeVsCode(dir)}${path.delimiter}${cleanPath}` } });
  try {
    const { win, repo } = studio;
    writeFileSync(path.join(repo, "index.js"), `require("fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)))`);
    // The user's own permission file: the agent may not write it (hard block), the user fixes it in VS Code.
    const file = path.join(repo, ".claude", "settings.local.json");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "{}\n");
    const argv = () => (existsSync(record) ? readFileSync(record, "utf8") : "");

    await studio.send("locked-file");
    const notice = win.getByRole("region", { name: "File the agent couldn't edit" });
    await notice.getByRole("button", { name: "Open in VS Code", exact: true }).click();
    await expect.poll(argv).toBe(JSON.stringify([file]));
  } finally {
    await studio.dispose();
    await removeTemp(dir);
  }
});

test("opens the file an approval card wants to edit, and the card keeps waiting (T-219)", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "silence-e2e-code-"));
  const record = path.join(dir, "argv.json");
  const studio = await launchStudio({ fakeAi: true, env: { [pathKey]: `${fakeVsCode(dir)}${path.delimiter}${cleanPath}` } });
  try {
    const { win, repo } = studio;
    // Committed, so the chat's own worktree has it too: the edit moves the chat there first (T-228).
    writeFileSync(path.join(repo, "index.js"), `require("fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(1)))`);
    for (const args of [["add", "index.js"], ["commit", "-q", "-m", "record"]]) {
      execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", ...args], { cwd: repo, stdio: "ignore" });
    }
    await win.getByRole("button", { name: "Permission mode: Auto" }).click();
    await win.getByRole("menuitemradio", { name: /^Manual/ }).click();

    await studio.send("edit-files");
    const card = win.getByRole("alertdialog", { name: "Needs your approval" });
    await expect(card).toContainText("Allow editing README.md?");
    const open = card.getByRole("button", { name: "Open in VS Code", exact: true });
    await open.click();
    await expect.poll(() => (existsSync(record) ? readFileSync(record, "utf8") : "")).toContain("README.md");
    const [root, file] = JSON.parse(readFileSync(record, "utf8")) as [string, string];
    expect(path.relative(repo, root).startsWith("..")).toBe(true); // the chat's worktree, not the opened repo
    expect(file).toBe(path.join(root, "README.md"));
    // Neither allowed nor denied: the same card is still there, and Allow still works.
    await expect(card).toContainText("Allow editing README.md?");
    await expect(win.getByRole("button", { name: "Stop" })).toBeVisible();
    await card.getByRole("button", { name: /^Allow/ }).click();

    // The next card creates a file: nothing to open yet.
    await expect(card).toContainText("Allow creating new-note.md?");
    await expect(open).toHaveCount(0);
    await card.getByRole("button", { name: /^Deny ?Esc$/ }).click();
    await expect(win.getByText("Fake reply: README.md edited, new-note.md not created.", { exact: true })).toBeVisible();
  } finally {
    await studio.dispose();
    await removeTemp(dir);
  }
});

test("opens `app/[id]/page.tsx` from a card that has no preview, as Codex and agy cards (T-276)", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "silence-e2e-code-"));
  const record = path.join(dir, "argv.json");
  const studio = await launchStudio({ fakeAi: true, env: { [pathKey]: `${fakeVsCode(dir)}${path.delimiter}${cleanPath}` } });
  try {
    const { win, repo } = studio;
    writeFileSync(path.join(repo, "index.js"), `require("fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(1)))`);
    mkdirSync(path.join(repo, "app", "[id]"), { recursive: true });
    writeFileSync(path.join(repo, "app", "[id]", "page.tsx"), "export default 1;\n");
    // Committed, so the chat's own worktree has it too (T-228).
    for (const args of [["add", "index.js", "app"], ["commit", "-q", "-m", "page"]]) {
      execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", ...args], { cwd: repo, stdio: "ignore" });
    }
    await win.getByRole("button", { name: "Permission mode: Auto" }).click();
    await win.getByRole("menuitemradio", { name: /^Manual/ }).click();

    await studio.send("edit-blind");
    const card = win.getByRole("alertdialog", { name: "Needs your approval" });
    await card.getByRole("button", { name: "Open in VS Code", exact: true }).click();
    await expect.poll(() => (existsSync(record) ? readFileSync(record, "utf8") : "")).toContain("page.tsx");
    const [root, file] = JSON.parse(readFileSync(record, "utf8")) as [string, string];
    expect(path.relative(repo, root).startsWith("..")).toBe(true); // the chat's worktree, not the opened repo
    expect(file).toBe(path.join(root, "app", "[id]", "page.tsx"));
    await card.getByRole("button", { name: /^Deny ?Esc$/ }).click();
    await expect(win.getByText("Fake reply: page not edited.", { exact: true })).toBeVisible();
    // The turn is over: closing Studio while one still runs can take very long.
    await expect(win.getByRole("button", { name: "Send", exact: true })).toBeVisible({ timeout: 15_000 });
  } finally {
    await studio.dispose();
    await removeTemp(dir);
  }
});

test("no button without VS Code", async () => {
  const studio = await launchStudio({ fakeAi: true, env: { [pathKey]: cleanPath } });
  try {
    const { win } = studio;
    await win.getByRole("treeitem", { name: "README.md" }).click();
    await expect(win.getByRole("button", { name: "Close the Changes panel" })).toBeVisible();
    await expect(win.getByRole("button", { name: /in VS Code/ })).toHaveCount(0);
  } finally {
    await studio.dispose();
  }
});
