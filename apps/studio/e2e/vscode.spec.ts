// "Open in VS Code" (T-165). A copy of Node stands in for VS Code: started with the repo as its first
// argument it runs `repo/index.js`, which records the rest. No real VS Code window is ever opened.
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
