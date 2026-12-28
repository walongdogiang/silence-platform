// T-281: the file and diff view (Shiki + one table, no Monaco): colours, find, copy, folded parts, line for VS Code.
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, showFiles, test, type Studio } from "./fixtures";

const view = (win: Page, name: string) => win.getByRole("region", { name: `Code of ${name}` });
const openFile = async (win: Page, name: string) => (await showFiles(win)).getByRole("treeitem", { name }).click();

/** Rows drawn for real take exactly the room kept for them (25 rows of 20px), or places on screen drift. */
const blocksFit = (win: Page) =>
  win.evaluate(() => [...document.querySelectorAll<HTMLElement>(".code-near")].every((b) => b.firstElementChild!.getBoundingClientRect().height === b.getBoundingClientRect().height));

/** What Ctrl+C would put on the clipboard now, without touching the real one. */
const copied = (win: Page) =>
  win.evaluate(() => {
    const data = new DataTransfer();
    document.querySelector(".code-scroll")!.dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }));
    return data.getData("text/plain");
  });

/** Hand the open chat a diff, as the core does after an edit. */
async function sendDiff({ app, win, repo }: Studio, name: string, before: string, after: string) {
  await expect.poll(() => win.evaluate(() => /"sessionId":"([^"]+)"/.exec(localStorage.getItem("silence.chat.history") ?? "")?.[1] ?? "")).not.toBe("");
  const session_id = await win.evaluate(() => /"sessionId":"([^"]+)"/.exec(localStorage.getItem("silence.chat.history") ?? "")![1]!);
  await app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0]!.webContents.send("silence-event", p), {
    session_id,
    event: { type: "diff", path: path.join(repo, name), before, after, applied: true },
  });
  await win.getByRole("button", { name: "Open in the Changes panel" }).last().click();
}

test("a file: colours, find, copy of drawn and far rows", async ({ studio }) => {
  const { win, repo } = studio;
  const lines = Array.from({ length: 1000 }, (_, i) => (i % 10 === 4 ? "" : i % 10 === 5 ? "\tif (x\u202E) y();  " : `const value${i + 1} = "text ${i + 1}";`));
  const text = lines.join("\n");
  writeFileSync(path.join(repo, "long.ts"), `${text}\n`);
  await openFile(win, "long.ts");
  const code = view(win, "long.ts");
  await expect(code.locator(".tk-keyword", { hasText: "const" }).first()).toBeVisible();

  // Every row has its place before it is drawn: 1,000 lines of 20px and 8px above and below.
  expect(await code.evaluate((el) => el.scrollHeight)).toBe(1000 * 20 + 16);
  expect(await code.locator(".diff-row").count()).toBeLessThan(300);
  expect(await blocksFit(win)).toBe(true);

  // Ctrl+A takes the file, not the window; the copy is the text itself (tabs, blank lines, rows never drawn).
  await code.click();
  await win.keyboard.press("Control+A");
  expect(await copied(win)).toBe(text);
  // From the middle of line 2 to the middle of line 903, far below what is drawn.
  await code.evaluate((el) => {
    const at = (row: number) => el.querySelector(`[data-row="${row}"] .code`)!;
    document.getSelection()!.setBaseAndExtent(at(1).lastChild!, 0, el.querySelector('[data-from="900"]')!.firstChild!, 0);
    document.getSelection()!.extend(el.querySelector('[data-from="900"]')!.firstChild!, (document.querySelector('[data-from="900"]')!.textContent ?? "").split("\n").slice(0, 2).join("\n").length + 6);
  });
  const part = await copied(win);
  expect(part.startsWith(";\n")).toBe(true);
  expect(part.endsWith(`${lines[901]}\nconst`)).toBe(true);
  expect(part.split("\n")).toHaveLength(902);
  // Scrolling to the far end keeps the selection.
  await code.evaluate((el) => (el.scrollTop = 900 * 20));
  await expect(code.locator('[data-row="880"]')).toBeAttached();
  expect(await copied(win)).toBe(part);

  // Find: starts at the lines on screen, counts, steps and wraps.
  await win.keyboard.press("Control+F");
  const find = win.getByRole("textbox", { name: "Find in file" });
  await expect(find).toBeFocused();
  await find.fill("VALUE99");
  await expect(win.getByRole("status").filter({ hasText: "of" })).toHaveText("2 of 9");
  await expect(code.locator("mark.find-cur")).toBeInViewport();
  await win.keyboard.press("Shift+Enter");
  await win.keyboard.press("Shift+Enter");
  await expect(win.getByRole("status").filter({ hasText: "of" })).toHaveText("9 of 9");
  await expect(code.locator('[data-row="998"] mark.find-cur')).toBeInViewport();
  await find.fill("nowhere");
  await expect(win.getByText("No results")).toBeVisible();
});

