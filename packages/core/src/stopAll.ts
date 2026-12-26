// "Stop everything" of the phone (T-327.6): the chats and the away job that runs. A job that is paused does nothing by itself, and
// stopping it would end it for good, so it stays.
import type { Jobs } from "./jobs/runner.js";
import type { SessionManager } from "./sessions/manager.js";

export interface StopAllResult {
  /** `failed`: ids of chats that still run. */
  chats: { stopped: number; failed: string[] };
  job: "none" | "stopped" | "failed";
  /** Messages of the phone that would have gone out and are held now. */
  held: number;
}

/** How long what was told to stop may take. */
export const STOP_ALL_MS = 10_000;

export async function stopAll(sessions: Pick<SessionManager, "stopAll">, jobs: Pick<Jobs, "active" | "running" | "stop">, patience = STOP_ALL_MS): Promise<StopAllResult> {
  const [{ stopped, failed, held }, job] = await Promise.all([sessions.stopAll(patience), stopJob(jobs, patience)]);
  return { chats: { stopped, failed }, job, held };
}

async function stopJob(jobs: Pick<Jobs, "active" | "running" | "stop">, patience: number): Promise<StopAllResult["job"]> {
  if (!jobs.active) return "none";
  // One that is just being taken up cannot be stopped yet.
  for (const until = Date.now() + patience; Date.now() < until; await new Promise((r) => setTimeout(r, 200))) {
    if (!jobs.active) return "stopped"; // over by itself
    const id = jobs.running;
    if (!id) continue;
    try {
      await jobs.stop(id);
      return "stopped";
    } catch {
      /* again */
    }
  }
  return "failed";
}
