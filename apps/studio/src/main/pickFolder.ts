import path from "node:path";

/**
 * Folder the "Open folder" dialog starts in: the parent of the workspace the renderer has open, so
 * sibling repos are one click away. Electron 43+ starts every dialog in Downloads when `defaultPath`
 * is missing (the OS no longer remembers the last folder). The renderer is not trusted: only an
 * absolute path string is used, and only as the dialog's starting folder.
 */
export function folderPickerStart(from: unknown): string | undefined {
  if (typeof from !== "string" || from.length === 0 || from.length > 1024 || !path.isAbsolute(from)) return undefined;
  return path.dirname(path.resolve(from));
}
