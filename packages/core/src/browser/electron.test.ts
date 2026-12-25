// The project's Electron app (T-152.3): which binary, environment, clean-up of orphans, and a real run
// of a tiny app with the repo's own Electron. The real part is skipped, with the reason, when Electron
// is not installed or (Linux) there is no display.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { appKey } from "../risk/classify.js";
import { APP_DIR_PREFIX, appEnv, cleanOrphanApps, findElectron, orphansOf } from "./electron.js";
import { playwrightEngine } from "./playwright.js";
import { BrowserService, type BrowserChat } from "./tools.js";

const tmp = (p: string) => realpathSync(mkdtempSync(path.join(os.tmpdir(), p)));

/** A workspace with `node_modules/electron/{path.txt,dist/<exe>}` (fake files). */
function fakeInstall(txt: string, exe = "electron.exe"): string {
  const ws = tmp("electron-ws-");
  const pkg = path.join(ws, "node_modules", "electron");
  mkdirSync(path.join(pkg, "dist"), { recursive: true });
  writeFileSync(path.join(pkg, "path.txt"), txt);
  writeFileSync(path.join(pkg, "dist", exe), "");
  return ws;
}

describe("findElectron", () => {
  it("finds the project's electron from the app folder up to the workspace", () => {
    const ws = fakeInstall("electron.exe");
    mkdirSync(path.join(ws, "apps", "desk"), { recursive: true });
    expect(findElectron(path.join(ws, "apps", "desk"), ws)).toBe(path.join(ws, "node_modules", "electron", "dist", "electron.exe"));
  });

  it("refuses a path.txt that leaves dist/, and a missing install", () => {
    for (const txt of ["../../../../Windows/System32/cmd.exe", "..\\x.exe", "C:/Windows/notepad.exe", "/bin/sh", ""]) {
      const ws = fakeInstall(txt);
      expect(() => findElectron(ws, ws), txt).toThrow();
    }
    const empty = tmp("electron-none-");
    expect(() => findElectron(empty, empty)).toThrow(/no Electron installed/);
  });

  // T-201: Electron ≥ 42 has no postinstall, so `pnpm install` leaves the package without
  // `path.txt` and `dist/` until something downloads the binary.
  it("says how to download the binary when the package is installed but not downloaded", () => {
    const ws = tmp("electron-nodl-");
    const pkg = path.join(ws, "node_modules", "electron");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "electron", version: "45.7.0" }));
    const err = (() => {
      try {
        findElectron(ws, ws);
      } catch (e) {
        return String((e as Error).message);
      }
      return "";
    })();
    expect(err).toMatch(/not downloaded/);
    expect(err).not.toMatch(/no Electron installed/);
    expect(err).toContain(`node "${path.join(pkg, "install.js")}"`);
  });

  it("stops at the nearest package even when one further up is downloaded", () => {
    const ws = fakeInstall("electron.exe");
    const near = path.join(ws, "apps", "desk", "node_modules", "electron");
    mkdirSync(near, { recursive: true });
    writeFileSync(path.join(near, "package.json"), "{}");
    expect(() => findElectron(path.join(ws, "apps", "desk"), ws)).toThrow(path.join(near, "install.js"));
  });

  it("gives the same command when path.txt is there but the binary is not", () => {
    const ws = fakeInstall("electron.exe", "other.exe");
    expect(() => findElectron(ws, ws)).toThrow(`node "${path.join(ws, "node_modules", "electron", "install.js")}"`);
  });
});

describe("appEnv", () => {
  it("drops 5ilence's and Electron's variables and moves per-user data folders into the app's folder", () => {
    const env = appEnv({ PATH: "p", SILENCE_CORE_DATA: "real", ELECTRON_RUN_AS_NODE: "1", ELECTRON_RENDERER_URL: "http://x", LocalAppData: "C:/real", APPDATA: "C:/real2", HOME: "/home/u" }, "/tmp/a");
    expect(env.PATH).toBe("p");
    expect(env.HOME).toBe("/home/u");
    expect(Object.keys(env).filter((k) => /^(SILENCE_|ELECTRON_)/.test(k))).toEqual(["SILENCE_TAILSCALE"]);
    expect(env.SILENCE_TAILSCALE, "a Studio under test leaves the user's Tailscale alone").toBe("off");
    expect(env.LOCALAPPDATA).toBe(path.join("/tmp/a", "localappdata"));
    expect(env.APPDATA).toBe(path.join("/tmp/a", "appdata"));
    expect(env.XDG_CONFIG_HOME).toBe(path.join("/tmp/a", "config"));
    expect(Object.keys(env).filter((k) => k.toLowerCase() === "localappdata")).toEqual(["LOCALAPPDATA"]);
  });
});

describe("orphansOf", () => {
  it("only picks processes naming this core's app folders, never itself", () => {
    const apps = path.join("C:", "data", "core", "apps");
    const mine = `"C:\\p\\electron.exe" "--user-data-dir=C:\\data\\core\\apps\\${APP_DIR_PREFIX}ab12\\profile"`;
    const procs = [
      { pid: 10, cmd: mine },
      { pid: 11, cmd: `cmd /c ${mine}` },
      { pid: 12, cmd: `"C:\\p\\electron.exe" --user-data-dir=C:\\other\\core\\apps\\${APP_DIR_PREFIX}zz\\profile` },
      { pid: 13, cmd: "C:\\Program Files\\Microsoft\\Edge\\msedge.exe" },
      { pid: process.pid, cmd: mine },
    ];
    expect(orphansOf(procs, apps)).toEqual([10, 11]);
  });
});

// ---- real Electron -------------------------------------------------------------------------------

