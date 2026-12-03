// Roadmap 1.5c (default since T-033, off with `SILENCE_CORE=0`): chat sessions run on the TS core (Claude through the Agent SDK)
// instead of the Rust Engine. The renderer is unchanged: main routes each `silence-rpc` call here.
// File tree/viewer/images, the data folder and core chats' terminals go to the core too (2.1b);
// chat list, titles and renames go to the core, which reads Claude's own sessions, a chat of an
// earlier run is reopened there with its Claude session resumed, rewind / fork use Claude's, and archive /
// delete / prune reach Claude's sessions too (2.1c); everything
// else that is not a chat session (evals, providers) stays on the Engine.

export type Route =
  /** `params` set when main rewrote them for the Engine (permission mode names). */
  | { to: "engine"; params?: Record<string, unknown> }
  | { to: "core"; method: string; params: Record<string, unknown> }
  /** Answered in main: the core has no equivalent yet and the renderer only needs a harmless reply. */
  | { to: "local"; result: unknown }
  | { to: "error"; message: string };

/** Session methods the core does not need yet: the renderer ignores their result. */
const NOOP_ON_CORE = new Set([
  "session.set_effort",
  "session.set_style",
  "session.carry_spend",
  "session.budget_continue",
  "session.approve_plan",
]);

/** Workspace file reads (2.1b): not tied to a session, served by the core when it runs. */
const FS_ON_CORE = new Set(["fs.tree", "fs.list", "fs.read", "fs.read_image"]);

const FORWARD = new Set(["terminal.start", "terminal.write", "terminal.resize", "session.prompt", "session.abort", "session.permission", "session.answer", "session.set_mode", "session.set_permission", "worktree.status", "worktree.merge", "worktree.discard"]);

/**
 * Studio model id → Claude Code model. Catalog ids (`claude-opus`, `claude-opus@cli`, `claude-opus@api`)
 * become the alias (`opus`); a full Claude id passes through; anything else (Auto, other vendors) means
 * the default model of the user's Claude Code.
 */
export function toCoreModel(model: unknown): string | undefined {
  if (typeof model !== "string" || !model) return undefined;
  const alias = model.match(/^claude-(opus|sonnet|haiku|fable)(?:@(?:cli|api))?$/);
  if (alias) return alias[1];
  if (/^claude-[a-z]+-\d[\w.-]*$/.test(model)) return model;
  return undefined;
}

function record(params: unknown): Record<string, unknown> {
  return typeof params === "object" && params !== null ? (params as Record<string, unknown>) : {};
}

/**
 * Permission mode for the Rust Engine, which only knows ask (cautious) / balanced. The UI speaks the
 * core's modes; Bypass cannot be chosen while the core is off, and an Engine session resumed while it
 * is on gets the closest safe mode.
 */
export function toEngineMode(mode: unknown): unknown {
  switch (mode) {
    case "manual":
      return "ask";
    case "accept_edits":
    case "auto":
    case "bypass":
      return "balanced";
    default:
      return mode;
  }
}

function toEngine(method: string, params: unknown): Route {
  const p = record(params);
  if (method === "session.create" && "reopen_session_id" in p) {
    // Core only: the Engine cannot reopen a chat of an earlier run.
    const { reopen_session_id: _core, ...rest } = p;
    const r = toEngine(method, rest);
    return r.to === "engine" && !r.params ? { to: "engine", params: rest } : r;
  }
  if ((method === "session.create" || method === "session.set_permission") && "permission" in p) {
    return { to: "engine", params: { ...p, permission: toEngineMode(p.permission) } };
  }
  return { to: "engine" };
}

