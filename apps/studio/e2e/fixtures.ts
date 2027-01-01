// Launches the built Studio (out/) for one test, fully isolated (T-151):
// temp core data, ~/.silence, worktrees and Electron profile; a throwaway git repo as the workspace;
// the folder picker answers with that repo. Fake specs set SILENCE_E2E_FAKE_AI=1 (scripted Claude,
// see packages/core/src/testing/fakeClaude.ts); live specs use the real Claude CLI.
import { _electron as electron, test as base, expect, type ElectronApplication, type Locator, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const studioDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export interface Studio {
  app: ElectronApplication;
  win: Page;
  /** The throwaway git repo opened as the workspace. */
  repo: string;
  /** Environment Studio was started with (temp core data dir etc.), to start another Studio on it. */
  env: Record<string, string>;
  /** `SILENCE_CORE_DATA` of this Studio. */
  dataDir: string;
  /** The explicit `--user-data-dir`, or `null` when Studio picked its own profile (`profile: false`). */
  profileDir: string | null;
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
 * Delete a temp folder of a run. On Windows a process Studio started (core, git) can outlive the
 * window and keep the folder busy for a moment, so try again for up to 10 s. A folder still busy
 * then is left behind with a warning: leftover temp files must not fail a test that passed.
 * The deadline is our own because `rm`'s `maxRetries` nests per folder level (a held folder kept it
 * waiting 90 s, past the test timeout), and CI's `rmSync` threw EBUSY without waiting.
 */
export async function removeTemp(dir: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      await rm(dir, { recursive: true, force: true });
      return;
    } catch (e) {
      if (Date.now() >= deadline) {
        console.warn(`[e2e] temp folder left behind: ${dir} (${e instanceof Error ? e.message : String(e)})`);
        return;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

/**
 * The real Claude CLI keeps a session folder per workspace in `<config>/projects/<encoded path>`.
 * Delete the one of this run's throwaway repo: only a folder whose name ends with this run's random
 * temp name, so no other session can match. No-op for fake-AI runs (nothing is written there).
 */
async function removeClaudeProject(root: string): Promise<void> {
  const projects = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude"), "projects");
  const suffix = `${path.basename(root)}-repo`;
  let names: string[] = [];
  try {
    names = readdirSync(projects);
  } catch {
    return;
  }
  for (const name of names) {
    if (name.endsWith(suffix)) await removeTemp(path.join(projects, name));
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

/** Open the file tree: the Files tab of the pane (Ctrl+Shift+F), without the file that may cover it (T-372.4). */
export async function showFiles(win: Page): Promise<Locator> {
  const files = win.getByRole("complementary", { name: "Explorer" });
  const back = win.getByRole("button", { name: "Back to the files" });
  if (await back.isVisible()) await back.click();
  else if (!(await files.isVisible())) await win.keyboard.press("Control+Shift+F");
  await expect(files.getByRole("treeitem").first()).toBeVisible({ timeout: 30_000 });
  return files;
}

/** The chat list's "New chat" button. Exact: a project's own + is "New chat in <project>". */
export function newChatButton(win: Page): Locator {
  return win.locator("aside.history-panel").getByRole("button", { name: "New chat", exact: true });
}

/** The chat list shows the archived chats instead of the others, or those again (T-372.3). */
export async function listArchived(win: Page, on = true): Promise<void> {
  await win.locator("aside.history-panel").getByRole("button", { name: "Group and filter chats" }).click();
  await win.getByRole("menuitemcheckbox", { name: on ? "Archived chats" : "Active chats" }).click();
}

/** The screen of a chat without a message. */
export const blankChat = (win: Page): Locator => win.getByText("What should the AI do in");

/** Search (Ctrl+K). */
export const searchBox = (win: Page): Locator => win.getByRole("dialog", { name: "Search", exact: true });

/** After a new start, which shows a new chat (T-372.15): the only chat there is, from the list. */
export async function openOnlyChat(win: Page): Promise<void> {
  await expect(win.locator(".history-item")).toHaveCount(1, { timeout: 60_000 });
  await win.locator(".history-item .history-open").click();
}

/** Name of the open chat, in the head of the conversation (T-372.5). */
export const chatName = (win: Page): Locator => win.locator(".chat-head h1");

/** An item of More, in the chat list. */
export async function more(win: Page, item: string | RegExp): Promise<void> {
  await win.locator("aside.history-panel").getByRole("button", { name: "More", exact: true }).click();
  await win.getByRole("menu", { name: "More" }).getByRole("menuitem", { name: item }).click();
}

/** The message box of the chat that is open. Opening a folder, and a start with none, opens a new chat by itself. */
export async function openNewChat(win: Page): Promise<Locator> {
  const composer = win.getByRole("textbox", { name: /for skills, @ for context/ });
  await expect(composer).toBeVisible({ timeout: 30_000 });
  // Its session is there: a new chat can choose its worktree then, one with messages has its details.
  await expect(win.getByRole("button", { name: /^Worktree:/ }).or(win.locator(".chat-details"))).toBeVisible({ timeout: 30_000 });
  return composer;
}

/** The open, still empty chat gets a worktree of its own; its folder. A message sent right after waits for it. */
export async function ownWorktree(win: Page, repo: string): Promise<string> {
  await win.getByRole("button", { name: /^Worktree:/ }).click();
  await win.getByRole("menuitemradio", { name: "Worktree: always" }).click();
  // Git names the copy: the second entry, after the opened folder.
  const list = () => execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: repo, encoding: "utf8" }).split("\n").filter((l) => l.startsWith("worktree "));
  await expect.poll(() => list().length, { timeout: 20_000 }).toBe(2);
  return list()[1]!.slice("worktree ".length);
}

/** `profile: false` starts Studio without `--user-data-dir`, so it picks its own profile (T-212). */
export async function launchStudio(opts: { fakeAi: boolean; env?: Record<string, string>; profile?: boolean }): Promise<Studio> {
  const root = mkdtempSync(path.join(os.tmpdir(), "silence-e2e-"));
  let app: ElectronApplication | undefined;
  const dispose = async () => {
    await app?.close().catch(() => {});
    await removeTemp(root);
    await removeClaudeProject(root);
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
    Object.assign(env, { SILENCE_CORE_DATA: dirs.data, SILENCE_HOME: dirs.home, SILENCE_WORKTREES: dirs.worktrees, SILENCE_TAILSCALE: "off", SILENCE_CLAUDE_ACCOUNTS: path.join(root, "claude-accounts"), SILENCE_CODEX_ACCOUNTS: path.join(root, "codex-accounts") });
    if (opts.fakeAi) env.SILENCE_E2E_FAKE_AI = "1";
    else delete env.SILENCE_E2E_FAKE_AI;
    Object.assign(env, opts.env);

    const profileDir = opts.profile === false ? null : dirs.profile;
    app = await electron.launch({ args: profileDir ? [studioDir, `--user-data-dir=${profileDir}`] : [studioDir], env });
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
    // (e.g. packages/core/dist is stale; `pnpm test:e2e` rebuilds it). Waiting for the core before
    // opening the folder also lets the app start its own chat for the folder (see openNewChat).
    await expect.poll(() => coreReady(log), { timeout: 30_000 }).not.toBe("");
    const host = coreReady(log);
    if (opts.fakeAi !== host.endsWith("+fake-ai")) {
      throw new Error(`core host is "${host}" but this test wants fakeAi=${opts.fakeAi}; rebuild packages/core`);
    }
    // The core can be ready before the page is drawn, and a key pressed then is lost: no folder, New chat stays off (T-374).
    await expect(newChatButton(win)).toBeVisible({ timeout: 30_000 });
    await win.keyboard.press("Control+O");
    const composer = await openNewChat(win);

    return {
      app,
      win,
      repo,
      env,
      dataDir: dirs.data,
      profileDir,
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

/** The whole of Studio at once, as when the power goes. */
export async function killStudio(studio: Studio): Promise<void> {
  const proc = studio.app.process();
  const gone = new Promise((r) => proc.once("exit", r));
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/T", "/F", "/PID", String(proc.pid)], { stdio: "ignore" });
    } catch {
      // It also says so when a child (git) ended by itself meanwhile.
    }
  } else proc.kill("SIGKILL");
  await gone;
}

/** The same Studio after `killStudio`: its data, its profile. */
export async function startAgain(studio: Studio): Promise<ElectronApplication> {
  // Windows lets go of Chromium's lock a moment after the process is gone; until then the new Studio takes the old one for running and quits.
  // Listed, not `existsSync`: that says no as well for a file that Windows is still about to delete.
  for (let i = 0; i < 100 && readdirSync(studio.profileDir!).includes("lockfile"); i++) await new Promise((r) => setTimeout(r, 100));
  return electron.launch({ args: [studioDir, `--user-data-dir=${studio.profileDir}`], env: studio.env });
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
