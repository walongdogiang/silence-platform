// What the audit log knows of the worktrees 5ilence made (T-435.1). One that lies inside the repository is only ours when it is
// written down here, so it is written before a chat works in it.
import { isInside } from "./git.js";
import { createWorktree, discardWorktree, type NewWorktree, type WorktreeInfo, type WorktreeReason, type WorktreeRecord } from "./worktrees.js";
import type { AuditEvent, AuditLog } from "../store/audit.js";

const REASONS: readonly string[] = ["forced", "write", "other_running", "dirty"] satisfies WorktreeReason[];
const same = (a: string, b: string) => isInside(a, b) && isInside(b, a);
const all = (audit: AuditLog): Promise<AuditEvent[]> => audit.query(undefined, Number.MAX_SAFE_INTEGER);

/** The record of the worktree at `dir` (any chat: a fork shares it). Null when it was never made, or was removed since. */
export async function worktreeRecord(audit: AuditLog, dir: string): Promise<WorktreeRecord | null> {
  const kinds = ["worktree.create", "worktree.discard", "worktree.remove"];
  const last = (await all(audit)).filter((e) => kinds.includes(e.kind) && typeof e.path === "string" && same(e.path, dir)).at(-1);
  if (last?.kind !== "worktree.create") return null;
  const d = last.detail ?? {};
  const text = (k: string) => (typeof d[k] === "string" ? { [k]: d[k] } : {});
  return { ...text("branch"), ...text("base"), ...text("start"), ...(REASONS.includes(d.reason as string) ? { reason: d.reason as WorktreeReason } : {}) };
}

/** `createWorktree` for the chat `session`, written down before it is used. `folders`: where chats worked so far, whose names are not given again. */
export async function newWorktree(audit: AuditLog, session: string, folders: readonly string[], ...[root, project, reason, base, o]: [root: string, project: string, reason: WorktreeReason, base: string | undefined, o?: NewWorktree]): Promise<WorktreeInfo> {
  const before = [...folders, ...(await all(audit)).flatMap((e) => (e.kind === "worktree.create" && e.path ? [e.path] : []))];
  const w = await createWorktree(root, project, reason, base, { ...o, used: (dir) => before.some((p) => isInside(dir, p)) });
  try {
    await audit.append({ session, kind: "worktree.create", path: w.path, detail: { branch: w.branch, base: w.base, reason: w.reason, ...(w.start ? { start: w.start } : {}) } });
  } catch (e) {
    // Nobody worked in it yet, and nobody would know it for ours.
    await discardWorktree(w).catch(() => undefined);
    throw e;
  }
  return w;
}
