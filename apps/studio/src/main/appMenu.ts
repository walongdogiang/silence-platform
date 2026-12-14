import type { MenuItemConstructorOptions } from "electron";

/**
 * Electron's hidden application menu (T-217). The window has no frame, so this menu never shows; it
 * only carries the native keys: edit (Ctrl+Z/X/C/V/A), reload (Ctrl+R, Ctrl+Shift+R), DevTools
 * (Ctrl+Shift+I), zoom (Ctrl+= / Ctrl+- / Ctrl+0) and full screen (F11). Electron's default menu also
 * had close (Ctrl+W, hid the whole window to the tray) and minimize (Ctrl+M): left out, Ctrl+W closes
 * the chat tab in the renderer. The visible menus are the renderer's title bar (`renderer/appMenu.ts`).
 */
export function appMenuTemplate(platform: string): MenuItemConstructorOptions[] {
  return [
    ...(platform === "darwin" ? [{ role: "appMenu" } as MenuItemConstructorOptions] : []),
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        // One accelerator per item: Ctrl+= (no Shift) on a US keyboard.
        { role: "zoomIn", accelerator: "CommandOrControl+=" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
  ];
}

/** Commands the title bar menus ask main for (`silence-app-command`); anything else is refused. */
export const APP_COMMANDS = ["reload", "devTools", "quit"] as const;
export type AppCommand = (typeof APP_COMMANDS)[number];

export function isAppCommand(x: unknown): x is AppCommand {
  return typeof x === "string" && (APP_COMMANDS as readonly string[]).includes(x);
}
