import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, launchStudio, studioDir, test, type Studio } from "./fixtures";

// T-212: one Studio per core data dir. A second Studio on the same data dir brings the first one's
// window up (also from the tray) and exits; a Studio on another data dir runs alongside.

const electronPath = createRequire(import.meta.url)("electron") as unknown as string;

/** Start Studio again on `studio`'s data dir (and profile, if it had an explicit one); resolve its exit code. */
async function secondStudio(studio: Studio): Promise<number | null> {
  const args = studio.profileDir ? [studioDir, `--user-data-dir=${studio.profileDir}`] : [studioDir];
  const proc = spawn(electronPath, args, { env: studio.env, stdio: "ignore" });
  try {
    return await new Promise<number | null>((resolve, reject) => {
      // A broken lock would start a second core on the same data and keep running: fail, then kill it.
      const timer = setTimeout(() => reject(new Error("the second Studio did not exit within 20 s")), 20_000);
      proc.on("error", reject);
      proc.on("exit", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
  } finally {
    if (proc.exitCode === null) proc.kill();
  }
}

const windows = (studio: Studio) => studio.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()));

test("a second Studio on the same data dir brings the hidden first one up and exits", async ({ studio }) => {
  await studio.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  await expect.poll(() => windows(studio)).toEqual([false]);

  expect(await secondStudio(studio)).toBe(0);
  await expect.poll(() => windows(studio)).toEqual([true]);
});

test("without --user-data-dir the profile follows the data dir: same dir is blocked, another runs alongside", async () => {
  const a = await launchStudio({ fakeAi: true, profile: false });
  let b: Studio | undefined;
  try {
    const userData = await a.app.evaluate(({ app }) => app.getPath("userData"));
    expect(path.resolve(userData)).toBe(path.resolve(a.dataDir, "studio-profile"));

    // Another data dir: its own profile, its own lock, both Studios run.
    b = await launchStudio({ fakeAi: true, profile: false });
    await expect.poll(() => windows(b!)).toEqual([true]);
    await expect.poll(() => windows(a)).toEqual([true]);

    expect(await secondStudio(a)).toBe(0);
    await expect.poll(() => windows(a)).toEqual([true]);
  } finally {
    await b?.dispose();
    await a.dispose();
  }
});