test("Esc in the find box never answers a waiting approval card", async ({ studio }) => {
  const { win } = studio;
  await openFile(win, "README.md");
  await studio.send("ask");
  const deny = win.getByRole("button", { name: "Deny", exact: true });
  await expect(deny).toBeVisible();
  await view(win, "README.md").click();
  await win.keyboard.press("Control+F");
  await expect(win.getByRole("textbox", { name: "Find in file" })).toBeFocused();
  await win.keyboard.press("Escape");
  await expect(win.getByRole("textbox", { name: "Find in file" })).toHaveCount(0);
  await expect(view(win, "README.md")).toBeFocused();
  await win.keyboard.press("Escape");
  await expect(deny).toBeVisible();
});

test("a diff: old and new are coloured apart, folded parts open, VS Code gets the line in view", async ({ studio }) => {
  const { app, win } = studio;
  await app.evaluate(({ ipcMain }) => {
    const asked: unknown[] = ((globalThis as Record<string, unknown>).asked = []);
    ipcMain.removeHandler("silence-vscode-available");
    ipcMain.handle("silence-vscode-available", () => true);
    ipcMain.removeHandler("silence-vscode-open");
    ipcMain.handle("silence-vscode-open", (_e, req: { line?: number }) => (asked.push(req.line ?? 0), { ok: true }));
  });
  await win.reload(); // the page asks once whether VS Code is there
  await showFiles(win);
  const lastLine = () => app.evaluate(() => ((globalThis as Record<string, unknown>).asked as number[]).slice(-1)[0]);

  const body = Array.from({ length: 400 }, (_, i) => `const n${i + 1} = ${i + 1};`);
  const before = ["/* a comment", "   of two lines */", ...body].join("\n");
  const after = ["// short", ...body.map((l, i) => (i === 199 ? "const changed = true;" : l))].join("\n");
  await studio.send("hello diff");
  await expect(win.getByText("Fake reply: hello diff")).toBeVisible();
  await sendDiff(studio, "app.ts", before, after);
  const code = view(win, "app.ts");
  await expect(code).toBeVisible();

  // The removed comment does not colour the lines after it.
  await expect(code.locator(".diff-row.del .tk-comment").first()).toBeVisible();
  await expect(code.locator(".diff-row.ctx .tk-keyword").first()).toHaveText("const");
  await expect(code.locator(".diff-row.ctx .tk-comment")).toHaveCount(0);

  const open = win.locator(".diff-filehead").getByRole("button", { name: "Open in VS Code", exact: true });
  const gaps = code.getByRole("button", { name: /unchanged lines/ });
  await expect(gaps).toHaveCount(2);
  expect(await blocksFit(win)).toBe(true);
  await expect(gaps.first()).toHaveText("⋯ 193 unchanged lines");
  await open.click();
  await expect.poll(lastLine).toBe(1); // the first change

  // Opened with the gap at the top edge: its lines show there, not above the view.
  await gaps.first().evaluate((gap) => (gap.closest(".code-scroll")!.scrollTop = (gap as HTMLElement).offsetTop));
  await gaps.first().click();
  await expect(gaps).toHaveCount(1);
  await expect(code.getByText("const n4 = 4;")).toBeInViewport();
  await expect(code).toBeFocused();
  await code.getByText("const n50 = 50;").scrollIntoViewIfNeeded();
  await code.getByText("const n50 = 50;").click();
  await open.click();
  await expect.poll(lastLine).toBe(51); // line 51 of the new file, 52 of the old one

  // A result in the folded end opens it.
  await win.keyboard.press("Control+F");
  await win.getByRole("textbox", { name: "Find in file" }).fill("n399 ");
  await expect(code.locator("mark.find-cur")).toBeInViewport();
  await expect(gaps).toHaveCount(0);
});