/** Where one renderer RPC goes. `coreSessions` = ids the core created in this run. */
export function routeRpc(method: string, params: unknown, coreOn: boolean, coreSessions: ReadonlySet<string>): Route {
  if (method === "core.status") return { to: "local", result: { running: coreOn } };
  // Turns at once (roadmap 1.11, Settings); the Rust Engine runs one turn per session anyway.
  if (method === "core.set_limit") return coreOn ? { to: "core", method, params: record(params) } : { to: "local", result: {} };
  // Personal layer (~/.silence) and permission rules live in the core only: without it, say so.
  if (method === "profile.status" || method === "permissions.rules" || method === "metrics.summary" || method === "session.external" || method === "session.external_messages") {
    return coreOn ? { to: "core", method, params: record(params) } : { to: "local", result: { available: false } };
  }
  // Lesson loop (roadmap 1.9) lives in the core only.
  if (method === "lesson.propose" || method === "lesson.apply") {
    return coreOn ? { to: "core", method, params: record(params) } : { to: "error", message: "lessons need the core, which is not running (see Output; SILENCE_CORE=0 turns it off)" };
  }
  const p = record(params);
  const sid = typeof p.session_id === "string" ? p.session_id : "";
  // Opening a chat again (T-081): only the core keeps a running shell (the Engine would restart it).
  // With the core on, a chat it does not know is one of an earlier run: the core says so.
  if (method === "terminal.start" && p.if_missing === true) {
    return coreOn ? { to: "core", method, params: p } : { to: "local", result: { ok: true, started: false } };
  }
  // Pane size (T-080): the Engine has no resize, so its chats keep their size.
  if (method === "terminal.resize" && !(coreOn && coreSessions.has(sid))) return { to: "local", result: { ok: true } };
  // Renaming reaches Claude's own session (`claude --resume` shows the name); the Engine has no rename.
  // With the core on it goes there even for a chat of an earlier run (the core reads its event log;
  // an Engine chat → `synced: false`).
  if (method === "session.rename") {
    return coreOn ? { to: "core", method, params: p } : { to: "local", result: { ok: true, synced: false } };
  }
  // Archive reaches Claude's own session too (T-032.5); the Engine has no archive.
  if (method === "session.archive") {
    return coreOn ? { to: "core", method, params: p } : { to: "local", result: { ok: true, synced: false } };
  }
  if (!coreOn) return toEngine(method, params);
  // Chats live in Claude's store: the core lists them with the names Claude gave them (T-032.1).
  if (method === "session.list") return { to: "core", method, params: p };
  // Delete / prune: the core takes every id (chats of earlier runs too) and deletes the Claude session
  // as well; main sends what the core does not know on to the Engine (T-032.5).
  if (method === "session.delete" || method === "session.prune") return { to: "core", method, params: p };
  if (FS_ON_CORE.has(method)) return { to: "core", method, params: p };
  if (method === "engine.data_dir") return { to: "core", method: "core.data_dir", params: {} };
  if (method === "session.create") {
    const model = toCoreModel(p.model);
    return {
      to: "core",
      method,
      params: {
        workspace: p.workspace,
        ...(p.mode ? { mode: p.mode } : {}),
        ...(model ? { model } : {}),
        ...(p.effort ? { effort: p.effort } : {}),
        ...(p.permission ? { permission: p.permission } : {}),
        // Worktree for this chat: auto (default), on, off (roadmap 1.11).
        ...(p.worktree === "on" || p.worktree === "off" || p.worktree === "auto" ? { worktree: p.worktree } : {}),
        // Continue a Claude desktop / terminal session in 5ilence (roadmap 1.10).
        ...(typeof p.resume_backend_session === "string" ? { resume_backend_session: p.resume_backend_session } : {}),
        // Reopen a chat of an earlier run: same id, its Claude session resumed (T-032.2).
        ...(typeof p.reopen_session_id === "string" ? { reopen_session_id: p.reopen_session_id } : {}),
      },
    };
  }
  if (!sid || !coreSessions.has(sid)) return toEngine(method, params);
  if (FORWARD.has(method)) return { to: "core", method, params: p };
  if (method === "session.set_model") return { to: "core", method, params: { session_id: sid, model: toCoreModel(p.model) ?? "" } };
  if (NOOP_ON_CORE.has(method)) return { to: "local", result: {} };
  // Claude names every session itself: read that name instead of calling a model (T-032.1).
  if (method === "chat.title") return { to: "core", method: "session.title", params: { session_id: sid } };
  // Rewind / fork through Claude's own session and file checkpoints, like the CLI's `/rewind` (T-032.3).
  if (method === "session.rewind" || method === "session.fork" || method === "session.context") return { to: "core", method, params: p };
  return { to: "error", message: `${method} is not available on core sessions yet` };
}

/** An id list of a `session.delete` / `session.prune` result; `[]` when the shape is unexpected. */
export function idList(result: unknown, key: "deleted" | "unknown" | "failed"): string[] {
  const v = record(result)[key];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}
