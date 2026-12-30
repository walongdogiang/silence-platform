// Asked before a live test uses the one sandbox of this PC.
import { readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Jobs of the user's Studio that hold the sandbox (the core's own data folder, never one of a test). */
export function usersJobs(): string[] {
  const dir = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "silence", "core", "jobs");
  let ids: string[];
  try {
    ids = readdirSync(dir);
  } catch {
    return [];
  }
  return ids.filter((id) => {
    try {
      const j = JSON.parse(readFileSync(path.join(dir, id, "job.json"), "utf8")) as { state?: string; in_sandbox?: boolean };
      return j.state === "running" || j.in_sandbox === true;
    } catch {
      return false;
    }
  });
}
