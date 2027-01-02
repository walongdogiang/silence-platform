// Settings → Accounts and the quota bar's account button (T-227.2) end to end: real core, real Windows
// secure storage, a scripted `codex` first on PATH and an empty CODEX_HOME. The user's own Codex login is
// never read: both the CLI and its login folder are this test's temp files, with made-up identities.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

async function withAccounts(run: (studio: Studio, bin: string, authFile: string) => Promise<void>, lockedKey = false, signedOut = false): Promise<void> {
  const root = mkdtempSync(path.join(os.tmpdir(), "silence-e2e-codex-"));
  const bin = path.join(root, "bin");
  const home = path.join(root, "codex-home");
  mkdirSync(bin);
  mkdirSync(home);
  const authFile = path.join(home, "auth.json");
  if (!signedOut) writeFileSync(authFile, login("a"));
  writeFileSync(path.join(bin, "b.json"), login("b"));
  writeFileSync(path.join(bin, "codex.js"), FAKE_CODEX);
  writeFileSync(path.join(bin, "codex.cmd"), `@"${process.execPath}" "%~dp0codex.js" %*\r\n`);
  // Windows names it "Path": reuse the name that is there, two spellings would leave it to chance.
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  // A key that Windows cannot open, as after a reset profile.
  const data = path.join(root, "core-data");
  if (lockedKey) {
    mkdirSync(path.join(data, "accounts"), { recursive: true });
    writeFileSync(path.join(data, "accounts", "key.bin"), "sealed for somebody else");
  }
  const studio = await launchStudio({ fakeAi: true, env: { ...(lockedKey ? { SILENCE_CORE_DATA: data } : {}), CODEX_HOME: home, ...(signedOut ? { SILENCE_E2E_LOOKS: "codex", CODEX_API_KEY: "", CODEX_ACCESS_TOKEN: "", OPENAI_API_KEY: "" } : {}), [pathKey]: `${bin};${process.env[pathKey] ?? ""}` } });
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

/** A picture for a person to look at, only when `E2E_SHOTS` names a folder. */
const shot = async (win: Studio["win"], name: string) => {
  if (process.env.E2E_SHOTS) await win.screenshot({ path: path.join(process.env.E2E_SHOTS, `${name}.png`) });
};

test("add an account, switch in Settings, switch back from the quota bar", async () => {
  test.setTimeout(120_000);
  await withAccounts(async (studio, bin, authFile) => {
    const { win, app } = studio;
    await win.getByRole("button", { name: "Settings", exact: true }).click();
    const dialog = win.getByRole("dialog", { name: "Settings" });
    await dialog.getByRole("button", { name: "Accounts" }).click();
    await expect(dialog.getByText("a@example.invalid")).toBeVisible();

    // Cancelled first: nothing saved, and it can be started again.
    await dialog.getByRole("button", { name: "Add a Codex account" }).click();
    await expect(dialog.getByText(URL_TEXT)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog.getByText("Sign-in cancelled.")).toBeVisible();
    // The CLI itself is gone too, not only the `cmd.exe` around it.
    const pid = Number(readFileSync(path.join(bin, "pid"), "utf8"));
    await expect.poll(() => running(pid)).toBe(false);

    await dialog.getByRole("button", { name: "Add a Codex account" }).click();
    await expect(dialog.getByText(URL_TEXT)).toBeVisible();
    writeFileSync(path.join(bin, "go"), "");
    await expect(dialog.getByRole("button", { name: "Use b@example.invalid" })).toBeVisible();
    // Adding never touches the login in use.
    expect(who(authFile)).toBe("acc-a");

    await dialog.getByRole("button", { name: "Use b@example.invalid" }).click();
    // The terminal's own account stays in the list, and keeps its login (T-418.1).
    await expect(dialog.getByRole("button", { name: "Use a@example.invalid" })).toBeVisible();
    await shot(win, "accounts-two");
    expect(who(authFile)).toBe("acc-a");
    await expect(dialog.getByRole("button", { name: "Rename a@example.invalid" })).toHaveCount(0);

    await dialog.getByRole("button", { name: "Rename b@example.invalid" }).click();
    const name = dialog.getByRole("textbox", { name: "New name for b@example.invalid" });
    // Esc leaves the name box only.
    await name.press("Escape");
    await expect(name).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Rename b@example.invalid" }).click();
    // The buttons end where the name box ends.
    const box = (await name.boundingBox())!;
    const main = (await dialog.getByRole("button", { name: "Rename", exact: true }).boundingBox())!;
    expect(Math.round(box.width)).toBe(340);
    expect(Math.abs(box.x + box.width - (main.x + main.width))).toBeLessThan(2);
    // Cancel keeps the name; the row's other buttons are away while naming.
    await expect(dialog.getByRole("button", { name: "Remove b@example.invalid from Studio" })).toHaveCount(0);
    await name.fill("Nope");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.getByRole("button", { name: "Rename b@example.invalid" }).click();
    await expect(name).toHaveValue("b@example.invalid");
    await name.fill(" ");
    await expect(dialog.getByRole("button", { name: "Rename", exact: true })).toBeDisabled();
    await name.fill("Work");
    await dialog.getByRole("button", { name: "Rename", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Rename Work" })).toBeVisible();

    // Removing asks in place; Esc backs out of the question only.
    const remove = dialog.getByRole("button", { name: "Remove Work from Studio" });
    await remove.click();
    await expect(dialog.getByText("Remove Work from Studio?")).toBeVisible();
    await shot(win, "accounts-removing");
    await win.keyboard.press("Escape");
    await expect(dialog.getByText("Remove Work from Studio?")).toHaveCount(0);
    await expect(remove).toBeFocused();

    // No login in the core's data, only who and which folder, and no temp login folder left.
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
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send("silence-event", { ai_limits: { limits: { codex: { out: { at: Date.now() } } } } });
    });
    const bar = win.locator(".quota-bar").filter({ hasText: "Codex usage limit reached" });
    await bar.getByRole("button", { name: "Use a@example.invalid" }).click();
    await expect(bar).toHaveCount(0);
    expect(who(authFile)).toBe("acc-a");

    // Removing for real: the other account goes, the one in use stays.
    await win.getByRole("button", { name: "Settings", exact: true }).click();
    await dialog.getByRole("button", { name: "Accounts" }).click();
    await dialog.getByRole("button", { name: "Remove Work from Studio" }).click();
    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(dialog.getByText("Work", { exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("region", { name: "Codex", exact: true }).getByText("In use")).toHaveCount(1);
    expect(who(authFile)).toBe("acc-a");
  });
});

test("a locked store starts over with a new key; then the terminal's own account can be added (T-437.1)", async () => {
  test.setTimeout(120_000);
  await withAccounts(async ({ win }, bin, authFile) => {
    writeFileSync(path.join(bin, "b.json"), login("a"));
    const store = path.join(path.dirname(bin), "core-data", "accounts");
    await win.getByRole("button", { name: "Settings", exact: true }).click();
    const dialog = win.getByRole("dialog", { name: "Settings" });
    await dialog.getByRole("button", { name: "Accounts" }).click();
    await shot(win, "accounts-locked");
    await dialog.getByRole("button", { name: "Start over" }).click();
    await expect(dialog.getByText("Make a new key?")).toBeVisible();
    await shot(win, "accounts-locked-asking");
    expect(readFileSync(path.join(store, "key.bin"), "utf8")).toBe("sealed for somebody else");
    await dialog.getByRole("button", { name: "Start over" }).click();

    await dialog.getByRole("button", { name: "Add a Codex account" }).click();
    await expect(dialog.getByText(URL_TEXT)).toBeVisible();
    writeFileSync(path.join(bin, "go"), "");
    const codex = dialog.getByRole("region", { name: "Codex", exact: true });
    await expect(codex.getByText("a@example.invalid is saved.")).toBeVisible();
    await expect(codex.getByText("Signed in in the terminal")).toBeVisible();
    await shot(win, "accounts-same");
    await codex.getByRole("button", { name: "Use a@example.invalid", exact: true }).click();
    await expect(codex.getByRole("button", { name: "Use a@example.invalid (Signed in in the terminal)" })).toBeVisible();
    expect(readFileSync(authFile, "utf8")).toBe(login("a"));
    const old = readdirSync(store).filter((n) => n.endsWith(".old"));
    expect(old).toHaveLength(1);
    expect(readFileSync(path.join(store, old[0]!), "utf8")).toBe("sealed for somebody else");
  }, true);
});

test("an AI that is signed out is marked, and its chat leads to the sign-in and to Use (T-437.2)", async ({}, info) => {
  test.setTimeout(120_000);
  await withAccounts(
    async (studio, bin, authFile) => {
      const { win } = studio;
      const shots = async (name: string) => {
        for (const theme of ["dark", "light"]) {
          await win.evaluate((v) => (document.documentElement.dataset.theme = v), theme);
          await win.screenshot({ path: info.outputPath(`${name}-${theme}.png`), animations: "disabled" });
        }
      };
      const bar = win.locator(".quota-bar").filter({ hasText: "Codex is not signed in" });
      const codex = win.getByRole("menuitemradio", { name: "Codex", exact: true });
      const mark = codex.locator(".model-cli-verify");
      await studio.send("hello");
      await expect(win.getByText("Fake reply: hello", { exact: true })).toBeVisible();
      await expect(bar).toHaveCount(0);
      await win.locator(".model-trigger").click();
      await expect(mark).toBeVisible();
      await mark.hover();
      await expect(win.getByText("Codex cannot answer before you sign in.")).toBeVisible();
      await shots("1-picker");
      await codex.click();
      await win.keyboard.press("Escape");
      await expect(bar).toBeVisible();
      await shots("2-bar");

      // It only warns: a message still goes out.
      await studio.send("anyway");
      await expect(win.getByRole("main").getByText("anyway", { exact: true }).first()).toBeVisible();

      await bar.getByRole("button", { name: "Sign in" }).click();
      const dialog = win.getByRole("dialog", { name: "Settings" });
      const group = dialog.getByRole("region", { name: "Codex", exact: true });
      await expect(group.getByText(URL_TEXT)).toBeVisible();
      await shots("3-settings");
      // Asked twice: the one that is open already, and no complaint.
      await win.keyboard.press("Escape");
      await bar.getByRole("button", { name: "Sign in" }).click();
      await expect(group.getByText(URL_TEXT)).toBeVisible();
      await expect(group.getByRole("alert")).toHaveCount(0);
      writeFileSync(path.join(bin, "go"), "");
      await expect(group.getByRole("button", { name: "Use b@example.invalid" })).toBeVisible();
      await win.keyboard.press("Escape");

      // No account is changed while a turn runs, and on a busy computer the one above may still do.
      await expect(win.getByText(/^Worked for/)).toHaveCount(2, { timeout: 60_000 });
      // Saved, and not in use yet: one click in the chat.
      const use = bar.getByRole("button", { name: "Use b@example.invalid" });
      await expect(use).toBeVisible();
      await shots("4-saved");
      await win.evaluate(() => (document.documentElement.style.zoom = "1.6"));
      await shots("5-narrow");
      await win.evaluate(() => (document.documentElement.style.zoom = ""));
      await use.click();
      await expect(bar).toHaveCount(0);
      await expect(win.getByRole("textbox", { name: /for skills, @ for context/ })).toBeFocused();
      await win.locator(".model-trigger").click();
      await expect(codex).toBeVisible();
      await expect(mark).toHaveCount(0);
      expect(existsSync(authFile), "the login of the terminal is left alone").toBe(false);
    },
    false,
    true,
  );
});

test("signed in and out again in a terminal: the warning goes and comes when the user comes back (T-437.2)", async () => {
  test.setTimeout(120_000);
  await withAccounts(
    async ({ win }, _bin, authFile) => {
      const bar = win.locator(".quota-bar").filter({ hasText: "Codex is not signed in" });
      await win.locator(".model-trigger").click();
      await win.getByRole("menuitemradio", { name: "Codex", exact: true }).click();
      await win.keyboard.press("Escape");
      await expect(bar).toBeVisible();
      writeFileSync(authFile, login("a"));
      const back = () => win.evaluate(() => window.dispatchEvent(new Event("focus")));
      await back();
      await expect(bar).toHaveCount(0);
      rmSync(authFile);
      await back();
      await expect(bar).toBeVisible();
    },
    false,
    true,
  );
});

test("every AI is on one page with its accounts, and a result shows under its own AI (T-378)", async () => {
  test.setTimeout(120_000);
  await withAccounts(async ({ win }) => {
    await win.getByRole("button", { name: "Settings", exact: true }).click();
    const dialog = win.getByRole("dialog", { name: "Settings" });
    await dialog.getByRole("button", { name: "Accounts" }).click();
    const group = (name: string) => dialog.getByRole("region", { name, exact: true });
    for (const ai of ["Claude", "Codex", "Antigravity"]) await expect(group(ai)).toBeVisible({ timeout: 30_000 });
    await expect(group("Codex").getByText("a@example.invalid")).toBeVisible();
    await expect(group("Codex").getByText("In use")).toHaveCount(1);
    await expect(dialog.getByText("Same sign-in")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Add a Claude account" })).toBeEnabled();
    await shot(win, "accounts");

    await dialog.getByRole("button", { name: "Add a Codex account" }).click();
    await expect(group("Codex").getByText(URL_TEXT)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add a Codex account" })).toHaveCount(0);
    await expect(group("Claude").getByText(URL_TEXT)).toHaveCount(0);
    await shot(win, "accounts-adding");
    await group("Codex").getByRole("button", { name: "Cancel" }).click();
    await expect(group("Codex").getByText("Sign-in cancelled.")).toBeVisible();
    await expect(dialog.getByText("Sign-in cancelled.")).toHaveCount(1);
    // The button pressed is gone: Esc still reaches the dialog.
    await win.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });
});
