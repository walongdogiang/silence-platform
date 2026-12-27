// Settings → Accounts and the quota bar's account button (T-227.2) end to end: real core, real Windows
// secure storage, a scripted `codex` first on PATH and an empty CODEX_HOME. The user's own Codex login is
// never read: both the CLI and its login folder are this test's temp files, with made-up identities.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, launchStudio, removeTemp, test, type Studio } from "./fixtures";

test.skip(process.platform !== "win32", "accounts are Windows only for now");

const SECRET = "e2e-made-up-token";
const URL_TEXT = "https://auth.example.invalid/authorize?state=e2e";

function login(who: string): string {
  const claims = Buffer.from(JSON.stringify({ email: `${who}@example.invalid` })).toString("base64url");
  return JSON.stringify({ tokens: { account_id: `acc-${who}`, id_token: `h.${claims}.s`, refresh_token: `${SECRET}-${who}` } });
}

/** `codex login` prints the link, waits for the go file (the browser part), then writes B's login; other calls fail. */
const FAKE_CODEX = `
const fs = require("fs"), path = require("path");
if (process.argv[2] !== "login") process.exit(1);
fs.writeFileSync(path.join(__dirname, "pid"), String(process.pid));
console.log("Open this link: ${URL_TEXT} \\n");
const timer = setInterval(() => {
  if (!fs.existsSync(path.join(__dirname, "go"))) return;
  clearInterval(timer);
  fs.writeFileSync(path.join(process.env.CODEX_HOME, "auth.json"), fs.readFileSync(path.join(__dirname, "b.json")));
}, 50);
`;

