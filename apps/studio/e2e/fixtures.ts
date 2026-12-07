// Launches the built Studio (out/) for one test, fully isolated (T-151):
// temp core data, ~/.silence, worktrees and Electron profile; a throwaway git repo as the workspace;
// the folder picker answers with that repo. Fake specs set SILENCE_E2E_FAKE_AI=1 (scripted Claude,
// see packages/core/src/testing/fakeClaude.ts); live specs use the real Claude CLI.
import { _electron as electron, test as base, expect, type ElectronApplication, type Locator, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const studioDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export interface Studio {
  app: ElectronApplication;
  win: Page;
  /** The throwaway git repo opened as the workspace. */
  repo: string;
  /** Type a message in the composer and send it. */
  send(text: string): Promise<void>;
  /** Close Studio and delete every temp folder of this run. */
  dispose(): Promise<void>;
}

/** Host name from the main process line `[core] ready {...}`, or "" before the core is up. */
function coreReady(log: string[]): string {
  const m = /\[core\] ready (\{.*\})/.exec(log.join(""));
  if (!m) return "";
  try {
    return String((JSON.parse(m[1]!) as { host?: unknown }).host ?? "");
  } catch {
    return "";
  }
}

/**
 * The real Claude CLI keeps a session folder per workspace in `<config>/projects/<encoded path>`.
 * Delete the one of this run's throwaway repo: only a folder whose name ends with this run's random
 * temp name, so no other session can match. No-op for fake-AI runs (nothing is written there).
 */
function removeClaudeProject(root: string): void {
  const projects = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude"), "projects");
  const suffix = `${path.basename(root)}-repo`;
  let names: string[] = [];
  try {
    names = readdirSync(projects);
  } catch {
    return;
  }
  for (const name of names) {
    if (name.endsWith(suffix)) rmSync(path.join(projects, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

function makeRepo(root: string): string {
  const repo = path.join(root, "repo");
  mkdirSync(repo);
  writeFileSync(path.join(repo, "README.md"), "# e2e\n");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", ...args], { cwd: repo, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  return repo;
}

/**
 * Get exactly one chat and return its composer. Opening a workspace starts a chat by itself
 * (App.tsx openWorkspace), so wait for that one; click New Agent only when none came (after a window
 * reload, or the core failed to create it). Clicking while the app's own chat is still on its way
 * makes two chats, and the second one takes the front (seen on CI).
 */
export async function openNewChat(win: Page): Promise<Locator> {
  const main = win.getByRole("main");
  const tabs = main.getByRole("tab");
  const composer = win.getByRole("textbox", { name: /Plan, Build/ });
  const came = await tabs.first().waitFor({ timeout: 10_000 }).then(
    () => true,
    () => false,
  );
  if (!came) {
    await main.getByRole("button", { name: "New Agent" }).click();
    await expect(tabs.first()).toBeVisible({ timeout: 20_000 });
  }
  await expect(composer).toBeVisible({ timeout: 10_000 });
  await expect(tabs).toHaveCount(1);
  return composer;
}

export async function launchStudio(opts: { fakeAi: boolean; env?: Record<string, string> }): Promise<Studio> {
  const root = mkdtempSync(path.join(os.tmpdir(), "silence-e2e-"));
  let app: ElectronApplication | undefined;
  const dispose = async () => {
    await app?.close().catch(() => {});
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    removeClaudeProject(root);
  };
  try {
    const dirs = {
      data: path.join(root, "core-data"),
      home: path.join(root, "home"),
      worktrees: path.join(root, "worktrees"),
      profile: path.join(root, "profile"),
    };
    for (const d of Object.values(dirs)) mkdirSync(d);
    const repo = makeRepo(root);
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== "ELECTRON_RENDERER_URL") env[k] = v;
    Object.assign(env, { SILENCE_CORE_DATA: dirs.data, SILENCE_HOME: dirs.home, SILENCE_WORKTREES: dirs.worktrees });
    if (opts.fakeAi) env.SILENCE_E2E_FAKE_AI = "1";
    else delete env.SILENCE_E2E_FAKE_AI;
    Object.assign(env, opts.env);

    app = await electron.launch({ args: [studioDir, `--user-data-dir=${dirs.profile}`], env });
    const log: string[] = [];
    app.process().stdout?.on("data", (d) => log.push(String(d)));
    await app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as typeof dialog.showOpenDialog;
    }, repo);
    const win = await app.firstWindow();
    // E2E_DEBUG=1 prints the main process, core and renderer console while the test runs.
    if (process.env.E2E_DEBUG === "1") {
      app.process().stdout?.on("data", (d) => process.stdout.write(`[main] ${d}`));
      app.process().stderr?.on("data", (d) => process.stdout.write(`[main!] ${d}`));
      win.on("console", (m) => console.log(`[ui:${m.type()}] ${m.text()}`));
    }
    // Never spend real quota by accident: a fake-AI test stops here if the core is not the fake one
    // (e.g. packages/core/dist is stale; `npm run test:e2e` rebuilds it). Waiting for the core before
    // opening the folder also lets the app start its own chat for the folder (see openNewChat).
    await expect.poll(() => coreReady(log), { timeout: 30_000 }).not.toBe("");
    const host = coreReady(log);
    if (opts.fakeAi !== host.endsWith("+fake-ai")) {
      throw new Error(`core host is "${host}" but this test wants fakeAi=${opts.fakeAi}; rebuild packages/core`);
    }
    await win.getByRole("complementary", { name: "Explorer" }).getByRole("button", { name: "Open workspace" }).click();
    await expect(win.getByRole("treeitem", { name: "README.md" })).toBeVisible({ timeout: 30_000 });
    const composer = await openNewChat(win);

    return {
      app,
      win,
      repo,
      async send(text) {
        await composer.fill(text);
        // Send is enabled again only once the previous turn has fully ended.
        await win.getByRole("button", { name: "Send", exact: true }).click();
      },
      dispose,
    };
  } catch (e) {
    // A failed start must not leave a window or temp folders behind.
    await dispose();
    throw e;
  }
}

/** `studio`: a fake-AI Studio per test, closed and cleaned up afterwards. */
export const test = base.extend<{ studio: Studio }>({
  studio: async ({}, use) => {
    const s = await launchStudio({ fakeAi: true });
    try {
      await use(s);
    } finally {
      await s.dispose();
    }
  },
});

export { expect };
