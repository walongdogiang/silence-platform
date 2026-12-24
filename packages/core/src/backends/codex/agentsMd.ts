// The repository's AGENTS.md for a chat (T-321). Codex reads none in a repository it is told not to trust, and has no value in
// between, so the adapter reads them as Codex does and hands them over with its own instructions.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** As much as Codex takes by default (`project_doc_max_bytes`). */
const MAX_BYTES = 32 * 1024;

/** From the top of the repository down to `cwd`, one file for each folder; "" when there is none. */
export function agentsMd(cwd: string): string {
  const dirs = [path.resolve(cwd)];
  while (!existsSync(path.join(dirs[0]!, ".git"))) {
    const up = path.dirname(dirs[0]!);
    // Not in a repository: only the chat's own folder.
    if (up === dirs[0]) {
      dirs.splice(0, dirs.length - 1);
      break;
    }
    dirs.unshift(up);
  }
  const parts: string[] = [];
  let left = MAX_BYTES;
  for (const dir of dirs) {
    for (const name of ["AGENTS.override.md", "AGENTS.md"]) {
      let file: Buffer;
      try {
        file = readFileSync(path.join(dir, name));
      } catch {
        continue; // not there, or not a file
      }
      const text = file.subarray(0, left).toString("utf8").trim();
      left -= Math.min(left, file.length);
      if (text) parts.push(`# AGENTS.md instructions for ${dir}\n\n<INSTRUCTIONS>\n${text}\n</INSTRUCTIONS>`);
      break;
    }
  }
  return parts.join("\n\n");
}