/** Hold the first `fs.read` / `fs.read_image` of each path, so a test decides in which order they answer. */
async function holdReads({ app }: Studio, ...names: string[]) {
  await app.evaluate(({ ipcMain }, names) => {
    type Handler = (e: unknown, method: string, params?: { path?: string }) => Promise<unknown>;
    const real = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get("silence-rpc")!;
    const waiting = new Set(names);
    const held = ((globalThis as Record<string, unknown>).heldReads = new Map<string, (fail: boolean) => void>());
    ipcMain.removeHandler("silence-rpc");
    ipcMain.handle("silence-rpc", async (e, method: string, params?: { path?: string }) => {
      const name = params?.path ?? "";
      if (!method.startsWith("fs.read") || !waiting.delete(name)) return real(e, method, params);
      const fail = await new Promise<boolean>((resolve) => held.set(name, resolve));
      return fail ? { error: "read failed late" } : real(e, method, params);
    });
  }, names);
  const isHeld = (name: string) => app.evaluate((_e, n) => ((globalThis as Record<string, unknown>).heldReads as Map<string, unknown>).has(n), name);
  return {
    held: (name: string) => expect.poll(() => isHeld(name)).toBe(true),
    release: (name: string, fail = false) =>
      app.evaluate((_e, [n, f]) => ((globalThis as Record<string, unknown>).heldReads as Map<string, (fail: boolean) => void>).get(n)!(f), [name, fail] as const),
  };
}

test("only the last file clicked is shown, whatever order the reads answer in (T-282)", async ({ studio }) => {
  const { win, repo } = studio;
  for (const n of ["one", "two", "three", "four", "five"]) writeFileSync(path.join(repo, `${n}.ts`), `const ${n} = 1;\n`);
  writeFileSync(path.join(repo, "pic.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
  const reads = await holdReads(studio, "one.ts", "two.ts", "three.ts", "four.ts", "five.ts", "pic.png");
  const image = win.getByRole("dialog", { name: "Image viewer" });
  const settle = () => win.waitForTimeout(400); // a late answer that wrongly shows does so within this time
  const showsTwo = async () => {
    await settle();
    await expect(view(win, "two.ts")).toContainText("const two = 1;");
    await expect(image).toHaveCount(0);
  };

  // The first click answers last.
  await openFile(win, "one.ts");
  await reads.held("one.ts");
  await openFile(win, "two.ts");
  await reads.held("two.ts");
  await reads.release("two.ts");
  await expect(view(win, "two.ts")).toBeVisible();
  await reads.release("one.ts");
  await showsTwo();

  // An old click that fails late changes nothing.
  await openFile(win, "three.ts");
  await reads.held("three.ts");
  await openFile(win, "two.ts");
  await reads.release("three.ts", true);
  await showsTwo();

  // An image clicked before a file does not pop up over it, and the other way round.
  await openFile(win, "pic.png");
  await reads.held("pic.png");
  await openFile(win, "two.ts");
  await reads.release("pic.png");
  await showsTwo();
  await openFile(win, "four.ts");
  await reads.held("four.ts");
  await openFile(win, "pic.png");
  await expect(image).toBeVisible();
  await reads.release("four.ts");
  await settle();
  await win.keyboard.press("Escape");
  await expect(image).toHaveCount(0);
  await expect(win.locator(".code-scroll")).toHaveCount(0); // the tree, as before the two clicks

  // Closing the view also drops a file still being read.
  await openFile(win, "five.ts");
  await reads.held("five.ts");
  await win.getByRole("button", { name: "Close Files" }).click();
  await reads.release("five.ts");
  await settle();
  await expect(win.locator(".code-scroll")).toHaveCount(0);
});