async function withAccounts(run: (studio: Studio, bin: string, authFile: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(path.join(os.tmpdir(), "silence-e2e-codex-"));
  const bin = path.join(root, "bin");
  const home = path.join(root, "codex-home");
  mkdirSync(bin);
  mkdirSync(home);
  const authFile = path.join(home, "auth.json");
  writeFileSync(authFile, login("a"));
  writeFileSync(path.join(bin, "b.json"), login("b"));
  writeFileSync(path.join(bin, "codex.js"), FAKE_CODEX);
  writeFileSync(path.join(bin, "codex.cmd"), `@"${process.execPath}" "%~dp0codex.js" %*\r\n`);
  // Windows names it "Path": reuse the name that is there, two spellings would leave it to chance.
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const studio = await launchStudio({ fakeAi: true, env: { CODEX_HOME: home, [pathKey]: `${bin};${process.env[pathKey] ?? ""}` } });
  try {
    await run(studio, bin, authFile);
  } finally {
    await studio.dispose();
    await removeTemp(root);
  }
}

const who = (file: string) => (JSON.parse(readFileSync(file, "utf8")) as { tokens: { account_id: string } }).tokens.account_id;

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("add an account, switch in Settings, switch back from the quota bar", async () => {
  test.setTimeout(120_000);
  await withAccounts(async (studio, bin, authFile) => {
    const { win, app } = studio;
    await win.getByRole("button", { name: "Settings", exact: true }).click();
    const dialog = win.getByRole("dialog", { name: "Settings" });
    await dialog.getByRole("button", { name: "Accounts" }).click();
    await expect(dialog.getByText("a@example.invalid")).toBeVisible();
    await expect(dialog.getByText("Not saved in Studio yet")).toBeVisible();

    // Cancelled first: nothing saved, and it can be started again.
    await dialog.getByRole("button", { name: "Add account" }).click();
    await expect(dialog.getByText(URL_TEXT)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog.getByText("Sign-in cancelled.")).toBeVisible();
    // The CLI itself is gone too, not only the `cmd.exe` around it.
    const pid = Number(readFileSync(path.join(bin, "pid"), "utf8"));
    await expect.poll(() => running(pid)).toBe(false);

    await dialog.getByRole("button", { name: "Add account" }).click();
    await expect(dialog.getByText(URL_TEXT)).toBeVisible();
    writeFileSync(path.join(bin, "go"), "");
    await expect(dialog.getByRole("button", { name: "Use b@example.invalid" })).toBeVisible();
    // Adding never touches the login in use.
    expect(who(authFile)).toBe("acc-a");

    await dialog.getByRole("button", { name: "Use b@example.invalid" }).click();
    // The login that was in use is saved, so it can be used again.
    await expect(dialog.getByRole("button", { name: "Use a@example.invalid" })).toBeVisible();
    expect(who(authFile)).toBe("acc-b");

    await dialog.getByRole("button", { name: "Rename a@example.invalid" }).click();
    const name = dialog.getByRole("textbox", { name: "New name for a@example.invalid" });
    // Esc leaves the name box only.
    await name.press("Escape");
    await expect(name).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Rename a@example.invalid" }).click();
    // The buttons end where the name box ends.
    const box = (await name.boundingBox())!;
    const main = (await dialog.getByRole("button", { name: "Rename", exact: true }).boundingBox())!;
    expect(Math.round(box.width)).toBe(340);
    expect(Math.abs(box.x + box.width - (main.x + main.width))).toBeLessThan(2);
    // Cancel keeps the name; the row's Use button is away while naming.
    await expect(dialog.getByRole("button", { name: "Use a@example.invalid" })).toHaveCount(0);
    await name.fill("Nope");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.getByRole("button", { name: "Rename a@example.invalid" }).click();
    await expect(name).toHaveValue("a@example.invalid");
    await name.fill(" ");
    await expect(dialog.getByRole("button", { name: "Rename", exact: true })).toBeDisabled();
    await name.fill("Work");
    await dialog.getByRole("button", { name: "Rename", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Use Work" })).toBeVisible();

    // Removing asks in place; Esc backs out of the question only.
    const remove = dialog.getByRole("button", { name: "Remove Work from Studio" });
    await remove.click();
    await expect(dialog.getByText("Remove Work from Studio?")).toBeVisible();
    await win.keyboard.press("Escape");
    await expect(dialog.getByText("Remove Work from Studio?")).toHaveCount(0);
    await expect(remove).toBeFocused();

    // Only encrypted copies and labels on disk, and no temp login folder left.
    const store = path.join(studio.dataDir, "accounts");
    const files = readdirSync(store, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
    expect(files.length).toBeGreaterThan(2);
    for (const f of files) expect(readFileSync(path.join(f.parentPath, f.name)).includes(SECRET), f.name).toBe(false);
    expect(readdirSync(store).filter((n) => n.startsWith("tmp-"))).toEqual([]);

    await win.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    // The chat moves to Codex, Codex reports its limit: the bar offers the other account.
    await win.locator(".model-trigger").click();
    await win.getByRole("menuitemradio", { name: "Codex", exact: true }).click();
    await win.keyboard.press("Escape");
    await app.evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send("silence-event", { event: { type: "quota", cli: "codex", status: "exhausted" } });
    });
    const bar = win.locator(".quota-bar").filter({ hasText: "Codex usage limit reached" });
    await bar.getByRole("button", { name: "Use Work" }).click();
    await expect(bar).toHaveCount(0);
    expect(who(authFile)).toBe("acc-a");
  });
});

test("Claude has the terminal's sign-in as a row and can add an account (T-227.3)", async () => {
  await withAccounts(async ({ win }) => {
    await win.getByRole("button", { name: "Settings", exact: true }).click();
    const dialog = win.getByRole("dialog", { name: "Settings" });
    await dialog.getByRole("button", { name: "Accounts" }).click();
    await dialog.getByRole("radio", { name: "Claude" }).or(dialog.getByRole("button", { name: "Claude", exact: true })).or(dialog.getByRole("tab", { name: "Claude" })).first().click();
    await expect(dialog.getByText("Same sign-in as Claude in the terminal")).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByText("In use")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add account" })).toBeEnabled();
    await expect(dialog.getByText("its history is sent with that account")).toBeVisible();
    if (process.env.E2E_SHOTS) await win.screenshot({ path: path.join(process.env.E2E_SHOTS, "claude-accounts.png") });
  });
});
