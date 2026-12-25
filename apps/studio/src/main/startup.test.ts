import { describe, expect, it } from "vitest";
import { loginEntry, type StartupPlace } from "./startup";

const root = "D:\\my code\\5ilence";
const script = `${root}\\apps\\studio\\scripts\\login-start.cjs`;
const electron = `${root}\\apps\\studio\\node_modules\\electron\\dist\\electron.exe`;

const place = (over: Partial<StartupPlace> = {}): StartupPlace => ({
  platform: "win32",
  repoRoot: root,
  execPath: `${root}\\versioned\\electron.exe`,
  ownData: true,
  exists: (p) => p === script || p === electron,
  isDir: (p) => p === `${root}\\.git`,
  ...over,
});

describe("Start with Windows (T-349)", () => {
  it("starts the launcher of this folder, with a path that outlives an Electron update", () => {
    expect(loginEntry(place())).toEqual({ path: electron, args: [`"${script}"`] });
    expect(loginEntry(place({ exists: (p) => p === script }))?.path).toBe(`${root}\\versioned\\electron.exe`);
  });

  it("is not for a worktree, a Studio on other data, another system or a folder without the launcher", () => {
    expect(loginEntry(place({ isDir: () => false }))).toBeNull();
    expect(loginEntry(place({ ownData: false }))).toBeNull();
    expect(loginEntry(place({ platform: "darwin" }))).toBeNull();
    expect(loginEntry(place({ exists: () => false }))).toBeNull();
  });
});