function repoElectron(): { dir: string } | { skip: string } {
  if (process.platform === "linux" && !process.env.DISPLAY) return { skip: "no display (Linux without DISPLAY)" };
  try {
    // Electron belongs to apps/studio; pnpm does not hoist it to where packages/core could see it.
    const studio = fileURLToPath(new URL("../../../../apps/studio/package.json", import.meta.url));
    const main = createRequire(studio).resolve("electron");
    const dir = path.dirname(main);
    if (!existsSync(path.join(dir, "path.txt"))) return { skip: "electron's binary is not downloaded; run `pnpm --filter @silence/studio exec install-electron`" };
    return { dir };
  } catch {
    return { skip: "electron is not installed in this repo" };
  }
}

const found = repoElectron();
const skip = "skip" in found ? found.skip : "";

/** A workspace with a tiny app, and `node_modules/electron` linked to the repo's own Electron. */
function appWorkspace(): string {
  const ws = tmp("electron-app-");
  const app = path.join(ws, "desk");
  mkdirSync(app);
  writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "desk", main: "main.js" }));
  writeFileSync(
    path.join(app, "main.js"),
    `const { app, BrowserWindow } = require("electron");
const fs = require("fs"), path = require("path");
app.whenReady().then(() => {
  fs.writeFileSync(path.join(__dirname, "seen.json"), JSON.stringify({
    userData: app.getPath("userData"),
    localAppData: process.env.LOCALAPPDATA,
    leaked: Object.keys(process.env).filter((k) => /^(SILENCE_|ELECTRON_RUN_AS_NODE)/.test(k)),
  }));
  const w = new BrowserWindow({ width: 420, height: 320 });
  w.loadFile("index.html");
});
app.on("window-all-closed", () => app.quit());
`,
  );
  writeFileSync(path.join(app, "index.html"), `<title>Desk</title><h1>Desk</h1><button onclick="document.querySelector('p').textContent='clicked'">Go</button><p>idle</p>`);
  const pkg = path.join(ws, "node_modules", "electron");
  mkdirSync(pkg, { recursive: true });
  const repo = (found as { dir: string }).dir;
  writeFileSync(path.join(pkg, "path.txt"), readFileSync(path.join(repo, "path.txt")));
  symlinkSync(path.join(repo, "dist"), path.join(pkg, "dist"), "junction");
  return ws;
}

describe.skipIf(skip !== "")(`the project's Electron app, for real${skip ? ` (skipped: ${skip})` : ""}`, () => {
  it("starts the app with temporary data, reads and clicks its window, and leaves nothing behind when closed", async () => {
    const ws = appWorkspace();
    const appsDir = path.join(tmp("electron-core-"), "apps");
    const events: unknown[] = [];
    const chat: BrowserChat = { id: "c1", origins: new Set(), apps: new Set([appKey("desk", ws)!]), workspace: ws, turn: () => 1, emit: (e) => events.push(e) };
    process.env.SILENCE_TEST_LEAK = "1";
    const svc = new BrowserService(playwrightEngine({ appsDir }));
    try {
      const t = Object.fromEntries(svc.tools(chat).map((x) => [x.name, x]));
      const open = await t.browser_open_app!.run({ path: "desk" });
      expect(open.isError, open.text).toBeUndefined();
      expect(open.text).toContain('Title: "Desk"');
      expect(open.untrusted).toBeUndefined();

      const snap = await t.browser_snapshot!.run({});
      expect(snap.text).toContain("idle");
      const ref = /button "Go" \[ref=([\w]+)\]/.exec(snap.text)?.[1];
      expect(ref, snap.text).toBeTruthy();
      expect((await t.browser_act!.run({ action: "click", ref })).isError).toBeUndefined();
      expect((await t.browser_snapshot!.run({})).text).toContain("clicked");
      expect(events.at(-1)).toMatchObject({ type: "browser", title: "Desk", frame: expect.stringMatching(/^data:image\/jpeg/) });

      const seen = JSON.parse(readFileSync(path.join(ws, "desk", "seen.json"), "utf8")) as { userData: string; localAppData: string; leaked: string[] };
      const run = readdirSync(appsDir).find((d) => d.startsWith(APP_DIR_PREFIX))!;
      expect(realpathSync(seen.userData)).toBe(realpathSync(path.join(appsDir, run, "profile")));
      expect(seen.localAppData).toBe(path.join(appsDir, run, "localappdata"));
      expect(seen.leaked).toEqual(["SILENCE_TAILSCALE"]);

      expect((await t.browser_close!.run({})).text).toBe("Browser closed.");
      expect(readdirSync(appsDir).filter((d) => d.startsWith(APP_DIR_PREFIX))).toEqual([]);
      expect(await cleanOrphanApps(appsDir)).toBe(0);
    } finally {
      delete process.env.SILENCE_TEST_LEAK;
      await svc.shutdown();
    }
  }, 120_000);

  it("stops an app a killed core left open, and only that one", async () => {
    const ws = appWorkspace();
    const exe = findElectron(path.join(ws, "desk"), ws);
    const appsDir = path.join(tmp("electron-core-"), "apps");
    const dir = path.join(appsDir, `${APP_DIR_PREFIX}orphan`);
    mkdirSync(dir, { recursive: true });
    const child = spawn(exe, [path.join(ws, "desk"), `--user-data-dir=${path.join(dir, "profile")}`], { stdio: "ignore", detached: true });
    try {
      await new Promise((r) => setTimeout(r, 4000));
      expect(child.exitCode).toBeNull();
      expect(await cleanOrphanApps(appsDir)).toBeGreaterThan(0);
      await new Promise((r) => setTimeout(r, 1500));
      expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
      expect(existsSync(dir)).toBe(false);
    } finally {
      try {
        child.kill();
      } catch {
        /* gone */
      }
    }
  }, 60_000);
});
