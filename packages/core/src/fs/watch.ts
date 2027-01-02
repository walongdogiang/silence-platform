// Watches the Studio workspace so the Explorer updates its tree and git labels when files change
// (T-109), like VS Code. One recursive `fs.watch` (Node's own; no extra dependency), events grouped
// for a short delay, then one `fs.changed` with the folders whose content changed.
import { watch, type FSWatcher } from "node:fs";
import { WORKTREES_DIR } from "../worktrees/place.js";
import { workspaceRoot } from "./workspaceFs.js";

/** Events are grouped this long before one notification goes out. */
export const WATCH_DEBOUNCE_MS = 300;
/** More changed folders than this in one batch → `["*"]` (read everything again). */
export const WATCH_MAX_DIRS = 200;
/** `dirs` value meaning "too many changes, read every open folder again". */
export const WATCH_ALL = "*";

/** Parts of `.git/` that change on every object write but never change `git status`. */
const GIT_NOISE = [".git/objects/", ".git/logs/", ".git/lfs/"];

/**
 * Changed paths (relative to the workspace root, `/` or `\`) → the folders whose listing may have
 * changed (parent folder, `""` = root) and whether git status may have changed. Paths under
 * `node_modules`, `.5ilence/worktrees` and git's object store are dropped; other `.git/` paths only flag git.
 */
export function changedDirs(paths: readonly string[]): { dirs: string[]; git: boolean } {
  const dirs = new Set<string>();
  let git = false;
  for (const raw of paths) {
    const p = raw.replace(/\\/g, "/").replace(/^\.\/|\/+$/g, "");
    if (!p) continue;
    const parts = p.split("/");
    if (parts.includes("node_modules")) continue;
    // Chats at work in their own worktrees (T-435.1): git does not see them here, and neither does the tree.
    if (`${p}/`.startsWith(`${WORKTREES_DIR}/`)) continue;
    if (parts[0] === ".git") {
      if (!GIT_NOISE.some((n) => `${p}/`.startsWith(n))) git = true;
      continue;
    }
    git = true;
    dirs.add(parts.slice(0, -1).join("/"));
  }
  const list = [...dirs].sort();
  return { dirs: list.length > WATCH_MAX_DIRS ? [WATCH_ALL] : list, git };
}

export type WatchChange = { workspace: string; dirs: string[] };

/**
 * One watched workspace at a time: `start` with another workspace closes the previous watcher.
 * `onChange` gets the workspace string as the caller passed it and the changed folders (empty =
 * only git changed). A watcher error (folder deleted, EPERM on Windows) closes it quietly; the
 * Explorer still re-reads on Refresh, end of a chat turn and window focus.
 */
export class WorkspaceWatcher {
  private watcher: FSWatcher | null = null;
  private workspace = "";
  /** Folder asked for last, set before `start` waits (T-082): an older `start` still waiting gives up. */
  private wanted = "";
  private asked = 0;
  private pending: string[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly onChange: (change: WatchChange) => void,
    private readonly debounceMs = WATCH_DEBOUNCE_MS,
    private readonly log: (msg: string) => void = (m) => console.error(m),
  ) {}

  /** Watched workspace (as passed to `start`), `""` when none. */
  get current(): string {
    return this.workspace;
  }

  async start(workspace: string): Promise<void> {
    if (this.watcher && this.workspace === workspace) return;
    this.stop();
    this.wanted = workspace;
    const mine = this.asked;
    const root = await workspaceRoot(workspace);
    // Another `start` or a `stop` came in while waiting: theirs wins.
    if (mine !== this.asked) return;
    const w = watch(root, { recursive: true }, (_event, name) => {
      // A null name (some platforms) still means something changed: read git status again.
      this.push(name == null ? ".git/unknown" : String(name));
    });
    w.on("error", (err) => {
      this.log(`[fs.watch] stopped watching ${workspace}: ${err instanceof Error ? err.message : String(err)}`);
      if (this.watcher === w) this.stop();
    });
    this.watcher = w;
    this.workspace = workspace;
  }

  /** Stops watching; with `workspace`, only when that is the one watched or about to be. */
  stop(workspace?: string): void {
    if (workspace !== undefined && workspace !== this.wanted) return;
    this.asked++;
    this.wanted = "";
    this.watcher?.close();
    this.watcher = null;
    this.workspace = "";
    this.pending = [];
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private push(rel: string): void {
    this.pending.push(rel);
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), this.debounceMs);
  }

  private flush(): void {
    this.timer = null;
    const paths = this.pending;
    this.pending = [];
    if (!this.watcher) return;
    const { dirs, git } = changedDirs(paths);
    if (dirs.length === 0 && !git) return;
    this.onChange({ workspace: this.workspace, dirs });
  }
}
