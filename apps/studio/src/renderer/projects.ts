import { folderKey } from "./chatFolder";
import type { ChatThread } from "./models";

/** The projects a new chat can be made in (T-372.16): the open one first, then those of the chats in the list, the last used first. */
export function projectsOf(threads: readonly Pick<ChatThread, "workspace" | "archived" | "updatedAt">[], open: string): string[] {
  const out = open ? [open] : [];
  for (const x of [...threads].sort((a, b) => b.updatedAt - a.updatedAt)) if (x.workspace && !x.archived && !out.some((p) => folderKey(p) === folderKey(x.workspace))) out.push(x.workspace);
  return out;
}
