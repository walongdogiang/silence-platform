/** Whether the folder is not there. Any other failure (the core is down) says nothing about it. */
export async function folderGone(dir: string): Promise<boolean> {
  try {
    await window.silence.rpc("fs.list", { workspace: dir, path: "" });
    return false;
  } catch (e) {
    return /ENOENT/.test(e instanceof Error ? e.message : String(e));
  }
}
