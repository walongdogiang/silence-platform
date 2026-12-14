import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it } from "vitest";
import { appMenuTemplate, isAppCommand } from "./appMenu";

function flat(items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return items.flatMap((i) => [i, ...(Array.isArray(i.submenu) ? flat(i.submenu) : [])]);
}
const roles = (platform: string) => flat(appMenuTemplate(platform)).map((i) => i.role).filter(Boolean);

describe("appMenuTemplate (T-217)", () => {
  it("keeps the native keys: edit, reload, DevTools, zoom, full screen", () => {
    for (const r of ["undo", "redo", "cut", "copy", "paste", "selectAll", "reload", "forceReload", "toggleDevTools", "resetZoom", "zoomIn", "zoomOut", "togglefullscreen"]) {
      expect(roles("win32")).toContain(r);
    }
  });

  it("has no close (Ctrl+W hid the window) or minimize (Ctrl+M), on any platform", () => {
    for (const p of ["win32", "darwin", "linux"]) {
      expect(roles(p)).not.toContain("close");
      expect(roles(p)).not.toContain("minimize");
      expect(roles(p)).not.toContain("windowMenu");
    }
  });

  it("zooms in with Ctrl+= as well as Ctrl+Plus", () => {
    expect(flat(appMenuTemplate("win32")).some((i) => i.role === "zoomIn" && i.accelerator === "CommandOrControl+=")).toBe(true);
  });

  it("adds the app menu (Cmd+Q, Cmd+H) on macOS only", () => {
    expect(roles("darwin")[0]).toBe("appMenu");
    expect(roles("win32")).not.toContain("appMenu");
  });
});

describe("isAppCommand", () => {
  it("accepts only reload, devTools, quit", () => {
    expect(["reload", "devTools", "quit"].every(isAppCommand)).toBe(true);
    for (const x of ["close", "openPath", "", "QUIT", 1, null, undefined, { cmd: "quit" }, ["quit"]]) {
      expect(isAppCommand(x)).toBe(false);
    }
  });
});
